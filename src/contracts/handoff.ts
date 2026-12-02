export type HandoffProvider = 'claude' | 'codex';
export type HandoffSource =
  { kind: 'session'; id: string } | { kind: 'history'; provider: HandoffProvider; id: string };
export type HandoffDraft = {
  id: string;
  source: HandoffSource;
  targetProvider: HandoffProvider;
  sourceProvider: HandoffProvider;
  sourceTitle: string;
  sourceNativeId: string | null;
  brief: string;
  limitations: string[];
};
export type HandoffProvenance = {
  source: HandoffSource;
  sourceProvider: HandoffProvider;
  sourceTitle: string;
  sourceNativeId: string | null;
  brief: string;
  createdAt: string;
};
export type HandoffBridge = {
  prepareHandoff(source: HandoffSource, targetProvider: HandoffProvider): Promise<HandoffDraft>;
  confirmHandoff(id: string, editedBrief: string): Promise<string>;
};
export const handoffBriefLimit = 16000;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function provider(value: unknown): value is HandoffProvider {
  return value === 'claude' || value === 'codex';
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}
export function parseHandoffSource(value: unknown): HandoffSource {
  if (!record(value) || !identifier(value.id)) throw new Error('Invalid handoff source');
  if (value.kind === 'session') return { kind: value.kind, id: value.id };
  if (value.kind === 'history' && provider(value.provider))
    return { kind: value.kind, provider: value.provider, id: value.id };
  throw new Error('Invalid handoff source');
}
export function parseHandoffBrief(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > handoffBriefLimit)
    throw new Error('Context brief must contain 1–16,000 characters.');
  return value;
}
function isSource(value: unknown): boolean {
  try {
    parseHandoffSource(value);
    return true;
  } catch {
    return false;
  }
}
function isContext(
  value: Record<string, unknown>,
): value is Record<string, unknown> & Omit<HandoffProvenance, 'createdAt'> {
  return (
    isSource(value.source) &&
    provider(value.sourceProvider) &&
    typeof value.sourceTitle === 'string' &&
    value.sourceTitle.length <= 2000 &&
    (value.sourceNativeId === null || identifier(value.sourceNativeId)) &&
    typeof value.brief === 'string' &&
    value.brief.trim().length > 0 &&
    value.brief.length <= handoffBriefLimit
  );
}
export function isHandoffProvenance(value: unknown): value is HandoffProvenance {
  return (
    record(value) &&
    isContext(value) &&
    typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt))
  );
}
export function parseHandoffDraft(value: unknown): HandoffDraft {
  if (
    !record(value) ||
    !isContext(value) ||
    !provider(value.sourceProvider) ||
    !identifier(value.id) ||
    !provider(value.targetProvider) ||
    value.sourceProvider === value.targetProvider ||
    !Array.isArray(value.limitations) ||
    !value.limitations.every((item) => typeof item === 'string')
  )
    throw new Error('Invalid handoff draft');
  return {
    id: value.id,
    source: parseHandoffSource(value.source),
    targetProvider: value.targetProvider,
    sourceProvider: value.sourceProvider,
    sourceTitle: value.sourceTitle,
    sourceNativeId: value.sourceNativeId,
    brief: parseHandoffBrief(value.brief),
    limitations: value.limitations,
  };
}
