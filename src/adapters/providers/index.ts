import type { ProviderInput, ProviderRunner } from '../../application/provider.js';
import { providerErrorSentence } from '../../contracts/compatibility.js';
import { cliVersion } from '../compatibility.js';
import { runClaude } from './claude.js';
import { runCodex } from './codex.js';
async function explained(input: ProviderInput, error: unknown): Promise<Error> {
  const original = error instanceof Error ? error.message : String(error);
  const version = await cliVersion({ executable: input.executable, timeout: 2000 });
  return new Error(providerErrorSentence(input.provider, version, original), { cause: error });
}
export const runProvider: ProviderRunner = async (input) => {
  const followUp = input.followUp;
  const explainedInput: ProviderInput = followUp
    ? {
        ...input,
        followUp: (turn) =>
          followUp((sink) =>
            turn(sink).catch(async (error: unknown) => {
              throw await explained(input, error);
            }),
          ),
      }
    : input;
  try {
    return await (input.provider === 'claude' ? runClaude : runCodex)(explainedInput);
  } catch (error) {
    throw await explained(input, error);
  }
};
