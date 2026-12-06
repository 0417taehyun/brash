import {
  readClaudeAgents,
  readClaudeHistoryEvidence,
  readClaudeRecord,
} from './claude-history-evidence.js';
import {
  brashTypedText,
  claudeAgentLaunches,
  claudeRowKind,
  claudeTypedText,
  extractHistoryEvidence,
  latestEvents,
} from './history-extraction.js';
import type { AgentRecord } from './history-extraction.js';
import { usageLimits } from '../contracts/history-evidence.js';
import { knownCodexItemTypes } from '../contracts/compatibility.js';
import type { HistoryEvidencePage } from '../contracts/history-evidence.js';
import type { HistoryReader } from '../application/desktop-ports.js';
import { randomUUID } from 'node:crypto';
import { listSessions, getSessionInfo, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import type {
  HistoryProvider,
  HistorySession,
  HistoryPage,
  HistoryMessage,
  HistoryTimelineMessage,
  HistoryTranscript,
} from '../contracts/history.js';
import { isRecord } from '../contracts/desktop.js';
import { createCodexHistorySource } from './codex-history.js';
import { parseHistoryPage, parseHistoryTranscript } from '../contracts/history.js';
import type { HistoryMethod } from './codex-history.js';

type Sources = {
  claudeEvidence?: (session: HistorySession) => Promise<unknown[]>;
  claudeAgents?: (session: HistorySession, agentIds: readonly string[]) => Promise<AgentRecord[]>;
  claudeRecord?: (
    projectPath: string,
    id: string,
    from: number,
    length: number,
  ) => Promise<{ size: number; start: number; bytes: Buffer }>;
  claudeList: (options: { limit: number; offset: number }) => Promise<unknown>;
  claudeInfo: (id: string) => Promise<unknown>;
  claudeMessages: (id: string, options: { limit: number; offset: number }) => Promise<unknown>;
  codex: (method: HistoryMethod, params: Record<string, unknown>) => Promise<unknown>;
  close?: () => Promise<void>;
};
function installedSources(): Sources {
  const codex = createCodexHistorySource();
  return {
    claudeEvidence: readClaudeHistoryEvidence,
    claudeAgents: readClaudeAgents,
    claudeRecord: readClaudeRecord,
    claudeList: (options) => listSessions({ ...options, includeProgrammatic: true }),
    claudeInfo: (id) => getSessionInfo(id),
    claudeMessages: (id, options) => getSessionMessages(id, options),
    codex: codex.read,
    close: codex.close,
  };
}
type Position = { offset: number; archived: boolean; native: string | null };
type Cursor = {
  provider: HistoryProvider;
  id: string | null;
  position: Position;
  result?: Promise<HistoryPage | HistoryTranscript>;
};
function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('기록 데이터 형식이 올바르지 않습니다.');
  return value;
}
function text(value: unknown, limit = 1000): string {
  if (typeof value !== 'string') throw new Error('기록의 텍스트 형식이 올바르지 않습니다.');
  return value.slice(0, limit);
}
function sessionId(value: unknown): string {
  const id = text(value);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id))
    throw new Error('기록의 세션 ID 형식이 올바르지 않습니다.');
  return id;
}
function rows(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum)
    throw new Error('기록 페이지 형식이 올바르지 않습니다.');
  return value;
}
function date(value: unknown, seconds: boolean): string {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error('기록 시각이 올바르지 않습니다.');
  const result = new Date(value * (seconds ? 1000 : 1));
  if (!Number.isFinite(result.getTime())) throw new Error('기록 시각 범위를 벗어났습니다.');
  return result.toISOString();
}
function nativeCursor(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !value.length || value.length > 4096)
    throw new Error('Provider 기록 커서가 올바르지 않습니다.');
  return value;
}
function metadata(value: unknown, provider: HistoryProvider, archived: boolean): HistorySession {
  const row = object(value);
  const id = sessionId(provider === 'claude' ? row.sessionId : row.id);
  const title =
    provider === 'claude' ? (row.customTitle ?? row.summary) : (row.name ?? row.preview);
  if (row.cwd !== null && row.cwd !== undefined && typeof row.cwd !== 'string')
    throw new Error('기록 프로젝트 경로가 올바르지 않습니다.');
  return {
    id,
    provider,
    title: typeof title === 'string' && title.trim() ? title.slice(0, 240) : id,
    projectPath: typeof row.cwd === 'string' ? row.cwd.slice(0, 4096) : null,
    updatedAt: date(provider === 'claude' ? row.lastModified : row.updatedAt, provider === 'codex'),
    archived: provider === 'claude' ? row.archived === true : archived,
  };
}
// Tool calls and reasoning belong in Observability; the transcript shows only what was said.
// Listed exactly, so an unknown block type still shows as unsupported instead of vanishing.
const hiddenClaudeBlocks = new Set(['tool_use', 'tool_result', 'thinking', 'redacted_thinking']);
const isHiddenClaudeBlock = (kind: unknown) =>
  typeof kind === 'string' && hiddenClaudeBlocks.has(kind);
