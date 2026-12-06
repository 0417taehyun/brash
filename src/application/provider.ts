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
  | { type: 'session'; id: string }
  | { type: 'queued'; queued: boolean }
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
  instructions?: string;
  attachments: Attachment[];
  readOnly: boolean;
  explanationOnly?: boolean;
  resumeSessionId?: string;
  model?: string;
  effort?: string;
  selectedSkill?: SelectedSkill;
  permissionMode?: PermissionMode;
  signal: AbortSignal;
  onEvent: (event: ProviderEvent) => void;
  interact: (request: Interaction, withdrawn?: AbortSignal) => Promise<InteractionAnswer>;
  followUp?: (turn: (sink: ProviderTurn) => Promise<ProviderResult>) => void;
};
export type ProviderTurn = Pick<ProviderInput, 'signal' | 'onEvent' | 'interact'>;
export type ProviderResult = {
  status: 'completed' | 'cancelled';
  text: string;
};
export type ProviderRunner = (input: ProviderInput) => Promise<ProviderResult>;
