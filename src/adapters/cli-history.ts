import { readClaudeHistoryEvidence } from './claude-history-evidence.js';
import { extractHistoryEvidence } from './history-extraction.js';
import type { HistoryEvidencePage } from '../contracts/history-evidence.js';
import type { HistoryReader } from '../application/desktop-ports.js';
import { randomUUID } from 'node:crypto';
import { listSessions, getSessionInfo, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import type {
  HistoryProvider,
  HistorySession,
  HistoryPage,
  HistoryMessage,
  HistoryTranscript,
} from '../contracts/history.js';
import { isRecord } from '../contracts/desktop.js';
import { createCodexHistorySource } from './codex-history.js';
import { parseHistoryPage, parseHistoryTranscript } from '../contracts/history.js';
import type { HistoryMethod } from './codex-history.js';

type Sources = {
  claudeEvidence?: (session: HistorySession) => Promise<unknown[]>;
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
function content(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) throw new Error('대화 내용 형식이 올바르지 않습니다.');
  if (value.length > 1000) throw new Error('메시지의 내용 블록이 너무 많습니다.');
  return value
    .map((entry) => {
      const block = object(entry);
      const kind = text(block.type, 80);
      if (kind === 'text' || kind === 'input_text' || kind === 'output_text')
        return text(block.text, 20001);
      if (kind === 'tool_use') return `[도구 요청: ${text(block.name, 100)} · 입력 인자 생략]`;
      if (kind === 'tool_result')
        return `[도구 결과: ${block.is_error === true ? '오류' : '기록 있음'} · 원문 생략]`;
      if (/image/i.test(kind)) return '[이미지 첨부 · 원본 내용은 이 보기에서 표시하지 않습니다.]';
      if (/document|file/i.test(kind))
        return '[문서 첨부 · 원본 내용은 이 보기에서 표시하지 않습니다.]';
      if (/audio|video/i.test(kind))
        return '[음성·동영상 첨부 · 원본 내용은 이 보기에서 표시하지 않습니다.]';
      if (/thinking|reasoning/i.test(kind)) return '[추론 블록 · 표시 생략]';
      return `[지원하지 않는 내용 블록: ${kind}]`;
    })
    .join('\n');
}
function claudeMessage(value: unknown): HistoryMessage {
  const row = object(value);
  const body = object(row.message);
  const id = text(row.uuid, 200);
  const role = row.type;
  if (role !== 'user' && role !== 'assistant' && role !== 'system')
    throw new Error('Claude 대화 역할이 올바르지 않습니다.');
  const toolOnly =
    Array.isArray(body.content) &&
    body.content.length > 0 &&
    body.content.every(
      (block: unknown) =>
        isRecord(block) && (block.type === 'tool_use' || block.type === 'tool_result'),
    );
  return {
    id,
    role: toolOnly ? 'tool' : role === 'system' ? 'notice' : role,
    text: content(body.content) || '[텍스트 없는 메시지]',
  };
}
function codexMessage(value: unknown): HistoryMessage {
  const wrapper = object(value);
  const row = object(wrapper.item);
  const id = `${text(wrapper.turnId, 200)}:${text(row.id, 200)}`;
  const kind = text(row.type, 100);
  if (kind === 'userMessage')
    return { id, role: 'user', text: content(row.content) || '[텍스트 없는 메시지]' };
  if (kind === 'agentMessage') {
    const moderation = isRecord(row.moderation) ? row.moderation : null;
    const display = moderation && isRecord(moderation.display) ? moderation.display : null;
    if (display && display.mode !== 'show')
      return { id, role: 'notice', text: '[Provider가 이 응답의 표시를 제한했습니다.]' };
    return { id, role: 'assistant', text: text(row.text, 20001) || '[텍스트 없는 메시지]' };
  }
  if (kind === 'reasoning') return { id, role: 'notice', text: '[추론 기록 · 표시 생략]' };
  if (
    [
      'commandExecution',
      'fileChange',
      'mcpToolCall',
      'dynamicToolCall',
      'webSearch',
      'imageView',
      'imageGeneration',
      'collabAgentToolCall',
    ].includes(kind)
  )
    return {
      id,
      role: 'tool',
      text: `[도구 기록: ${kind}${typeof row.status === 'string' ? ` · ${row.status.slice(0, 80)}` : ''} · 입력·출력 원문 생략]`,
    };
  return {
    id,
    role: 'notice',
    text: `[기타 기록: ${kind} · 원문은 이 보기에서 표시하지 않습니다.]`,
  };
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
      const combined: HistoryEvidencePage = { documents: [], events: [], notices: [] };
      if (provider === 'claude' && sources.claudeEvidence) {
        try {
          const evidence = extractHistoryEvidence(
            provider,
            await sources.claudeEvidence(first.session),
          );
          evidence.notices.push('native-transcript-all-records');
          return evidence;
        } catch {
          combined.notices.push('native-transcript-unavailable');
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
        if (!more) break;
        if (count === 99) combined.notices.push('history-page-limit');
      }
      if (combined.events.length > 10000) combined.notices.push('history-event-limit');
      combined.events = combined.events.slice(-10000);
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
            messages = entries.slice(0, 100).map(claudeMessage);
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
            messages = entries.map(codexMessage);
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