const hiddenCodexItems = new Set([
  'reasoning',
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'webSearch',
  'imageView',
  'imageGeneration',
  'collabAgentToolCall',
]);
function content(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) throw new Error('대화 내용 형식이 올바르지 않습니다.');
  if (value.length > 1000) throw new Error('메시지의 내용 블록이 너무 많습니다.');
  return value
    .flatMap((entry) => {
      const block = object(entry);
      const kind = text(block.type, 80);
      if (isHiddenClaudeBlock(kind)) return [];
      if (kind === 'text' || kind === 'input_text' || kind === 'output_text')
        return text(block.text, 20001);
      if (/image/i.test(kind)) return '[이미지 첨부 · 원본 내용은 이 보기에서 표시하지 않습니다.]';
      if (/document|file/i.test(kind))
        return '[문서 첨부 · 원본 내용은 이 보기에서 표시하지 않습니다.]';
      if (/audio|video/i.test(kind))
        return '[음성·동영상 첨부 · 원본 내용은 이 보기에서 표시하지 않습니다.]';
      return `[지원하지 않는 내용 블록: ${kind}]`;
    })
    .join('\n');
}
// The summary's words to the model, not conversation: Claude Code's fixed opening and tool list before
// "Summary:", and its fixed closing. Each is removed only on an exact match; any other shape keeps the text.
const summaryPreamble =
  /^This session is being continued from a previous conversation[^\n]*\n\s*(?:<system-reminder>(?:(?!<\/system-reminder>)[\s\S])*<\/system-reminder>\s*)?Summary:[ \t]*\n/;
const summaryClosing =
  /\n\nIf you need specific details from before compaction \(like exact code snippets, error messages, or content you generated\), read the full transcript at: [^\n]*\nContinue the conversation from where it left off without asking the user any further questions\. Resume directly — do not acknowledge the summary, do not recap what was happening, do not preface with "I'll continue" or similar\. Pick up the last task as if the break never happened\.\n\nThe messages after this summary are the most recent messages from before compaction, kept verbatim\. The summary was written without seeing them, so something it says has not happened yet may already have happened in them\.$/;
