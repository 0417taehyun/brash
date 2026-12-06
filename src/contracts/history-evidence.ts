export type HistoryDocumentReference = { path: string; sourceMessageId: string };
export type HistoryEvent = {
  id: string;
  nativeId: string | null;
  parentId: string | null;
  messageId: string;
  /** `host`: a message another session or agent sent, which is neither a request nor a tool. */
  kind: 'tool' | 'skill' | 'message' | 'host' | 'unknown';
  label: string;
  phase: 'requested' | 'completed' | 'failed' | 'cancelled' | 'unknown';
  nativeAt: string | null;
  endedAt: string | null;
  detail: string;
  /** A notice or message that began a new turn after the agent had stopped; it ends the response span. */
  startsTurn?: true;
  /** A request the user interrupted (Claude records `[Request interrupted by user]` after it). */
  interrupted?: true;
};
/** The label of the message event Claude Code's compacted-conversation summary starts; not a request. */
export const compactedLabel = 'Compacted summary';
export type TokenUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };
/**
 * One model call of the main conversation, counted once per message id. `spanId` is the event that opened
 * its span in record order (a request, a compacted summary or a notice that started a turn), never by time;
 * `at` is the time of its last row.
 */
export type ModelCall = {
  messageId: string;
  spanId: string | null;
  at: string | null;
  /** Null when the row records usage in a shape that cannot be read: unknown, never zero. */
  usage: TokenUsage | null;
};
/**
 * A sub-agent, linked only by the agentId the result of the tool call `toolId` recorded. An empty agentId
 * is an Agent or Task call whose result recorded none (interrupted, failed or not yet recorded).
 */
export type SubAgent = {
  agentId: string;
  toolId: string;
  name: string;
  firstAt: string | null;
  lastAt: string | null;
  /** Null when its record is missing, unreadable, broken or its id is not valid: unknown, never zero. */
  usage: TokenUsage | null;
  calls: number | null;
  /** Its record was longer than the read limit: the values are a lower bound. */
  partial: boolean;
};
/** Claude's recorded usage; absent where the record has none per request (Codex) or could not be read whole. */
export type HistoryUsage = { calls: ModelCall[]; agents: SubAgent[]; limited: boolean };
export const usageLimits = { calls: 20000, agents: 200 };
/** A background task's end notice is a tool event whose detail names its status. */
const taskNoticePrefix = 'Background task ';
export const taskNoticeDetail = (status: string) =>
  `${taskNoticePrefix}${status || 'status not recorded'}`;
export const isTaskNotice = (event: { kind: string; detail: string }) =>
  event.kind === 'tool' && event.detail.startsWith(taskNoticePrefix);
