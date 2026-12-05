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
  // The native session or thread a new implementation run created, as soon as it is known, so its
  // conversation can be bound to it however the run ends.
  | { type: 'session'; id: string }
  // Codex holds the message until the turn in progress (from another client) ends, then sends it.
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
  // What the user wrote (the CLI records it as their message); Brash's own context goes in `instructions`.
  prompt: string;
  instructions?: string;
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
  // `withdrawn` aborts when another client sharing the conversation answered first.
  interact: (request: Interaction, withdrawn?: AbortSignal) => Promise<InteractionAnswer>;
  // Claude only: Claude started a turn by itself after this run ended, because a background task
  // it started finished, as in the terminal. The host opens a run and hands `turn` its sink.
  followUp?: (turn: (sink: ProviderTurn) => Promise<ProviderResult>) => void;
};
/** Where one turn's events, questions and stop request go. */
export type ProviderTurn = Pick<ProviderInput, 'signal' | 'onEvent' | 'interact'>;
export type ProviderResult = {
  status: 'completed' | 'cancelled';
  text: string;
};
export type ProviderRunner = (input: ProviderInput) => Promise<ProviderResult>;