function claudeMessage(value: unknown): HistoryMessage[] {
  const row = object(value);
  const body = object(row.message);
  const id = text(row.uuid, 200);
  const role = row.type;
  if (role !== 'user' && role !== 'assistant' && role !== 'system')
    throw new Error('Claude 대화 역할이 올바르지 않습니다.');
  if (
    Array.isArray(body.content) &&
    body.content.length > 0 &&
    body.content.every((block: unknown) => isRecord(block) && isHiddenClaudeBlock(block.type))
  )
    return [];
  const said = content(body.content);
  const kind = role === 'user' ? claudeRowKind(row, said) : 'said';
  // Rows Claude Code adds itself (reminders, skill bodies, task notices, other sessions' messages,
  // command output) are not conversation.
  if (kind !== 'said' && kind !== 'summary') return [];
  const summary = kind === 'summary';
  const shown = summary
    ? said.replace(summaryPreamble, '').replace(summaryClosing, '')
    : role === 'user'
      ? claudeTypedText(said)
      : said;
  return [
    {
      id,
      role: role === 'system' ? 'notice' : role,
      text: shown || '[텍스트 없는 메시지]',
      ...(summary ? { isCompactSummary: true } : {}),
    },
  ];
}
function codexMessage(value: unknown): HistoryMessage[] {
  const wrapper = object(value);
  const row = object(wrapper.item);
  const id = `${text(wrapper.turnId, 200)}:${text(row.id, 200)}`;
  const kind = text(row.type, 100);
  if (hiddenCodexItems.has(kind) || !knownCodexItemTypes.has(kind)) return [];
  if (kind === 'userMessage')
    return [
      { id, role: 'user', text: brashTypedText(content(row.content)) || '[텍스트 없는 메시지]' },
    ];
  if (kind === 'agentMessage') {
    const moderation = isRecord(row.moderation) ? row.moderation : null;
    const display = moderation && isRecord(moderation.display) ? moderation.display : null;
    if (display && display.mode !== 'show')
      return [{ id, role: 'notice', text: '[Provider가 이 응답의 표시를 제한했습니다.]' }];
    return [{ id, role: 'assistant', text: text(row.text, 20001) || '[텍스트 없는 메시지]' }];
  }
  return [
    {
      id,
      role: 'notice',
      text: `[기타 기록: ${kind} · 원문은 이 보기에서 표시하지 않습니다.]`,
    },
  ];
}
function boundMessages(messages: HistoryMessage[], notices: string[]): HistoryMessage[] {
  let remaining = 240000;
  let shortened = false;
  const result = messages.map((message) => {
    const length = Math.min(20000, Math.max(0, remaining));
    const clipped = message.text.length > length;
    const prefix = message.text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
    remaining -= prefix.length;
    shortened ||= clipped;
    return { ...message, text: clipped ? `${prefix}\n[표시 한도로 일부 생략됨]` : prefix };
  });
  if (shortened)
    notices.push(
      '긴 메시지는 20,000자, 한 페이지는 총 240,000자까지 표시했습니다. 일부 내용은 생략되며 원본 기록은 그대로 유지됩니다.',
    );
  return result;
}

const clip = (value: string) =>
  value.length > 20000
    ? `${value.slice(0, 20000).replace(/[\uD800-\uDBFF]$/, '')}\n[표시 한도로 일부 생략됨]`
    : value;
/** One native record read so far: Claude by byte offset, Codex by the item ids already seen. */
type Timeline = {
  generation: string;
  messages: HistoryTimelineMessage[];
  ids: Set<string>;
  // The last row's time, for a row without one.
  at: string;
  offset: number;
  // The bytes just before `offset`: when they change, the record was rewritten.
  check: Buffer;
  skipped: number;
  // Where the part not read yet ends: Claude's byte where the first line read starts, Codex's cursor
  // for the page before the first one read.
  head: number;
  older: string | null;
};
const emptyTimeline = (): Timeline => ({
  generation: randomUUID(),
  messages: [],
  ids: new Set(),
  at: new Date(0).toISOString(),
  offset: 0,
  check: Buffer.alloc(0),
  skipped: 0,
  head: 0,
  older: null,
});
// A record is read from its end a part at a time; one line longer than a part widens it, up to `widest`.
const part = 8 * 1024 * 1024;
const widest = 64 * 1024 * 1024;
/**
 * Where the whole lines of `bytes`, read from byte `from` of a record, start and end in the record: a
 * line cut at the front is dropped unless the read starts the file, and a line still being written at
 * the back is left. Null when no whole line fits, so the read must widen.
 */
