import { knownClaudeRowTypes, knownCodexItemTypes } from '../contracts/compatibility.js';
import { compactedLabel, taskNoticeDetail, usageLimits } from '../contracts/history-evidence.js';
import type {
  HistoryDocumentReference,
  HistoryEvent,
  HistoryEvidencePage,
  ModelCall,
  SubAgent,
  TokenUsage,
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
const amount = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
/**
 * An assistant row's usage: null when it records none (or only Claude Code's synthetic error reply),
 * `usage: null` when it records one that cannot be read.
 */
function rowUsage(
  row: Record<string, unknown>,
  fallbackKey: string,
): { key: string; usage: TokenUsage | null } | null {
  const message = record(row.message) ? row.message : null;
  if (row.type !== 'assistant' || !message || message.usage === undefined || message.usage === null)
    return null;
  if (message.model === '<synthetic>') return null;
  const key = (string(message.id) || string(row.uuid) || fallbackKey).slice(0, 200);
  const used = record(message.usage) ? message.usage : {};
  const input = amount(used.input_tokens);
  const output = amount(used.output_tokens);
  // Real records always carry both cache fields; an absent one means none was used.
  const cacheRead =
    used.cache_read_input_tokens === undefined ? 0 : amount(used.cache_read_input_tokens);
  const cacheWrite =
    used.cache_creation_input_tokens === undefined ? 0 : amount(used.cache_creation_input_tokens);
  return {
    key,
    usage:
      input === null || output === null || cacheRead === null || cacheWrite === null
        ? null
        : { input, output, cacheRead, cacheWrite },
  };
}
const agentIdPattern = /^[a-zA-Z0-9]{8,64}$/;
const launchTools = new Set(['Agent', 'Task']);
/**
 * The sub-agents this conversation started, each once: the agentIds tool results recorded, then the
 * Agent and Task calls whose result recorded none (their agentId is empty, so they stay unknown).
 */
export function claudeAgentLaunches(rows: readonly unknown[]) {
  const launches = new Map<string, { agentId: string; toolId: string; description: string }>();
  const calls = new Map<string, string>();
  const linked = new Set<string>();
  for (const row of rows) {
    if (!record(row) || row.isSidechain === true) continue;
    const content = record(row.message) ? row.message.content : null;
    const blocks: unknown[] = Array.isArray(content) ? content : [];
    if (row.type === 'assistant')
      for (const block of blocks)
        if (record(block) && block.type === 'tool_use' && launchTools.has(string(block.name)))
          calls.set(
            string(block.id),
            record(block.input) ? string(block.input.description).slice(0, 400) : '',
          );
    if (!record(row.toolUseResult)) continue;
    const agentId = string(row.toolUseResult.agentId).slice(0, 200);
    const result = blocks.find((block) => record(block) && block.type === 'tool_result');
    const toolId = record(result) ? string(result.tool_use_id) : '';
    if (!agentId || !toolId) continue;
    linked.add(toolId);
    if (launches.has(agentId)) continue;
    launches.set(agentId, {
      agentId,
      // Longer than the contract allows: kept unlinked rather than rejecting the evidence.
      toolId: toolId.length <= 200 ? toolId : '',
      description: string(row.toolUseResult.description).slice(0, 400),
    });
  }
  const unlinked = [...calls].flatMap(([toolId, description]) =>
    toolId && toolId.length <= 200 && !linked.has(toolId)
      ? [{ agentId: '', toolId, description }]
      : [],
  );
  return [...launches.values(), ...unlinked];
}
export const isAgentId = (id: string) => agentIdPattern.test(id);
/**
 * A sub-agent record's own usage, once per message id, and its first and last record times. `usage` is
 * null when its sum leaves the safe integer range; `unreadable` counts calls whose usage could not be read.
 */
export function claudeAgentUsage(rows: readonly unknown[]) {
  const calls = new Map<string, TokenUsage | null>();
  let firstAt: string | null = null;
  let lastAt: string | null = null;
  for (const [index, row] of rows.entries()) {
    if (!record(row)) continue;
    const at = time(row.timestamp);
    if (at && (!firstAt || at < firstAt)) firstAt = at;
    if (at && (!lastAt || at > lastAt)) lastAt = at;
    const used = rowUsage(row, `row:${index}`);
    if (used) calls.set(used.key, used.usage);
  }
  const usage: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let unreadable = 0;
  for (const call of calls.values()) {
    if (!call) {
      unreadable++;
      continue;
    }
    usage.input += call.input;
    usage.output += call.output;
    usage.cacheRead += call.cacheRead;
    usage.cacheWrite += call.cacheWrite;
  }
  const safe = Object.values(usage).every(Number.isSafeInteger);
  return { usage: safe ? usage : null, calls: calls.size, unreadable, firstAt, lastAt };
}
/** What reading one sub-agent record found; `usage` null when it is missing, unreadable or broken. */
export type AgentRecord = {
  agentId: string;
  name: string;
  read: ReturnType<typeof claudeAgentUsage> | null;
  partial: boolean;
};
const interruption = /^\[Request interrupted by user/;

export function extractHistoryEvidence(
  provider: HistoryProvider,
  rows: readonly unknown[],
  agentRecords: readonly AgentRecord[] = [],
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
  // A model call belongs to the span last opened in record order (request, summary or turn-starting
  // notice), never one found by time.
  const calls = new Map<string, ModelCall>();
  let request: HistoryEvent | null = null;
  let opener: string | null = null;
  for (const [index, raw] of rows.entries()) {
    if (!record(raw)) continue;
    const row = provider === 'codex' && record(raw.item) ? raw.item : raw;
    const messageId = string(provider === 'claude' ? row.uuid : row.id);
    const nativeAt = time(row.timestamp ?? raw.timestamp ?? raw.startedAtMs);
    const parentId = string(row.parent_tool_use_id ?? raw.turnId) || null;
    const type = string(row.type);
    if (!(provider === 'claude' ? knownClaudeRowTypes : knownCodexItemTypes).has(type)) {
      events.push({
        id: `unknown:${messageId || index}`,
        nativeId: null,
        parentId,
        messageId: messageId || `row:${index}`,
        kind: 'unknown',
        label: type.slice(0, 200),
        phase: 'unknown',
        nativeAt,
        endedAt: null,
        detail: '',
      });
      continue;
    }
    if (!messageId) continue;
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
      const used = rowUsage(row, messageId);
      if (used) {
        // Each block of one message is its own row: keep the call's first request and its latest usage.
        const known = calls.get(used.key);
        calls.set(used.key, {
          messageId: used.key,
          spanId: known ? known.spanId : opener && opener.length <= 400 ? opener : null,
          at: nativeAt ?? known?.at ?? null,
          usage: used.usage,
        });
      }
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
          if (kind === 'said' && interruption.test(text.trim())) {
            if (request) request.interrupted = true;
          } else if (kind === 'said' || kind === 'summary') {
            request = {
              ...event,
              kind: 'message',
              phase: 'unknown',
              label: kind === 'said' ? 'User message' : compactedLabel,
              detail: kind === 'said' ? claudeTypedText(text).slice(0, 400) : '',
            };
            events.push(request);
            opener = request.id;
          } else if (kind) {
            const notices = harnessEvents(kind, row, text, event, true);
            events.push(...notices);
            opener = notices.at(-1)?.id ?? opener;
          }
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
  const launches = provider === 'claude' ? claudeAgentLaunches(rows) : [];
  const agents = launches.slice(0, usageLimits.agents).map(({ agentId, toolId, description }) => {
    const found = agentRecords.find((item) => item.agentId === agentId);
    const read = found?.read ?? null;
    return {
      agentId,
      toolId,
      name: found?.name || description || agentId,
      firstAt: read?.firstAt ?? null,
      lastAt: read?.lastAt ?? null,
      usage: read?.usage ?? null,
      calls: read?.usage ? read.calls : null,
      // Calls it could not read make its sum a lower bound.
      partial: (found?.partial ?? false) || (read?.usage ? read.unreadable > 0 : false),
    } satisfies SubAgent;
  });
  const limited = calls.size > usageLimits.calls || launches.length > usageLimits.agents;
  return {
    ...(provider === 'claude'
      ? {
          usage: {
            // Past the limit, keep the latest, like events.
            calls: [...calls.values()].slice(-usageLimits.calls),
            agents,
            limited,
          },
        }
      : {}),
    documents: [...new Map(documents.map((document) => [document.path, document])).values()].slice(
      0,
      256,
    ),
    // Past the limit, keep the latest events: the recent end of a long conversation matters most.
    events: latestEvents(events),
    unseen: events.filter((event) => event.kind === 'unknown').length,
    notices: [
      ...(events.filter((event) => event.kind !== 'unknown').length > 10000
        ? ['history-event-limit']
        : []),
      ...(limited ? ['history-usage-limit'] : []),
      ...(new Set(documents.map((document) => document.path)).size > 256
        ? ['history-document-limit']
        : []),
    ],
  };
}
export function latestEvents(events: readonly HistoryEvent[]): HistoryEvent[] {
  const kept = new Set([
    ...events.filter((event) => event.kind !== 'unknown').slice(-10000),
    ...events.filter((event) => event.kind === 'unknown').slice(-200),
  ]);
  return events.filter((event) => kept.has(event));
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
