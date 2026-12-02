import type { ObservationEvent, Run } from '../contracts/desktop.js';

export type ObservedSpan = {
  id: string;
  kind: ObservationEvent['kind'];
  label: string;
  status: 'completed' | 'failed' | 'cancelled' | 'running' | 'waiting' | 'unknown';
  events: ObservationEvent[];
  first: ObservationEvent;
  last: ObservationEvent;
  receivedDuration: number | null;
};

export function observedSpans(run: Run): ObservedSpan[] {
  const groups = new Map<string, ObservationEvent[]>();
  for (const event of run.observations ?? []) {
    const group = groups.get(event.spanId) ?? [];
    group.push(event);
    groups.set(event.spanId, group);
  }
  return [...groups.entries()].flatMap(([id, events]): ObservedSpan[] => {
    const first = events[0];
    const last = events.at(-1);
    if (!first || !last) return [];
    const start = events.find((event) => event.phase === 'started' || event.phase === 'requested');
    const end = events.findLast((event) =>
      ['completed', 'failed', 'cancelled'].includes(event.phase),
    );
    const duration =
      start && end ? Date.parse(end.receivedAt) - Date.parse(start.receivedAt) : null;
    const active = ['running', 'waiting', 'stopping'].includes(run.status);
    const status = end
      ? end.phase === 'completed'
        ? 'completed'
        : end.phase === 'failed'
          ? 'failed'
          : 'cancelled'
      : !active || first.phase === 'unknown'
        ? 'unknown'
        : first.kind === 'approval' || first.kind === 'question'
          ? 'waiting'
          : 'running';
    return [
      {
        id,
        kind: first.kind,
        label: first.label,
        status,
        events,
        first,
        last,
        receivedDuration: duration !== null && duration >= 0 ? duration : null,
      },
    ];
  });
}
