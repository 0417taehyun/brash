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
  const messages: HistoryMessage[] = value.messages.map((message) => {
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
  return {
    session: value.session,
    messages,
    nextCursor: value.nextCursor,
    notices: value.notices,
  };
}
