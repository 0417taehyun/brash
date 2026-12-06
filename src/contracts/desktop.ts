import { isHandoffProvenance } from './handoff.js';
import type { HandoffBridge, HandoffProvenance, HandoffSource } from './handoff.js';
import type { HistoryEvidence } from './history-evidence.js';
import type { MemoryBridge } from './memory.js';
import { isPermissionMode } from './composer.js';
import type { ComposerOptions, PermissionMode } from './composer.js';
import type {
  HistoryPage,
  HistoryProvider,
  HistoryTimeline,
  HistoryTimelineCursor,
  HistoryTranscript,
} from './history.js';
import type { A2uiReference } from './a2ui.js';
import { parseCodexCompatibility } from './compatibility.js';
import type { CodexCompatibility } from './compatibility.js';
export type Provider = 'claude' | 'codex';
export type Attachment = {
  id: string;
  name: string;
  path: string;
  mime: string;
  size: number;
  kind: 'image' | 'document' | 'file' | 'video';
};
export type Question = { id: string; text: string; options: string[]; multiSelect: boolean };
export type Interaction =
  | { id: string; kind: 'question'; title: string; questions: Question[] }
  | { id: string; kind: 'approval'; title: string; detail: string };
export type InteractionAnswer = {
  requestId: string;
  decision?: 'allow' | 'deny';
  answers?: Record<string, string[]>;
};
export type RunStatus = 'running' | 'waiting' | 'stopping' | 'completed' | 'cancelled' | 'failed';
export type ObservationKind =
  'run' | 'skill' | 'tool' | 'approval' | 'question' | 'usage' | 'memory' | 'message';
export type ObservationPhase =
  'requested' | 'started' | 'completed' | 'failed' | 'cancelled' | 'unknown';
