import type { HistoryEvidencePage } from '../contracts/history-evidence.js';
import type { ModelOption, SkillOption } from '../contracts/composer.js';
import type { Provider } from '../contracts/desktop.js';
import type {
  HistoryPage,
  HistoryProvider,
  HistoryTimeline,
  HistoryTimelineCursor,
  HistoryTranscript,
} from '../contracts/history.js';
import type {
  Artifact,
  ArtifactContent,
  Attachment,
  DesktopState,
  Session,
} from '../contracts/desktop.js';
import type { ProviderRunner, SelectedSkill } from './provider.js';

export interface HistoryReader {
  evidence?(provider: HistoryProvider, id: string): Promise<HistoryEvidencePage>;
  list(provider: HistoryProvider, cursor: string | null): Promise<HistoryPage>;
  read(provider: HistoryProvider, id: string, cursor: string | null): Promise<HistoryTranscript>;
  /**
   * Lets `read` find a native session Brash binds a conversation to, once the record exists (Claude's
   * session info, Codex's thread items); false when it does not.
   */
  bind(provider: HistoryProvider, id: string): Promise<boolean>;
  /** The record's messages in time order; a cursor from an earlier call returns only what was added. */
  timeline(
    provider: HistoryProvider,
    id: string,
    projectPath: string,
    cursor: HistoryTimelineCursor | null,
  ): Promise<Omit<HistoryTimeline, 'openElsewhere'>>;
  close(): Promise<void>;
}

export interface ModelCatalog {
  list(provider: Provider, executable: string, cwd: string): Promise<ModelOption[]>;
  close(): Promise<void>;
}

export interface SkillCatalog {
  list(
    provider: Provider,
    executable: string,
    cwd: string,
  ): Promise<{ skills: SkillOption[]; notices: string[] }>;
  resolve(provider: Provider, cwd: string, id: string): SelectedSkill;
  close(): Promise<void>;
}

export interface SessionStore {
  load(): Session[];
  save(sessions: Session[]): void;
  record(sessionId: string, event: Record<string, unknown>): void;
}

export type ReviewSnapshot = {
  path: string;
  version: string;
  attachments: Attachment[];
};

export interface DesktopWorkspace {
  create(id: string, folder: string): Promise<{ path: string; title: string }>;
  collectArtifacts(path: string): Promise<Artifact[]>;
  importAttachment(workspace: string, path: string): Promise<Attachment>;
  readArtifact(workspace: string, path: string): Promise<ArtifactContent>;
  reviewSnapshot(workspace: string, attachments: Attachment[]): Promise<ReviewSnapshot>;
  removeSnapshot(path: string): Promise<void>;
}

export type DesktopDependencies = {
  memory?: {
    context(workspacePath: string): { text: string; entryIds: string[]; version: string };
  };
  history: HistoryReader;
  models: ModelCatalog;
  skills: SkillCatalog;
  store: SessionStore;
  workspace: DesktopWorkspace;
  newId: () => string;
  // The Claude permission mode the user's settings start in for a folder.
  permissionDefault: (cwd: string) => Promise<{ mode: string; repoBypass: boolean }>;
  discoverProviders: () => Promise<DesktopState['providers']>;
  // Whether a terminal has this native conversation open; omitted means it is never known to be.
  openElsewhere?: (provider: Provider, id: string) => Promise<boolean>;
  runner: ProviderRunner;
};