export function wholeLines(bytes: Buffer, from: number): { start: number; end: number } | null {
  const first = from === 0 ? 0 : bytes.indexOf(10) + 1;
  const last = bytes.lastIndexOf(10) + 1;
  return last > first ? { start: from + first, end: from + last } : null;
}
// Messages from before the first ones read go in front, so the renderer's copy is replaced.
function prepend(state: Timeline, read: (earlier: Timeline) => void) {
  const earlier = { ...emptyTimeline(), ids: state.ids };
  read(earlier);
  state.messages = [...earlier.messages, ...state.messages];
  state.skipped += earlier.skipped;
  state.generation = randomUUID();
}
// Every branch of the record, in the order it was written: a terminal and Brash can each have
// continued the session on its own branch.
function claudeTimelineRow(state: Timeline, line: string) {
  if (!line.trim()) return;
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    state.skipped++;
    return;
  }
  if (!isRecord(row)) return;
  if (typeof row.timestamp === 'string' && Number.isFinite(Date.parse(row.timestamp)))
    state.at = new Date(row.timestamp).toISOString();
  if ((row.type !== 'user' && row.type !== 'assistant') || row.isSidechain === true) return;
  if (typeof row.uuid !== 'string' || state.ids.has(row.uuid)) return;
  state.ids.add(row.uuid);
  let shown: HistoryMessage[];
  try {
    shown = claudeMessage(row);
  } catch {
    state.skipped++;
    return;
  }
  const entrypoint = typeof row.entrypoint === 'string' ? row.entrypoint.slice(0, 100) : null;
  for (const message of shown)
    state.messages.push({ ...message, text: clip(message.text), at: state.at, entrypoint });
}
function codexKey(entry: unknown): string {
  const wrapper = object(entry);
  return `${text(wrapper.turnId, 200)}:${text(object(wrapper.item).id, 200)}`;
}
function codexTimelineRow(state: Timeline, entry: unknown) {
  const key = codexKey(entry);
  if (state.ids.has(key)) return;
  state.ids.add(key);
  const wrapper = object(entry);
  const time = wrapper.startedAtMs ?? wrapper.completedAtMs;
  if (typeof time === 'number' && Number.isFinite(new Date(time).getTime()))
    state.at = new Date(time).toISOString();
  for (const message of codexMessage(entry))
    if (message.role !== 'notice')
      state.messages.push({ ...message, text: clip(message.text), at: state.at, entrypoint: null });
}

