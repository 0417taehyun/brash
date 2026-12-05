import { taskNoticeDetail } from '../contracts/history-evidence.js';
import type {
  HistoryDocumentReference,
  HistoryEvent,
  HistoryEvidencePage,
} from '../contracts/history-evidence.js';
import type { HistoryProvider } from '../contracts/history.js';
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
function time(value: unknown): string | null {
  // Codex App Server items carry Unix milliseconds; Claude records carry ISO strings.
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 // Date's upper bound
      ? new Date(value).toISOString()
      : null;
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
}
/** True when the text is only the named tags, each closed. */
function onlyTags(text: string, names: string): boolean {
  const rest = text.replace(new RegExp(`<(${names})>[\\s\\S]*?</\\1>`, 'g'), '');
  return rest !== text && !rest.trim();
}
const tagText = (text: string, name: string) =>
  new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1];
/**
 * What a Claude user record (or a queued-command attachment, which carries the same flags) is:
 * the compacted-conversation summary, a row Claude Code added itself, a background task's end notice,
 * a message from another session or agent, or something said.
 * Record flags decide first; tags only where no flag exists (local command output).
 */
export function claudeRowKind(
  row: Record<string, unknown>,
  text: string,
): 'summary' | 'injected' | 'task-notice' | 'peer' | 'said' {
  // First, because the SDK also sets is_meta on the summary.
  if (row.isCompactSummary === true) return 'summary';
  const origin = record(row.origin) ? row.origin : {};
  // A subkind (a scheduled task's stored prompt, a webhook event) is a request, not an end notice.
  if (
    origin.kind === 'task-notification' &&
    (origin.subkind === undefined || text.trimStart().startsWith('<task-notification>'))
  )
    return 'task-notice';
  if (origin.kind === 'peer') return 'peer';
  // SDK messages say is_meta; raw transcripts mark injected reminders and skill bodies.
  if (row.isMeta === true || row.is_meta === true || row.isVisibleInTranscriptOnly === true)
    return 'injected';
  // A person's own message is never command output, even when it is only those tags.
  if (
    origin.kind !== 'human' &&
    onlyTags(
      text,
      'bash-stdout|bash-stderr|bash-exit-code|local-command-stdout|local-command-stderr',
    )
  )
    return 'injected';
  return 'said';
}
/**
 * Rows Claude Code adds that Observability still shows, never as requests: a background task's end
 * notice is a tool event with its status in words; another session's or agent's message is a host event.
 */
function harnessEvents(
  kind: ReturnType<typeof claudeRowKind>,
  row: Record<string, unknown>,
  text: string,
  event: Pick<HistoryEvent, 'id' | 'nativeId' | 'parentId' | 'messageId' | 'nativeAt'>,
  // A user row began a new turn; a queued-command attachment arrived while the agent was working.
  startsTurn: boolean,
): HistoryEvent[] {
  const turn = startsTurn ? { startsTurn: true as const } : {};
  if (kind === 'peer') {
    const origin = record(row.origin) ? row.origin : {};
    return [
      {
        ...event,
        kind: 'host',
        phase: 'unknown',
        // The sender as reported; the renderer names the kind.
        label: (string(origin.name) || string(origin.from)).slice(0, 200),
        endedAt: null,
        detail: text.slice(0, 400),
        ...turn,
      },
    ];
  }
  if (kind !== 'task-notice') return [];
  const status = tagText(text, 'status') ?? '';
  const phase =
    status === 'completed'
      ? 'completed'
      : status === 'failed'
        ? 'failed'
        : status === 'stopped' || status === 'killed'
          ? 'cancelled'
          : 'unknown';
  return [
    {
      ...event,
      kind: 'tool',
      phase,
      label: (tagText(text, 'summary') ?? 'Background task').slice(0, 200),
      // Without a known status (a Monitor event notice) the task may still be running.
      endedAt: phase === 'unknown' ? null : event.nativeAt,
      detail: taskNoticeDetail(status),
      ...turn,
    },
  ];
}
// Brash used to send its instructions in front of the user's words; this is how they began.
const brashOpening = 'Brash can display native interactive explanations inline with your text.';
/**
 * What the person wrote in a request older Brash wrapped in its instructions: the text after the last
 * `USER: `, without a trailing A2UI USER ACTION line. Any other shape keeps its text.
 */