export type HistoryEvidencePage = {
  documents: HistoryDocumentReference[];
  events: HistoryEvent[];
  notices: string[];
  usage?: HistoryUsage;
  unseen?: number;
};
export type HistoryDocument = HistoryDocumentReference & {
  id: string;
  name: string;
  status: 'available' | 'missing' | 'unreadable';
  isUnbuiltSource: boolean;
};
export type HistoryEvidence = {
  documents: HistoryDocument[];
  events: HistoryEvent[];
  notices: string[];
  complete: boolean;
  usage?: HistoryUsage;
  unseen?: number;
};
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}
function date(value: unknown): boolean {
  return value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
}
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit;
function tokens(value: unknown): TokenUsage {
  if (
    !record(value) ||
    !count(value.input) ||
    !count(value.output) ||
    !count(value.cacheRead) ||
    !count(value.cacheWrite)
  )
    throw new Error('Invalid history usage');
  return {
    input: value.input,
    output: value.output,
    cacheRead: value.cacheRead,
    cacheWrite: value.cacheWrite,
  };
}
function usage(value: unknown): HistoryUsage {
  if (
    !record(value) ||
    !Array.isArray(value.calls) ||
    !Array.isArray(value.agents) ||
    value.calls.length > usageLimits.calls ||
    value.agents.length > usageLimits.agents ||
    typeof value.limited !== 'boolean'
  )
    throw new Error('Invalid history usage');
  const calls = value.calls.map((item): ModelCall => {
    if (
      !record(item) ||
      !text(item.messageId, 200) ||
      !(item.spanId === null || text(item.spanId, 400)) ||
      !date(item.at) ||
      !(item.at === null || typeof item.at === 'string')
    )
      throw new Error('Invalid history model call');
    return {
      messageId: item.messageId,
      spanId: item.spanId,
      at: item.at,
      usage: item.usage === null ? null : tokens(item.usage),
    };
  });
  const agents = value.agents.map((item): SubAgent => {
    if (
      !record(item) ||
      !text(item.agentId, 200) ||
      !text(item.toolId, 200) ||
      !text(item.name, 400) ||
      !date(item.firstAt) ||
      !date(item.lastAt) ||
      !(item.firstAt === null || typeof item.firstAt === 'string') ||
      !(item.lastAt === null || typeof item.lastAt === 'string') ||
      !(item.calls === null || count(item.calls)) ||
      typeof item.partial !== 'boolean'
    )
      throw new Error('Invalid history sub-agent');
    return {
      agentId: item.agentId,
      toolId: item.toolId,
      name: item.name,
      firstAt: item.firstAt,
      lastAt: item.lastAt,
      usage: item.usage === null ? null : tokens(item.usage),
      calls: item.calls,
      partial: item.partial,
    };
  });
  return { calls, agents, limited: value.limited };
}
export function parseHistoryEvidencePage(value: unknown): HistoryEvidencePage {
  if (
    !record(value) ||
    !Array.isArray(value.documents) ||
    !Array.isArray(value.events) ||
    value.documents.length > 256 ||
    value.events.length > 10000 ||
    !strings(value.notices)
  )
    throw new Error('Invalid history evidence');
  const documents = value.documents.map((item) => {
    if (
      !record(item) ||
      typeof item.path !== 'string' ||
      item.path.length > 4096 ||
      typeof item.sourceMessageId !== 'string'
    )
      throw new Error('Invalid history document');
    return { path: item.path, sourceMessageId: item.sourceMessageId };
  });
  const events: HistoryEvent[] = value.events.map((item) => {
    if (
      !record(item) ||
      typeof item.id !== 'string' ||
      typeof item.messageId !== 'string' ||
      typeof item.label !== 'string' ||
      typeof item.detail !== 'string' ||
      !(item.nativeId === null || typeof item.nativeId === 'string') ||
      !(item.parentId === null || typeof item.parentId === 'string') ||
      !date(item.nativeAt) ||
      !date(item.endedAt)
    )
      throw new Error('Invalid history event');
    const { kind, phase, nativeAt, endedAt } = item;
    if (
      kind !== 'tool' &&
      kind !== 'skill' &&
      kind !== 'message' &&
      kind !== 'host' &&
      kind !== 'unknown'
    )
      throw new Error('Invalid history event kind');
    if (
      phase !== 'requested' &&
      phase !== 'completed' &&
      phase !== 'failed' &&
      phase !== 'cancelled' &&
      phase !== 'unknown'
    )
      throw new Error('Invalid history event phase');
    if (
      !(nativeAt === null || typeof nativeAt === 'string') ||
      !(endedAt === null || typeof endedAt === 'string')
    )
      throw new Error('Invalid history event time');
    return {
      id: item.id,
      nativeId: item.nativeId,
      parentId: item.parentId,
      messageId: item.messageId,
      kind,
      phase,
      nativeAt,
      endedAt,
      label: item.label,
      detail: item.detail,
      ...(item.startsTurn === true ? { startsTurn: true } : {}),
      ...(item.interrupted === true ? { interrupted: true } : {}),
    };
  });
  return {
    documents,
    events,
    notices: value.notices,
    ...(value.usage === undefined ? {} : { usage: usage(value.usage) }),
    ...(count(value.unseen) ? { unseen: value.unseen } : {}),
  };
}
export function parseHistoryEvidence(value: unknown): HistoryEvidence {
  const page = parseHistoryEvidencePage(value);
  if (!record(value) || !Array.isArray(value.documents) || typeof value.complete !== 'boolean')
    throw new Error('Invalid history evidence');
  const documents: HistoryDocument[] = value.documents.map((item, index) => {
    const reference = page.documents[index];
    if (
      !reference ||
      !record(item) ||
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      (item.status !== 'available' && item.status !== 'missing' && item.status !== 'unreadable') ||
      typeof item.isUnbuiltSource !== 'boolean'
    )
      throw new Error('Invalid history document');
    return {
      ...reference,
      id: item.id,
      name: item.name,
      status: item.status,
      isUnbuiltSource: item.isUnbuiltSource,
    };
  });
  return { ...page, documents, complete: value.complete };
}