export function createHistoryReader(
  sources: Sources = installedSources(),
  persistedBindings: readonly { provider: HistoryProvider; id: string }[] = [],
): HistoryReader {
  let closed = false;
  const known = new Map<string, HistorySession>();
  const bound = new Set(
    persistedBindings.map((binding) => `${binding.provider}:${sessionId(binding.id)}`),
  );
  const cursors = new Map<string, Cursor>();
  // Each record's read so far; a refresh reads only what was added.
  const timelines = new Map<string, Promise<Timeline>>();
  // The whole lines of the record's part that ends at `end` (its end when null).
  const readClaudePart = async (projectPath: string, id: string, end: number | null) => {
    const record = sources.claudeRecord;
    if (!record) throw new Error('Claude 원본 기록을 읽을 수 없습니다.');
    let { start, bytes } = await record(
      projectPath,
      id,
      end === null ? -part : Math.max(0, end - part),
      end === null ? part : Math.min(end, part),
    );
    let lines = wholeLines(bytes, start);
    while (!lines && start > 0) {
      if (bytes.length >= widest)
        throw new Error(`한 줄이 ${widest / 1024 / 1024} MB를 넘는 기록은 읽지 않습니다.`);
      const before = await record(
        projectPath,
        id,
        Math.max(0, start - part),
        Math.min(start, part),
      );
      bytes = Buffer.concat([before.bytes, bytes]);
      start = before.start;
      lines = wholeLines(bytes, start);
    }
    return { start, bytes, lines };
  };
  const claudeRows = (state: Timeline, bytes: Buffer, from: number, to: number) => {
    for (const line of bytes.subarray(from, to).toString('utf8').split('\n'))
      claudeTimelineRow(state, line);
  };
  const readClaudeTimeline = async (
    state: Timeline,
    projectPath: string,
    id: string,
  ): Promise<Timeline> => {
    if (!sources.claudeRecord) throw new Error('Claude 원본 기록을 읽을 수 없습니다.');
    // The first read takes the record's last part; "earlier" reads the part before it.
    if (!state.offset) {
      const { start, bytes, lines } = await readClaudePart(projectPath, id, null);
      if (!lines) return state;
      claudeRows(state, bytes, lines.start - start, lines.end - start);
      state.head = lines.start;
      state.offset = lines.end;
      state.check = Buffer.from(
        bytes.subarray(Math.max(0, lines.end - start - 256), lines.end - start),
      );
      return state;
    }
    const from = state.offset - state.check.length;
    const { size, bytes } = await sources.claudeRecord(projectPath, id, from, widest);
    // A shorter or rewritten record is read again from its end.
    if (size < state.offset || !bytes.subarray(0, state.check.length).equals(state.check))
      return readClaudeTimeline(emptyTimeline(), projectPath, id);
    const added = bytes.subarray(state.check.length);
    // A line still being written is read next time, whole.
    const end = added.lastIndexOf(10);
    if (end < 0) return state;
    claudeRows(state, added, 0, end + 1);
    state.offset += end + 1;
    state.check = Buffer.from(
      bytes.subarray(Math.max(0, state.offset - from - 256), state.offset - from),
    );
    return state;
  };
  const readClaudeEarlier = async (
    state: Timeline,
    projectPath: string,
    id: string,
  ): Promise<Timeline> => {
    const { start, bytes, lines } = await readClaudePart(projectPath, id, state.head);
    if (!lines) return state;
    prepend(state, (earlier) => claudeRows(earlier, bytes, lines.start - start, lines.end - start));
    state.head = lines.start;
    return state;
  };
  const readCodexTimeline = async (state: Timeline, id: string): Promise<Timeline> => {
    // Newest first, until an item already read: the items after it are new. The first read takes
    // the newest page only.
    const first = !state.ids.size;
    const fresh: unknown[] = [];
    let cursor: string | null = null;
    for (let count = 0; count < 100; count++) {
      const response = object(
        await sources.codex('thread/items/list', {
          threadId: id,
          cursor,
          limit: 100,
          sortDirection: 'desc',
        }),
      );
      const entries = rows(response.data, 100);
      const known = entries.findIndex((entry) => state.ids.has(codexKey(entry)));
      fresh.push(...(known < 0 ? entries : entries.slice(0, known)));
      cursor = nativeCursor(response.nextCursor);
      if (first) state.older = cursor;
      if (first || known >= 0 || !cursor) break;
    }
    for (const entry of fresh.reverse()) codexTimelineRow(state, entry);
    return state;
  };
  const readCodexEarlier = async (state: Timeline, id: string): Promise<Timeline> => {
    if (!state.older) return state;
    const response = object(
      await sources.codex('thread/items/list', {
        threadId: id,
        cursor: state.older,
        limit: 100,
        sortDirection: 'desc',
      }),
    );
    const entries = rows(response.data, 100).toReversed();
    state.older = nativeCursor(response.nextCursor);
    prepend(state, (earlier) => {
      for (const entry of entries) codexTimelineRow(earlier, entry);
    });
    return state;
  };
  const issue = (provider: HistoryProvider, id: string | null, position: Position): string => {
    const token = randomUUID();
    cursors.set(token, { provider, id, position });
    if (cursors.size > 512) {
      const oldest = cursors.keys().next().value;
      if (oldest) cursors.delete(oldest);
    }
    return token;
  };
  const page = async (
    provider: HistoryProvider,
    id: string | null,
    token: string | null,
    load: (position: Position) => Promise<HistoryPage | HistoryTranscript>,
  ): Promise<HistoryPage | HistoryTranscript> => {
    if (closed) throw new Error('기록 읽기가 종료되었습니다.');
    if (token === null) return load({ offset: 0, archived: false, native: null });
    const cursor = cursors.get(token);
    if (!cursor || cursor.provider !== provider || cursor.id !== id)
      throw new Error(
        '기록 페이지 커서가 만료되었거나 다른 대화의 커서입니다. 목록을 새로 읽어주세요.',
      );
    // Cached transport data is validated by the typed list/read boundary below.
    const result = await (cursor.result ??= load(cursor.position).catch((error: unknown) => {
      delete cursor.result;
      throw error;
    }));
    return result;
  };
  const reader: HistoryReader = {
    close: async () => {
      closed = true;
      await sources.close?.();
    },
    bind: async (provider, id) => {
      const key = `${provider}:${sessionId(id)}`;
      const found =
        provider === 'claude'
          ? Boolean(await sources.claudeInfo(id))
          : rows(
              object(
                await sources.codex('thread/items/list', {
                  threadId: id,
                  cursor: null,
                  limit: 1,
                  sortDirection: 'desc',
                }),
              ).data,
              1,
            ).length > 0;
      if (found) bound.add(key);
      return found;
    },
    timeline: async (provider, id, projectPath, cursor) => {
      if (closed) throw new Error('기록 읽기가 종료되었습니다.');
      const key = `${provider}:${sessionId(id)}`;
      // One read at a time per record; a failed read leaves the last good one for the next.
      const before = timelines.get(key) ?? Promise.resolve(emptyTimeline());
      // "Earlier" applies only to the read the renderer holds; otherwise this is a plain read.
      const after = before.then((state) =>
        cursor?.earlier && cursor.generation === state.generation
          ? provider === 'claude'
            ? readClaudeEarlier(state, projectPath, id)
            : readCodexEarlier(state, id)
          : provider === 'claude'
            ? readClaudeTimeline(state, projectPath, id)
            : readCodexTimeline(state, id),
      );
      timelines.delete(key);
      timelines.set(
        key,
        after.catch(() => before),
      );
      if (timelines.size > 16) {
        const oldest = timelines.keys().next().value;
        if (oldest) timelines.delete(oldest);
      }
      const state = await after;
      const start =
        cursor?.generation === state.generation && cursor.count <= state.messages.length
          ? cursor.count
          : 0;
      return {
        generation: state.generation,
        start,
        messages: state.messages.slice(start),
        hasEarlier: state.head > 0 || state.older !== null,
        notices: state.skipped ? [`읽지 못한 원본 기록 ${state.skipped}행은 건너뛰었습니다.`] : [],
      };
    },
    list: async (provider, token) =>
      parseHistoryPage(
        await page(provider, null, token, async (position) => {
          const notices = [
            'Provider의 주대화 기록을 표시합니다. 서브에이전트 대화는 별도 목록에 포함하지 않습니다.',
          ];
          let sessions: HistorySession[];
          let nextCursor: string | null = null;
          if (provider === 'claude') {
            const entries = rows(
              await sources.claudeList({ limit: 51, offset: position.offset }),
              51,
            );
            sessions = entries.slice(0, 50).map((entry) => metadata(entry, provider, false));
            if (entries.length > 50)
              nextCursor = issue(provider, null, { ...position, offset: position.offset + 50 });
          } else {
            const response = object(
              await sources.codex('thread/list', {
                limit: 50,
                cursor: position.native,
                archived: position.archived,
                sortKey: 'updated_at',
                sortDirection: 'desc',
                sourceKinds: ['cli', 'vscode', 'exec', 'appServer', 'unknown'],
                modelProviders: [],
                useStateDbOnly: true,
              }),
            );
            sessions = rows(response.data, 50).map((entry) =>
              metadata(entry, provider, position.archived),
            );
            const next = nativeCursor(response.nextCursor);
            if (next) nextCursor = issue(provider, null, { ...position, native: next });
            else if (!position.archived)
              nextCursor = issue(provider, null, { ...position, native: null, archived: true });
            notices.push(
              'Codex가 인덱스에 등록한 기록을 읽습니다. 일반 기록 다음에 보관된 기록을 표시합니다.',
            );
          }
          const unique = [...new Map(sessions.map((session) => [session.id, session])).values()];
          for (const session of unique) known.set(`${provider}:${session.id}`, session);
          return { sessions: unique, nextCursor, notices };
        }),
      ),
    evidence: async (provider, id) => {
      const first = await reader.read(provider, id, null);
      const combined: HistoryEvidencePage = { documents: [], events: [], notices: [], unseen: 0 };
      if (provider === 'claude' && sources.claudeEvidence) {
        let entries: unknown[] | null = null;
        try {
          entries = await sources.claudeEvidence(first.session);
        } catch {
          combined.notices.push('native-transcript-unavailable');
        }
        if (entries) {
          let agents: AgentRecord[] = [];
          try {
            const ids = claudeAgentLaunches(entries)
              .slice(0, usageLimits.agents)
              .map((launch) => launch.agentId);
            if (sources.claudeAgents) agents = await sources.claudeAgents(first.session, ids);
          } catch {
            // Sub-agents not read stay unknown; the main record's usage is kept.
          }
          return extractHistoryEvidence(provider, entries, agents);
        }
      }
      let cursor: string | null = null;
      for (let count = 0; count < 100; count++) {
        let entries: unknown[];
        let more: boolean;
        if (provider === 'claude') {
          entries = rows(
            await sources.claudeMessages(id, { offset: count * 100, limit: 101 }),
            101,
          );
          more = entries.length > 100;
          entries = entries.slice(0, 100);
        } else {
          // Newest pages first, so the page limit drops the oldest records; each page is put back in time order.
          const response = object(
            await sources.codex('thread/items/list', {
              threadId: id,
              cursor,
              limit: 100,
              sortDirection: 'desc',
            }),
          );
          entries = rows(response.data, 100).reverse();
          cursor = nativeCursor(response.nextCursor);
          more = cursor !== null;
        }
        const evidence = extractHistoryEvidence(provider, entries);
        combined.documents.push(...evidence.documents);
        // shortcut: the Claude fallback still pages from the start; it runs only when the full transcript cannot be read.
        if (provider === 'codex') combined.events.unshift(...evidence.events);
        else combined.events.push(...evidence.events);
        combined.notices.push(...evidence.notices);
        combined.unseen = (combined.unseen ?? 0) + (evidence.unseen ?? 0);
        if (!more) break;
        if (count === 99) combined.notices.push('history-page-limit');
      }
      if (combined.events.filter((event) => event.kind !== 'unknown').length > 10000)
        combined.notices.push('history-event-limit');
      combined.events = latestEvents(combined.events);
      if (new Set(combined.documents.map((document) => document.path)).size > 256)
        combined.notices.push('history-document-limit');
      combined.documents = [
        ...new Map(combined.documents.map((document) => [document.path, document])).values(),
      ].slice(0, 256);
      return combined;
    },
    read: async (provider, id, token) => {
      let session = known.get(`${provider}:${id}`);
      if (!session && bound.has(`${provider}:${id}`)) {
        let cursor: string | null = null;
        // ponytail: restore saved bindings through the same paginated index; no second indexing database.
        for (let count = 0; count < 100; count++) {
          const listed = await reader.list(provider, cursor);
          session = known.get(`${provider}:${id}`);
          if (session || !listed.nextCursor) break;
          cursor = listed.nextCursor;
        }
      }
      if (!session)
        throw new Error(
          bound.has(`${provider}:${id}`)
            ? '저장된 원본 세션을 최대 100페이지 조회 범위에서 찾지 못했습니다. 기록 목록을 더 불러오거나 원본 존재 여부를 확인하세요.'
            : '먼저 목록에서 확인한 세션만 열 수 있습니다.',
        );
      const sourceSession = session;
      return parseHistoryTranscript(
        await page(provider, id, token, async (position) => {
          const notices: string[] = [];
          let messages: HistoryMessage[];
          let nextCursor: string | null = null;
          if (provider === 'claude') {
            if (!(await sources.claudeInfo(id)))
              throw new Error('Claude 원본 세션이 사라졌거나 읽을 수 없습니다.');
            const entries = rows(
              await sources.claudeMessages(id, { offset: position.offset, limit: 101 }),
              101,
            );
            messages = entries.slice(0, 100).flatMap(claudeMessage);
            if (entries.length > 100)
              nextCursor = issue(provider, id, { ...position, offset: position.offset + 100 });
          } else {
            const response = object(
              await sources.codex('thread/items/list', {
                threadId: id,
                cursor: position.native,
                limit: 100,
                sortDirection: 'asc',
              }),
            );
            const entries = rows(response.data, 100);
            messages = entries.flatMap(codexMessage);
            const next = nativeCursor(response.nextCursor);
            if (next) nextCursor = issue(provider, id, { ...position, native: next });
          }
          return {
            session: sourceSession,
            messages: boundMessages(messages, notices),
            nextCursor,
            notices,
          };
        }),
      );
    },
  };
  return reader;
}
