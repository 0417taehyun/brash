import type { ChatEntry, Run, RunStatus } from '../contracts/desktop.js';
import type { HistoryEvent } from '../contracts/history-evidence.js';
import { observedSpans } from './live-observation-model.js';

export type LaneStatus =
  'completed' | 'failed' | 'cancelled' | 'running' | 'waiting' | 'requested' | 'unknown';
export type LaneKind = 'user' | 'wait' | 'agent' | 'skill' | 'tool' | 'host';
export type LaneItem = {
  id: string;
  scope: string;
  lane: string;
  kind: LaneKind;
  label: string;
  detail: string;
  status: LaneStatus;
  /** Epoch milliseconds; null when the source recorded no time. */
  start: number | null;
  end: number | null;
  /** Computed from other records rather than observed directly. */
  derived: boolean;
};
export type PlacedItem = { item: LaneItem; x0: number; x1: number; row: number };
export type LaneLayout = {
  axis: 'time' | 'order';
  origin: number | null;
  span: number;
  truncated: number;
  lanes: { key: string; kind: LaneKind; rows: number; items: PlacedItem[] }[];
};

const rank: Record<LaneKind, number> = { user: 0, wait: 1, agent: 2, skill: 3, tool: 4, host: 5 };
const ms = (value: string | null) => {
  const parsed = value === null ? NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
// An end before its start is a broken record: treat the end as not recorded.
const validEnd = (start: number | null, end: number | null) =>
  start !== null && end !== null && end >= start ? end : null;

export function historyLaneItems(events: readonly HistoryEvent[], provider: string) {
  const items: LaneItem[] = [];
  const scopes: { id: string; label: string }[] = [];
  const responses: LaneItem[] = [];
  let scope = 'start';
  for (const event of events) {
    const start = ms(event.nativeAt);
    if (event.kind === 'message') {
      scope = event.id;
      scopes.push({ id: scope, label: event.detail.split('\n')[0] ?? '' });
      items.push({
        id: event.id,
        scope,
        lane: 'user',
        kind: 'user',
        label: event.label,
        detail: event.detail,
        status: 'completed',
        start,
        end: null,
        derived: false,
      });
      // Placed right after its request so it keeps record order; end and status are filled below.
      const response: LaneItem = {
        id: `response:${scope}`,
        scope,
        lane: `agent:${provider}`,
        kind: 'agent',
        label: 'Response',
        detail: '',
        status: 'unknown',
        start,
        end: null,
        derived: true,
      };
      responses.push(response);
      items.push(response);
      continue;
    }
    items.push({
      id: event.id,
      scope,
      lane: `${event.kind}:${provider}`,
      kind: event.kind,
      label: event.label,
      detail: event.detail,
      status: event.phase,
      start,
      end: validEnd(start, ms(event.endedAt)),
      derived: false,
    });
  }
  for (const response of responses) {
    const work = items.filter(
      (item) => item.scope === response.scope && item.kind !== 'user' && !item.derived,
    );
    const times = work
      .flatMap((item) => [item.start, item.end])
      .filter((value): value is number => value !== null);
    response.end = validEnd(response.start, times.length ? Math.max(...times) : null);
    // Derived, so it cannot claim completion; a failed call inside it is still worth surfacing.
    if (work.some((item) => item.status === 'failed')) response.status = 'failed';
  }
  return { scopes: scopes.reverse(), items };
}

const runStatus = (status: RunStatus): LaneStatus => (status === 'stopping' ? 'running' : status);

export function liveLaneItems(runs: readonly Run[], messages: readonly ChatEntry[]) {
  const items: LaneItem[] = [];
  for (const run of runs) {
    const request = messages.find((message) => message.runId === run.id);
    if (request)
      items.push({
        id: `request:${run.id}`,
        scope: run.id,
        lane: 'user',
        kind: 'user',
        label: 'User request',
        detail: request.text,
        status: 'completed',
        start: ms(run.startedAt),
        end: null,
        derived: false,
      });
    const spans = observedSpans(run);
    if (!spans.some((span) => span.kind === 'run'))
      items.push({
        id: `run:${run.id}`,
        scope: run.id,
        lane: `agent:${run.provider}:${run.role}`,
        kind: 'agent',
        label: 'Run',
        detail: '',
        status: runStatus(run.status),
        start: ms(run.startedAt),
        end: validEnd(ms(run.startedAt), ms(run.endedAt)),
        derived: false,
      });
    for (const span of spans) {
      const kind: LaneKind =
        span.kind === 'run' || span.kind === 'message' || span.kind === 'usage'
          ? 'agent'
          : span.kind === 'approval' || span.kind === 'question'
            ? 'wait'
            : span.kind === 'skill' || span.kind === 'tool'
              ? span.kind
              : 'host';
      const lane =
        kind === 'agent'
          ? `agent:${run.provider}:${run.role}`
          : kind === 'skill' || kind === 'tool'
            ? `${kind}:${run.provider}`
            : kind;
      const finished = ['completed', 'failed', 'cancelled'].includes(span.status);
      const noResult = span.status === 'unknown' && span.first.phase === 'requested';
      const start = ms(span.first.receivedAt);
      items.push({
        id: `${run.id}/${span.id}`,
        scope: run.id,
        lane,
        kind,
        label: span.label,
        detail: span.first.nativeId ?? '',
        status: noResult ? 'requested' : span.status,
        start,
        end: finished ? validEnd(start, ms(span.last.receivedAt)) : null,
        derived: false,
      });
    }
  }
  return items;
}

export function layoutLanes(items: readonly LaneItem[], limit = 2000, minWidth = 0.006) {
  const shown = items.slice(0, limit);
  const timed = items.every((item) => item.start !== null);
  const starts = shown.map((item) => item.start ?? 0);
  const origin = timed && shown.length ? Math.min(...starts) : null;
  const last =
    timed && shown.length ? Math.max(...shown.map((item) => item.end ?? item.start ?? 0)) : 0;
  // At least one second, so a burst of near-simultaneous events doesn't fill the axis with noise.
  const span = origin === null ? shown.length : Math.max(1000, last - origin);
  const place = (item: LaneItem, index: number) => {
    if (origin === null || item.start === null) return { x0: index / span, x1: (index + 1) / span };
    const x0 = (item.start - origin) / span;
    return { x0, x1: item.end === null ? x0 : (item.end - origin) / span };
  };
  const lanes = new Map<
    string,
    { key: string; kind: LaneKind; rows: number; items: PlacedItem[] }
  >();
  const ends = new Map<string, number[]>();
  const placed = shown
    .map((item, index) => ({ item, index, ...place(item, index) }))
    .sort((a, b) => a.x0 - b.x0 || a.index - b.index);
  for (const { item, x0, x1 } of placed) {
    const lane = lanes.get(item.lane) ?? { key: item.lane, kind: item.kind, rows: 0, items: [] };
    lanes.set(item.lane, lane);
    const rowEnds = ends.get(item.lane) ?? [];
    ends.set(item.lane, rowEnds);
    let row = rowEnds.findIndex((end) => end <= x0);
    if (row < 0) row = rowEnds.length;
    rowEnds[row] = Math.max(x1, x0 + minWidth);
    lane.rows = rowEnds.length;
    lane.items.push({ item, x0, x1, row });
  }
  return {
    axis: timed ? 'time' : 'order',
    origin,
    span,
    truncated: items.length - shown.length,
    lanes: [...lanes.values()].sort(
      (a, b) => rank[a.kind] - rank[b.kind] || a.key.localeCompare(b.key),
    ),
  } satisfies LaneLayout;
}