export type UsageScope = 'turn' | 'session' | 'unknown';
export type ObservationEvent = {
  id: string;
  spanId: string;
  parentSpanId: string | null;
  kind: ObservationKind;
  phase: ObservationPhase;
  label: string;
  source: 'host' | 'claude-sdk' | 'codex-app-server';
  receivedAt: string;
  nativeAt: string | null;
  nativeId: string | null;
  usage?: Record<string, number>;
  usageScope?: UsageScope;
  memoryEntryIds?: string[];
  memoryVersion?: string;
};
export type Run = {
  id: string;
  provider: Provider;
  role: 'implement' | 'review';
  model?: string;
  effort?: string;
  skillId?: string;
  permissionMode?: PermissionMode;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
  text: string;
  error: string | null;
  usage: Record<string, number> | null;
  usageScope?: UsageScope;
  observations?: ObservationEvent[];
  observationsDropped?: number;
  events: { at: string; label: string }[];
  interaction: Interaction | null;
  targetVersion: string | null;
  responses?: { question: string; answers: string[] }[];
  // Codex holds the message until another client's turn ends.
  queued?: boolean;
  // A request of this run was answered in another client sharing the conversation.
  answeredElsewhere?: boolean;
};
export type ChatEntry = {
  id: string;
  text: string;
  attachments: Attachment[];
  runId: string;
  uiAction?: string;
};
export type Artifact = {
  path: string;
  name: string;
  kind: 'html' | 'text' | 'image' | 'pdf';
  version: string;
  size: number;
};
export type Session = {
  id: string;
  title: string;
  workspacePath: string;
  provider: Provider;
  messages: ChatEntry[];
  runs: Run[];
  artifacts: Artifact[];
  attachments: Attachment[];
  createdAt: string;
  nativeSession?: { id: string };
  handoff?: HandoffProvenance;
};
export type DesktopState = {
  sessions: Session[];
  providers: { id: Provider; available: boolean; executable: string | null }[];
  storagePath: string;
  codexCompatibility?: CodexCompatibility;
};
export type ArtifactContent = {
  kind: Artifact['kind'];
  content: string;
  version: string;
  name: string;
  previewUrl?: string;
};
export type SendInput = {
  provider?: Provider;
  model?: string;
  effort?: string;
  skillId?: string;
  permissionMode?: PermissionMode;
  sessionId: string;
  text: string;
  attachmentIds: string[];
  a2ui?: A2uiReference & { runId: string };
  retryRunId?: string;
  // Sent by a choice card: plain text, never a command.
  fromCard?: true;
};
export type DesktopBridge = MemoryBridge &
  HandoffBridge & {
    historyInspect(provider: HistoryProvider, id: string): Promise<HistoryEvidence>;
    appInspect(id: string): Promise<HistoryEvidence>;
    historyDocument(id: string): Promise<ArtifactContent>;
    composerOptions(provider: Provider, sessionId: string | null): Promise<ComposerOptions>;
    historyList(provider: HistoryProvider, cursor: string | null): Promise<HistoryPage>;
    historyRead(
      provider: HistoryProvider,
      id: string,
      cursor: string | null,
    ): Promise<HistoryTranscript>;
    /** The bound conversation's native record since `cursor`, and whether a terminal has it open. */
    sessionTimeline(
      sessionId: string,
      cursor: HistoryTimelineCursor | null,
    ): Promise<HistoryTimeline>;
    resumeHistory: (provider: Provider, id: string) => Promise<string>;
    snapshot: () => Promise<DesktopState>;
    openProject: (provider: Provider, locale?: 'ko' | 'en') => Promise<string | null>;
    /** A new conversation in the same project as `source`, without a folder picker. */
    newConversation: (provider: Provider, source: HandoffSource) => Promise<string>;
    send: (input: SendInput) => Promise<void>;
    attach: (sessionId: string, locale?: 'ko' | 'en') => Promise<Attachment[]>;
    cancel: (runId: string) => Promise<void>;
    respond: (runId: string, answer: InteractionAnswer) => Promise<void>;
    review: (sessionId: string) => Promise<void>;
    refreshArtifacts: (sessionId: string) => Promise<Artifact[]>;
    previewIssues: (previewUrl: string) => Promise<string[]>;
    refreshHtml: (previewUrl: string) => Promise<ArtifactContent>;
    openHtml: (sessionId: string | null, locale?: 'ko' | 'en') => Promise<ArtifactContent | null>;
    artifact: (sessionId: string, path: string) => Promise<ArtifactContent>;
    onState: (listener: (state: DesktopState) => void) => () => void;
  };
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function requireString(value: unknown, label: string, max = 20000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`Invalid ${label}`);
  return value;
}
export function requireProvider(value: unknown): Provider {
  if (value !== 'claude' && value !== 'codex') throw new Error('Invalid provider');
  return value;
}
function requirePermissionMode(value: unknown): PermissionMode {
  if (!isPermissionMode(value)) throw new Error('Invalid permission mode');
  return value;
}
export function parseSend(value: unknown): SendInput {
  if (!isRecord(value) || !Array.isArray(value.attachmentIds) || value.attachmentIds.length > 12)
    throw new Error('Invalid message');
  if (value.retryRunId !== undefined && value.a2ui !== undefined)
    throw new Error('Choose action or retry');
  if (value.retryRunId !== undefined && value.attachmentIds.length)
    throw new Error('Retry cannot add attachments');
  if (value.a2ui !== undefined && !isRecord(value.a2ui)) throw new Error('Invalid A2UI action');
  if (value.fromCard !== undefined && value.fromCard !== true) throw new Error('Invalid message');
  const reference = isRecord(value.a2ui)
    ? {
        runId: requireString(value.a2ui.runId, 'runId', 100),
        surfaceId: requireString(value.a2ui.surfaceId, 'surfaceId', 120),
        componentId: requireString(value.a2ui.componentId, 'componentId', 120),
        itemId: requireString(value.a2ui.itemId, 'itemId', 120),
      }
    : undefined;
  return {
    ...(value.provider !== undefined ? { provider: requireProvider(value.provider) } : {}),
    ...(value.model !== undefined ? { model: requireString(value.model, 'model', 200) } : {}),
    ...(value.effort !== undefined ? { effort: requireString(value.effort, 'effort', 40) } : {}),
    ...(value.skillId !== undefined ? { skillId: requireString(value.skillId, 'skill', 200) } : {}),
    ...(value.permissionMode !== undefined
      ? { permissionMode: requirePermissionMode(value.permissionMode) }
      : {}),
    ...(reference ? { a2ui: reference } : {}),
    ...(value.fromCard === true ? { fromCard: true } : {}),
    ...(value.retryRunId !== undefined
      ? { retryRunId: requireString(value.retryRunId, 'retryRunId', 100) }
      : {}),
    sessionId: requireString(value.sessionId, 'sessionId', 100),
    text: requireString(value.text, 'message'),
    attachmentIds: value.attachmentIds.map((id) => requireString(id, 'attachmentId', 100)),
  };
}
export function parseAnswer(value: unknown): InteractionAnswer {
  if (!isRecord(value)) throw new Error('Invalid response');
  const requestId = requireString(value.requestId, 'requestId', 200);
  if (value.decision === 'allow' || value.decision === 'deny')
    return { requestId, decision: value.decision };
  if (!isRecord(value.answers)) throw new Error('Invalid answers');
  const answers: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(value.answers)) {
    if (!Array.isArray(values) || values.length > 30) throw new Error('Invalid answer values');
    answers[key] = values.map((item) => requireString(item, 'answer', 4000));
  }
  return { requestId, answers };
}
const string = (value: unknown): value is string => typeof value === 'string';
const number = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const nullableString = (value: unknown): value is string | null => value === null || string(value);
export function isAttachment(value: unknown): value is Attachment {
  return (
    isRecord(value) &&
    string(value.id) &&
    string(value.name) &&
    string(value.path) &&
    string(value.mime) &&
    number(value.size) &&
    ['image', 'document', 'file', 'video'].includes(String(value.kind))
  );
}
function isInteraction(value: unknown): value is Interaction | null {
  if (value === null) return true;
  if (!isRecord(value) || !string(value.id) || !string(value.title)) return false;
  if (value.kind === 'approval') return string(value.detail);
  return (
    value.kind === 'question' &&
    Array.isArray(value.questions) &&
    value.questions.every(
      (q) =>
        isRecord(q) &&
        string(q.id) &&
        string(q.text) &&
        Array.isArray(q.options) &&
        q.options.every(string) &&
        typeof q.multiSelect === 'boolean',
    )
  );
}
export function isArtifact(value: unknown): value is Artifact {
  return (
    isRecord(value) &&
    string(value.path) &&
    string(value.name) &&
    ['html', 'text', 'image', 'pdf'].includes(String(value.kind)) &&
    string(value.version) &&
    number(value.size)
  );
}
export function isObservation(value: unknown): value is ObservationEvent {
  const id = (item: unknown): item is string =>
    string(item) && item.length > 0 && item.length <= 400;
  const timestamp = (item: unknown): item is string =>
    string(item) && item.length <= 40 && Number.isFinite(Date.parse(item));
  return (
    isRecord(value) &&
    id(value.id) &&
    id(value.spanId) &&
    (value.parentSpanId === null || id(value.parentSpanId)) &&
    ['run', 'skill', 'tool', 'approval', 'question', 'usage', 'memory', 'message'].includes(
      String(value.kind),
    ) &&
    ['requested', 'started', 'completed', 'failed', 'cancelled', 'unknown'].includes(
      String(value.phase),
    ) &&
    string(value.label) &&
    value.label.length <= 200 &&
    ['host', 'claude-sdk', 'codex-app-server'].includes(String(value.source)) &&
    timestamp(value.receivedAt) &&
    (value.nativeAt === null || timestamp(value.nativeAt)) &&
    (value.nativeId === null || id(value.nativeId)) &&
    (value.usage === undefined ||
      (isRecord(value.usage) &&
        Object.keys(value.usage).length <= 40 &&
        Object.values(value.usage).every((n) => number(n) && n >= 0))) &&
    (value.usageScope === undefined ||
      (typeof value.usageScope === 'string' &&
        ['turn', 'session', 'unknown'].includes(value.usageScope))) &&
    (value.memoryEntryIds === undefined ||
      (Array.isArray(value.memoryEntryIds) &&
        value.memoryEntryIds.length <= 100 &&
        value.memoryEntryIds.every(id))) &&
    (value.memoryVersion === undefined ||
      (string(value.memoryVersion) && value.memoryVersion.length <= 12000))
  );
}
export function isSession(value: unknown): value is Session {
  if (!isRecord(value)) return false;
  return (
    string(value.id) &&
    string(value.title) &&
    string(value.workspacePath) &&
    (value.provider === 'claude' || value.provider === 'codex') &&
    string(value.createdAt) &&
    (value.handoff === undefined || isHandoffProvenance(value.handoff)) &&
    (value.nativeSession === undefined ||
      (isRecord(value.nativeSession) &&
        typeof value.nativeSession.id === 'string' &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
          value.nativeSession.id,
        ))) &&
    Array.isArray(value.attachments) &&
    value.attachments.every(isAttachment) &&
    Array.isArray(value.artifacts) &&
    value.artifacts.every(isArtifact) &&
    Array.isArray(value.messages) &&
    value.messages.every(
      (m) =>
        isRecord(m) &&
        string(m.id) &&
        string(m.text) &&
        string(m.runId) &&
        (m.uiAction === undefined || (string(m.uiAction) && m.uiAction.length <= 20000)) &&
        Array.isArray(m.attachments) &&
        m.attachments.every(isAttachment),
    ) &&
    Array.isArray(value.runs) &&
    value.runs.every(
      (r) =>
        isRecord(r) &&
        string(r.id) &&
        (r.model === undefined || (string(r.model) && r.model.length <= 200)) &&
        (r.effort === undefined || (string(r.effort) && r.effort.length <= 40)) &&
        (r.skillId === undefined || (string(r.skillId) && r.skillId.length <= 200)) &&
        (r.permissionMode === undefined || isPermissionMode(r.permissionMode)) &&
        (r.provider === 'claude' || r.provider === 'codex') &&
        (r.role === 'implement' || r.role === 'review') &&
        ['running', 'waiting', 'stopping', 'completed', 'cancelled', 'failed'].includes(
          String(r.status),
        ) &&
        string(r.startedAt) &&
        nullableString(r.endedAt) &&
        string(r.text) &&
        nullableString(r.error) &&
        nullableString(r.targetVersion) &&
        isInteraction(r.interaction) &&
        (r.responses === undefined ||
          (Array.isArray(r.responses) &&
            r.responses.every(
              (response) =>
                isRecord(response) &&
                string(response.question) &&
                Array.isArray(response.answers) &&
                response.answers.every(string),
            ))) &&
        (r.usage === null || (isRecord(r.usage) && Object.values(r.usage).every(number))) &&
        (r.usageScope === undefined ||
          (typeof r.usageScope === 'string' &&
            ['turn', 'session', 'unknown'].includes(r.usageScope))) &&
        (r.observations === undefined ||
          (Array.isArray(r.observations) &&
            r.observations.length <= 1000 &&
            r.observations.every(isObservation))) &&
        (r.observationsDropped === undefined ||
          (number(r.observationsDropped) &&
            Number.isSafeInteger(r.observationsDropped) &&
            r.observationsDropped >= 0)) &&
        (r.queued === undefined || typeof r.queued === 'boolean') &&
        (r.answeredElsewhere === undefined || typeof r.answeredElsewhere === 'boolean') &&
        Array.isArray(r.events) &&
        r.events.every((e) => isRecord(e) && string(e.at) && string(e.label)),
    )
  );
}
export function parseState(value: unknown): DesktopState {
  if (
    !isRecord(value) ||
    !Array.isArray(value.sessions) ||
    !value.sessions.every(isSession) ||
    !string(value.storagePath) ||
    !Array.isArray(value.providers)
  )
    throw new Error('Invalid application state');
  const providers: DesktopState['providers'] = value.providers.map((p) => {
    if (!isRecord(p) || typeof p.available !== 'boolean' || !nullableString(p.executable))
      throw new Error('Invalid provider state');
    return { id: requireProvider(p.id), available: p.available, executable: p.executable };
  });
  return {
    sessions: value.sessions,
    storagePath: value.storagePath,
    providers,
    ...(value.codexCompatibility === undefined
      ? {}
      : { codexCompatibility: parseCodexCompatibility(value.codexCompatibility) }),
  };
}
export function parseArtifactContent(value: unknown): ArtifactContent {
  if (!isRecord(value) || !string(value.content) || !string(value.version) || !string(value.name))
    throw new Error('Invalid artifact content');
  const kind = value.kind;
  if (kind !== 'html' && kind !== 'text' && kind !== 'image' && kind !== 'pdf')
    throw new Error('Invalid artifact type');
  if (
    value.previewUrl !== undefined &&
    (typeof value.previewUrl !== 'string' ||
      !/^brash-preview:\/\/[a-f0-9-]{36}\//.test(value.previewUrl))
  )
    throw new Error('Invalid preview URL');
  return {
    kind,
    content: value.content,
    version: value.version,
    name: value.name,
    ...(typeof value.previewUrl === 'string' ? { previewUrl: value.previewUrl } : {}),
  };
}
