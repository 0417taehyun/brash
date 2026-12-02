import type { ProviderRunner } from '../../application/provider.js';
import { runClaude } from './claude.js';
import { runCodex } from './codex.js';
export const runProvider: ProviderRunner = (input) =>
  input.provider === 'claude' ? runClaude(input) : runCodex(input);
