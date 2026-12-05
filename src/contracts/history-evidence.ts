export type HistoryDocumentReference = { path: string; sourceMessageId: string };
export type HistoryEvent = {
  id: string;
  nativeId: string | null;
  parentId: string | null;
  messageId: string;
  /** `host`: a message another session or agent sent, which is neither a request nor a tool. */
  kind: 'tool' | 'skill' | 'message' | 'host';
  label: string;
  phase: 'requested' | 'completed' | 'failed' | 'cancelled' | 'unknown';
  nativeAt: string | null;
  endedAt: string | null;
  detail: string;
  /** A notice or message that began a new turn after the agent had stopped; it ends the response span. */
  startsTurn?: true;
};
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
    if (kind !== 'tool' && kind !== 'skill' && kind !== 'message' && kind !== 'host')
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
    };
  });
  return { documents, events, notices: value.notices };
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
