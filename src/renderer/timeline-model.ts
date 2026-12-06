import type { Provider, Run } from '../contracts/desktop.js';
import type { HistoryTimelineMessage } from '../contracts/history.js';

export type TimelineEntry =
  | { kind: 'run'; at: number; run: Run }
  | { kind: 'native'; at: number; message: HistoryTimelineMessage };

export function nativeOnly(
  messages: readonly HistoryTimelineMessage[],
  runs: readonly Run[],
  provider: Provider,
): HistoryTimelineMessage[] {
  const brashRunWindows = runs
    .filter((run) => run.provider === provider)
    .map((run) => ({
      start: Date.parse(run.startedAt),
      end: run.endedAt ? Date.parse(run.endedAt) : Infinity,
    }));
  return messages.filter((message) => {
    const at = Date.parse(message.at);
    return (
      message.entrypoint === 'cli' ||
      !brashRunWindows.some(({ start, end }) => at >= start && at <= end)
    );
  });
}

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
  ].toSorted((left, right) => left.at - right.at);
}
