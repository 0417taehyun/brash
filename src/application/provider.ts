import type {
  Attachment,
  Interaction,
  InteractionAnswer,
  Provider,
  ObservationKind,
  ObservationPhase,
  UsageScope,
} from '../contracts/desktop.js';
import type { PermissionMode } from '../contracts/composer.js';
export type ProviderEvent =
  | { type: 'text'; text: string }
  | { type: 'replaceText'; text: string }
  | { type: 'tool'; label: string }
  | { type: 'usage'; usage: Record<string, number>; scope?: UsageScope }
  | {
      type: 'observation';
      nativeId: string;
      parentNativeId?: string | null;
      kind: ObservationKind;
      phase: ObservationPhase;
      label: string;
      source: 'claude-sdk' | 'codex-app-server';
      nativeAt?: string | null;
    };
export type SelectedSkill = { name: string; path?: string; arguments?: string };
export type ProviderInput = {
  provider: Provider;
  executable: string;
  cwd: string;
  prompt: string;
  attachments: Attachment[];
  readOnly: boolean;
  explanationOnly?: boolean;
  resumeSessionId?: string;
  model?: string;
  effort?: string;
  selectedSkill?: SelectedSkill;
  // Claude only; omitted means the user's settings decide.
  permissionMode?: PermissionMode;
  signal: AbortSignal;
  onEvent: (event: ProviderEvent) => void;
  interact: (request: Interaction) => Promise<InteractionAnswer>;
};
export type ProviderResult = { status: 'completed' | 'cancelled'; text: string };
export type ProviderRunner = (input: ProviderInput) => Promise<ProviderResult>;