export function brashTypedText(text: string): string {
  if (!text.trimStart().startsWith(brashOpening)) return text;
  const start = text.lastIndexOf('\nUSER: ');
  if (start < 0) return text;
  const said = text.slice(start + '\nUSER: '.length);
  const action = said.lastIndexOf('\nA2UI USER ACTION: ');
  return action < 0 ? said : said.slice(0, action);
}
/** What the person typed: Claude Code wraps slash and `!` commands in tags. Any other shape keeps its text. */
export function claudeTypedText(wrapped: string): string {
  const text = brashTypedText(wrapped);
  const bash = onlyTags(text, 'bash-input') ? tagText(text, 'bash-input') : undefined;
  if (bash !== undefined) return `! ${bash}`;
  const name = onlyTags(text, 'command-message|command-name|command-args')
    ? tagText(text, 'command-name')
    : undefined;
  if (name === undefined) return text;
  return `/${name.replace(/^\//, '')} ${tagText(text, 'command-args') ?? ''}`.trimEnd();
}
export function htmlReferences(
  text: string,
  messageId: string,
  allowBare = false,
): HistoryDocumentReference[] {
  const paths = new Set<string>();
  // Bound each token: HTML output can contain very long embedded images.
  for (const match of text.matchAll(
    /(?:^|[\s"'<>`()[\]{}=])((?:file:\/\/)?[^\s"'<>`\\()[\]{}=]{1,1000}\.html?)(?=[\s"'<>`()[\]{}?#,;:]|$)/gi,
  )) {
    let path = match[1];
    if (!path || path.startsWith('//') || (/^[a-z]+:/i.test(path) && !path.startsWith('file://')))
      continue;
    const delimiter = match[0][0] ?? '';
    if (!allowBare && !/^(file:\/\/|~\/|\/|\.\.?\/)/.test(path) && !['(', '`'].includes(delimiter))
      continue;
    if (path.startsWith('file://')) path = path.slice(7);
    try {
      path = decodeURIComponent(path);
    } catch {
      continue;
    }
    paths.add(path);
    if (paths.size >= 257) break;
  }
  return [...paths].slice(0, 257).map((path) => ({ path, sourceMessageId: messageId }));
}
export function extractHistoryEvidence(
  provider: HistoryProvider,
  rows: readonly unknown[],
): HistoryEvidencePage {
  const documents: HistoryDocumentReference[] = [];
  const events: HistoryEvent[] = [];
  const addDocs = (value: unknown, id: string, pathField = false, command = false) => {
    if (typeof value !== 'string') return;
    if (pathField && /\.html?$/i.test(value) && value.length <= 4096 && !/^[a-z]+:/i.test(value))
      documents.push({ path: value, sourceMessageId: id });
    else documents.push(...htmlReferences(value, id, command));
  };
  const rowIds = new Set(rows.map((raw) => (record(raw) ? string(raw.uuid) : '')));
  for (const raw of rows) {
    if (!record(raw)) continue;
    const row = provider === 'codex' && record(raw.item) ? raw.item : raw;
    const messageId = string(provider === 'claude' ? row.uuid : row.id);
    if (!messageId) continue;
    const nativeAt = time(row.timestamp ?? raw.timestamp ?? raw.startedAtMs);
    const parentId = string(row.parent_tool_use_id ?? raw.turnId) || null;
    const base = { nativeAt, endedAt: null, parentId, messageId, detail: '' };
    if (provider === 'claude') {
      if (row.isSidechain === true) continue;
      // A notice or message that arrives while Claude works is stored as a queued-command attachment.
      // Like the SDK, skip it when the row its source_uuid names is in the record.
      const queued = record(row.attachment) ? row.attachment : null;
      const source = string(queued?.source_uuid);
      if (queued?.type === 'queued_command' && !(source && rowIds.has(source))) {
        const prompt = string(queued.prompt);
        events.push(
          ...harnessEvents(
            claudeRowKind(queued, prompt),
            queued,
            prompt,
            {
              ...base,
              id: `${messageId}:0`,
              nativeId: messageId,
            },
            false,
          ),
        );
      }
      if (!record(row.message)) continue;
      const content = row.message.content;
      const blocks =
        typeof content === 'string'
          ? [{ type: 'text', text: content }]
          : Array.isArray(content)
            ? content
            : [];
      for (const [index, block] of blocks.entries()) {
        if (!record(block)) continue;
        if (block.type === 'text') {
          const text = string(block.text);
          addDocs(text, messageId);
          const kind = row.type === 'user' ? claudeRowKind(row, text) : null;
          const event = { ...base, id: `${messageId}:${index}`, nativeId: messageId };
          if (kind === 'said')
            events.push({
              ...event,
              kind: 'message',
              phase: 'unknown',
              label: 'User message',
              detail: claudeTypedText(text).slice(0, 400),
            });
          else if (kind) events.push(...harnessEvents(kind, row, text, event, true));
        }
        if (block.type === 'tool_use') {
          const name = string(block.name);
          const input = record(block.input) ? block.input : {};
          for (const key of ['file_path', 'path', 'filePath']) addDocs(input[key], messageId, true);
          for (const key of ['command', 'cmd']) addDocs(input[key], messageId, false, true);
          const detail = string(input.skill) || string(input.file_path) || string(input.path);
          events.push({
            ...base,
            id: `${messageId}:${index}`,
            nativeId: string(block.id) || null,
            kind: name === 'Skill' ? 'skill' : 'tool',
            phase: 'requested',
            label: name,
            detail: detail.slice(0, 400),
          });
        }
        if (block.type === 'tool_result') {
          events.push({
            ...base,
            id: `${messageId}:${index}`,
            nativeId: string(block.tool_use_id) || null,
            kind: 'tool',
            phase: block.is_error === true ? 'failed' : 'completed',
            label: 'Tool result',
            endedAt: nativeAt,
            detail: block.is_error === true ? 'Provider reported a tool error' : '',
          });
        }
      }
    } else {
      const type = string(row.type);
      if (type === 'agentMessage') {
        addDocs(row.text, messageId);
        continue;
      }
      if (type === 'userMessage') {
        const text = Array.isArray(row.content)
          ? row.content
              .filter(record)
              .filter((part) => part.type === 'text')
              .map((part) => string(part.text))
              .join('\n')
          : '';
        addDocs(text, messageId);
        // A request without text (image or mention only) still starts a new request range.
        events.push({
          ...base,
          id: messageId,
          nativeId: messageId,
          kind: 'message',
          phase: 'unknown',
          label: 'User message',
          detail: brashTypedText(text).slice(0, 400),
        });
        continue;
      }
      if (
        ![
          'commandExecution',
          'fileChange',
          'mcpToolCall',
          'dynamicToolCall',
          'webSearch',
          'imageView',
          'imageGeneration',
          'collabAgentToolCall',
        ].includes(type)
      )
        continue;
      addDocs(row.command, messageId, false, true);
      if (Array.isArray(row.changes))
        for (const change of row.changes) if (record(change)) addDocs(change.path, messageId, true);
      if (record(row.arguments))
        for (const key of ['path', 'file_path']) addDocs(row.arguments[key], messageId, true);
      const phase =
        row.status === 'completed'
          ? 'completed'
          : row.status === 'failed'
            ? 'failed'
            : row.status === 'declined'
              ? 'cancelled'
              : 'unknown';
      events.push({
        ...base,
        id: messageId,
        nativeId: messageId,
        kind: 'tool',
        phase,
        label: string(row.tool) || type,
        detail: '',
        endedAt: time(row.completedAt ?? raw.completedAtMs),
      });
    }
  }
  return {
    documents: [...new Map(documents.map((document) => [document.path, document])).values()].slice(
      0,
      256,
    ),
    // Past the limit, keep the latest events: the recent end of a long conversation matters most.
    events: events.slice(-10000),
    notices: [
      ...(events.length > 10000 ? ['history-event-limit'] : []),
      ...(new Set(documents.map((document) => document.path)).size > 256
        ? ['history-document-limit']
        : []),
    ],
  };
}
export function mergeHistoryEvents(events: readonly HistoryEvent[]): HistoryEvent[] {
  const result: HistoryEvent[] = [];
  const calls = new Map<string, HistoryEvent>();
  for (const event of events) {
    const key = event.nativeId;
    const previous = key ? calls.get(key) : undefined;
    if (previous && event.label === 'Tool result') {
      previous.phase = event.phase;
      previous.endedAt = event.endedAt;
      if (event.detail) previous.detail += `\n${event.detail}`;
    } else if (!previous || previous.id !== event.id) {
      const copy = { ...event };
      result.push(copy);
      if (key) calls.set(key, copy);
    }
  }
  return result;
}
