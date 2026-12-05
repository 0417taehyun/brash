export type HistoryProvider = 'claude' | 'codex';
export type HistorySession = {
  id: string;
  provider: HistoryProvider;
  title: string;
  projectPath: string | null;
  updatedAt: string;
  archived: boolean;
};
export type HistoryPage = {
  sessions: HistorySession[];
  nextCursor: string | null;
  notices: string[];
};
export type HistoryMessage = {
  id: string;
  role: 'user' | 'assistant' | 'notice';
  text: string;
  /** Claude Code injected this user message to continue a compacted conversation. */
  isCompactSummary?: true;
};
export type HistoryTranscript = {
  session: HistorySession;
  messages: HistoryMessage[];
  nextCursor: string | null;
  notices: string[];
};
/** A message of the native record, placed in time for one timeline with the Brash conversation. */
export type HistoryTimelineMessage = HistoryMessage & {
  /** The row's time; a row without one takes the time of the row before it. */
  at: string;
  /** Claude Code's `entrypoint` (`cli` is a terminal); null when the record has none (Codex). */
  entrypoint: string | null;
};
/**
 * Where the renderer's copy of a timeline ends: the read's generation and how many messages it holds.
 * `earlier` asks for the part of the record before the first message instead of what was added.
 */
export type HistoryTimelineCursor = { generation: string; count: number; earlier?: boolean };
export type HistoryTimeline = {
  /** Changes when the messages before the cursor changed: the record read again, or an earlier part added. */
  generation: string;
  /** Index of `messages[0]` in the whole timeline: 0 replaces, more appends. */
  start: number;
  messages: HistoryTimelineMessage[];
  /** The record has a part before `messages[0]` not read yet. */
  hasEarlier: boolean;
  notices: string[];
  /** A terminal has this conversation open, so Brash does not send to it. */
  openElsewhere: boolean;
};
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function string(value: unknown): value is string {
  return typeof value === 'string';
}
function nullableString(value: unknown): value is string | null {
  return value === null || string(value);
}
export function parseHistoryCursor(value: unknown): string | null {
  if (value === null) return null;
  if (!string(value) || !value.length || value.length > 4096)
    throw new Error('Invalid history cursor');
  return value;
}
export function isHistorySession(value: unknown): value is HistorySession {
  return (
    record(value) &&
    string(value.id) &&
    (value.provider === 'claude' || value.provider === 'codex') &&
    string(value.title) &&
    nullableString(value.projectPath) &&
    string(value.updatedAt) &&
    Number.isFinite(Date.parse(value.updatedAt)) &&
    typeof value.archived === 'boolean'
  );
}
export function parseHistoryPage(value: unknown): HistoryPage {
  if (
    !record(value) ||
    !Array.isArray(value.sessions) ||
    !value.sessions.every(isHistorySession) ||
    !nullableString(value.nextCursor) ||
    !Array.isArray(value.notices) ||
    !value.notices.every(string)
  )
    throw new Error('Invalid history list');
  return { sessions: value.sessions, nextCursor: value.nextCursor, notices: value.notices };
}
export function parseHistoryTimelineCursor(value: unknown): HistoryTimelineCursor | null {
  if (value === null) return null;
  if (
    !record(value) ||
    !string(value.generation) ||
    !value.generation.length ||
    value.generation.length > 100 ||
    typeof value.count !== 'number' ||
    !Number.isSafeInteger(value.count) ||
    value.count < 0
  )
    throw new Error('Invalid timeline cursor');
  return { generation: value.generation, count: value.count, earlier: value.earlier === true };
}
export function parseHistoryTimeline(value: unknown): HistoryTimeline {
  if (
    !record(value) ||
    !string(value.generation) ||
    typeof value.start !== 'number' ||
    !Number.isSafeInteger(value.start) ||
    value.start < 0 ||
    !Array.isArray(value.messages) ||
    typeof value.hasEarlier !== 'boolean' ||
    !Array.isArray(value.notices) ||
    !value.notices.every(string) ||
    typeof value.openElsewhere !== 'boolean'
  )
    throw new Error('Invalid history timeline');
  const raws = value.messages;
  const messages = parseMessages(raws).map((message, index) => {
    const raw: unknown = raws[index];
    if (
      !record(raw) ||
      !string(raw.at) ||
      !Number.isFinite(Date.parse(raw.at)) ||
      !nullableString(raw.entrypoint)
    )
      throw new Error('Invalid timeline message');
    return { ...message, at: raw.at, entrypoint: raw.entrypoint };
  });
  return {
    generation: value.generation,
    start: value.start,
    messages,
    hasEarlier: value.hasEarlier,
    notices: value.notices,
    openElsewhere: value.openElsewhere,
  };
}
function parseMessages(values: unknown[]): HistoryMessage[] {
  return values.map((message) => {
    if (
      !record(message) ||
      !string(message.id) ||
      !string(message.text) ||
      !['user', 'assistant', 'notice'].includes(String(message.role))
    )
      throw new Error('Invalid history message');
    const role = message.role;
    if (role !== 'user' && role !== 'assistant' && role !== 'notice')
      throw new Error('Invalid history role');
    return {
      id: message.id,
      text: message.text,
      role,
      ...(message.isCompactSummary === true ? { isCompactSummary: true } : {}),
    };
  });
}
export function parseHistoryTranscript(value: unknown): HistoryTranscript {
  if (
    !record(value) ||
    !isHistorySession(value.session) ||
    !Array.isArray(value.messages) ||
    !nullableString(value.nextCursor) ||
    !Array.isArray(value.notices) ||
    !value.notices.every(string)
  )
    throw new Error('Invalid history transcript');
  return {
    session: value.session,
    messages: parseMessages(value.messages),
    nextCursor: value.nextCursor,
    notices: value.notices,
  };
}
