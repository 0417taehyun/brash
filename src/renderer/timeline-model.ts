import type { Provider, Run } from '../contracts/desktop.js';
import type { HistoryTimelineMessage } from '../contracts/history.js';

export type TimelineEntry =
  | { kind: 'run'; at: number; run: Run }
  | { kind: 'native'; at: number; message: HistoryTimelineMessage };

/**
 * The native messages Brash did not write, which Brash shows beside its own runs. A row inside one of
 * this conversation's run windows is Brash's own unless Claude Code marks it typed in a terminal
 * (`cli`); Codex rows carry no such mark, so the window alone decides.
 */
export function nativeOnly(
  messages: readonly HistoryTimelineMessage[],
  runs: readonly Run[],
  provider: Provider,
): HistoryTimelineMessage[] {
  const windows = runs
    .filter((run) => run.provider === provider)
    .map((run) => ({
      start: Date.parse(run.startedAt),
      end: run.endedAt ? Date.parse(run.endedAt) : Infinity,
    }));
  return messages.filter((message) => {
    const at = Date.parse(message.at);
    return (
      message.entrypoint === 'cli' || !windows.some(({ start, end }) => at >= start && at <= end)
    );
  });
}

/** Brash's runs and the native messages in one time order; at the same time, the run comes first. */
export function mergeTimeline(
  runs: readonly Run[],
  messages: readonly HistoryTimelineMessage[],
): TimelineEntry[] {
  return [
    ...runs.map((run): TimelineEntry => ({ kind: 'run', at: Date.parse(run.startedAt), run })),
    ...messages.map((message): TimelineEntry => ({
      kind: 'native',
      at: Date.parse(message.at),
      message,
    })),
  ].toSorted((a, b) => a.at - b.at);
}
