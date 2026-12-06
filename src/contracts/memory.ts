export type MemoryKind = 'note' | 'glossary' | 'feedback';
export type MemoryScope = 'global' | 'project';
export type MemoryEntry = {
  id: string;
  revision: number;
  kind: MemoryKind;
  scope: MemoryScope;
  projectPath: string | null;
  title: string;
  body: string;
  includeInContext: boolean;
  sourceRunId: string | null;
  createdAt: string;
  updatedAt: string;
};
export type MemorySaveInput = {
  id?: string;
  expectedRevision?: number;
  sessionId: string | null;
  kind: MemoryKind;
  scope: MemoryScope;
  title: string;
  body: string;
  includeInContext: boolean;
  sourceRunId?: string | null;
};
export type MemoryBridge = {
  memoryList(sessionId: string | null): Promise<MemoryEntry[]>;
  memorySave(input: MemorySaveInput): Promise<MemoryEntry>;
  memoryDelete(id: string, sessionId: string | null): Promise<void>;
};
export const memoryLimits = { entries: 200, title: 160, body: 8000, context: 12000 } as const;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function text(value: unknown, maximumLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maximumLength &&
    !value.includes('\0')
  );
}
function nullableId(value: unknown): value is string | null {
  return value === null || text(value, 120);
}
function kind(value: unknown): value is MemoryKind {
  return value === 'note' || value === 'glossary' || value === 'feedback';
}
function scope(value: unknown): value is MemoryScope {
  return value === 'global' || value === 'project';
}
function revision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function date(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    value.length <= 40 &&
    Number.isFinite(Date.parse(value))
  );
}
export function parseMemorySave(value: unknown): MemorySaveInput {
  if (
    !record(value) ||
    !nullableId(value.sessionId) ||
    !kind(value.kind) ||
    !scope(value.scope) ||
    !text(value.title, memoryLimits.title) ||
    !text(value.body, memoryLimits.body) ||
    typeof value.includeInContext !== 'boolean' ||
    (value.id !== undefined && !text(value.id, 120)) ||
    (value.expectedRevision !== undefined && !revision(value.expectedRevision)) ||
    (value.sourceRunId !== undefined && !nullableId(value.sourceRunId)) ||
    (value.scope === 'project' && value.sessionId === null) ||
    (value.id !== undefined && value.expectedRevision === undefined)
  )
    throw new Error('Invalid memory input');
  return {
    ...(typeof value.id === 'string' ? { id: value.id } : {}),
    ...(typeof value.expectedRevision === 'number'
      ? { expectedRevision: value.expectedRevision }
      : {}),
    sessionId: value.sessionId,
    kind: value.kind,
    scope: value.scope,
    title: value.title.trim(),
    body: value.body.trim(),
    includeInContext: value.includeInContext,
    ...(value.sourceRunId !== undefined ? { sourceRunId: value.sourceRunId } : {}),
  };
}
export function parseMemoryEntry(value: unknown): MemoryEntry {
  if (
    !record(value) ||
    !text(value.id, 120) ||
    !revision(value.revision) ||
    !kind(value.kind) ||
    !scope(value.scope) ||
    !(value.projectPath === null || text(value.projectPath, 4096)) ||
    (value.scope === 'global' ? value.projectPath !== null : value.projectPath === null) ||
    !text(value.title, memoryLimits.title) ||
    !text(value.body, memoryLimits.body) ||
    typeof value.includeInContext !== 'boolean' ||
    !nullableId(value.sourceRunId) ||
    !date(value.createdAt) ||
    !date(value.updatedAt)
  )
    throw new Error('Invalid memory entry');
  return {
    id: value.id,
    revision: value.revision,
    kind: value.kind,
    scope: value.scope,
    projectPath: value.projectPath,
    title: value.title,
    body: value.body,
    includeInContext: value.includeInContext,
    sourceRunId: value.sourceRunId,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}
export function parseMemoryList(value: unknown): MemoryEntry[] {
  if (!Array.isArray(value) || value.length > memoryLimits.entries)
    throw new Error('Invalid memory list');
  const entries = value.map(parseMemoryEntry);
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length)
    throw new Error('Duplicate memory identity');
  return entries;
}
export function parseMemoryFile(value: unknown): MemoryEntry[] {
  if (!record(value) || value.version !== 1) throw new Error('Unsupported memory file version');
  return parseMemoryList(value.entries);
}
