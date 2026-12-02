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
  for (const raw of rows) {
    if (!record(raw)) continue;
    const row = provider === 'codex' && record(raw.item) ? raw.item : raw;
    const messageId = string(provider === 'claude' ? row.uuid : row.id);
    if (!messageId) continue;
    const nativeAt = time(row.timestamp ?? raw.timestamp ?? raw.startedAtMs);
    const parentId = string(row.parent_tool_use_id ?? raw.turnId) || null;
    const base = { nativeAt, endedAt: null, parentId, messageId, detail: '' };
    if (provider === 'claude') {
      if (row.isSidechain === true || !record(row.message)) continue;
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
          addDocs(block.text, messageId);
          // SDK messages say is_meta; raw transcripts mark injected skill bodies and summaries.
          const injected =
            row.is_meta === true ||
            row.isMeta === true ||
            row.isCompactSummary === true ||
            row.isVisibleInTranscriptOnly === true;
          if (row.type === 'user' && !injected)
            events.push({
              ...base,
              id: `${messageId}:${index}`,
              nativeId: messageId,
              kind: 'message',
              phase: 'unknown',
              label: 'User message',
              detail: string(block.text).slice(0, 400),
            });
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
          detail: text.slice(0, 400),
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
