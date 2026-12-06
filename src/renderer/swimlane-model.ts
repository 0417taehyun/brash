import type { ChatEntry, Run, RunStatus } from '../contracts/desktop.js';
import { isTaskNotice } from '../contracts/history-evidence.js';
import type { HistoryEvent } from '../contracts/history-evidence.js';
import { observedSpans } from './live-observation-model.js';

export type LaneStatus =
  'completed' | 'failed' | 'cancelled' | 'running' | 'waiting' | 'requested' | 'unknown';
export type LaneKind = 'user' | 'wait' | 'agent' | 'skill' | 'tool' | 'host' | 'unknown';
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
  /** The source recorded an end before the start; drawn without a length and labelled as a broken record. */
  endBeforeStart?: true;
};
export type PlacedItem = { item: LaneItem; x0: number; x1: number; row: number };
export type LaneLayout = {
  axis: 'time' | 'order';
  origin: number | null;
  span: number;
  truncated: number;
  lanes: { key: string; kind: LaneKind; rows: number; items: PlacedItem[] }[];
};

const rank: Record<LaneKind, number> = {
  user: 0,
  wait: 1,
  agent: 2,
  skill: 3,
  tool: 4,
  host: 5,
  unknown: 6,
};
const ms = (value: string | null) => {
  const parsed = value === null ? NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
// An end before its start is a broken record: draw no length, but keep saying why.
const validEnd = (start: number | null, end: number | null) =>
  start !== null && end !== null && end >= start ? end : null;
const ending = (start: number | null, end: number | null) =>
  start !== null && end !== null && end < start
    ? { end: null, endBeforeStart: true as const }
    : { end: validEnd(start, end) };

/** Label of the derived span for the agent's work after a background task's notice. */
export const afterNoticeLabel = 'After task notice';

/**
 * `lastRecords` holds, per event that opened a span (a request or a turn-starting notice), the time of
 * the last record other than an event in it, such as a model call: the span reaches it too.
 */
export function historyLaneItems(
  events: readonly HistoryEvent[],
  provider: string,
  lastRecords: ReadonlyMap<string, number> = new Map(),
) {
  const items: LaneItem[] = [];
  const scopes: { id: string; label: string }[] = [];
  // Derived spans, each with the work recorded inside it; a request or a task notice starts the next one.
  const spans: { span: LaneItem; work: LaneItem[]; opener: string }[] = [];
  let scope = 'start';
  const derived = (id: string, label: string, start: number | null): LaneItem => ({
    id,
    scope,
    lane: `agent:${provider}`,
    kind: 'agent',
    label,
    detail: '',
    status: 'unknown',
    start,
    end: null,
    derived: true,
  });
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
      const response = derived(`response:${scope}`, 'Response', start);
      spans.push({ span: response, work: [], opener: event.id });
      items.push(response);
      continue;
    }
    const item: LaneItem = {
      id: event.id,
      scope,
      lane: `${event.kind}:${provider}`,
      kind: event.kind,
      label: event.label,
      detail: event.detail,
      status: event.phase,
      start,
      ...ending(start, ms(event.endedAt)),
      derived: false,
    };
    items.push(item);
    // A notice that began a new turn is not a request: it stays in the request's range, but the work
    // after it is its own span, so the idle wait before it does not stretch the response.
    if (event.startsTurn === true) {
      const after = derived(`after:${event.id}`, afterNoticeLabel, start);
      spans.push({ span: after, work: [], opener: event.id });
      items.push(after);
    } else if (event.kind !== 'unknown') spans.at(-1)?.work.push(item);
  }
  for (const { span, work, opener } of spans) {
    const times = [
      ...work.flatMap((item) => [item.start, item.end]),
      lastRecords.get(opener) ?? null,
    ].filter((value): value is number => value !== null);
    span.end = validEnd(span.start, times.length ? Math.max(...times) : null);
    // Derived, so it cannot claim completion; a failed call inside it is still worth surfacing.
    // A task notice reports a task some earlier turn may have started, so its failure stays on the notice.
    if (work.some((item) => item.status === 'failed' && !isTaskNotice(item)))
      span.status = 'failed';
  }
  // A notice with no work after it needs no span of its own.
  const idle = new Set(
    spans.flatMap(({ span, work, opener }) =>
      span.label === afterNoticeLabel && !work.length && !lastRecords.has(opener) ? [span] : [],
    ),
  );
  return { scopes: scopes.reverse(), items: items.filter((item) => !idle.has(item)) };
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
        ...ending(ms(run.startedAt), ms(run.endedAt)),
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
        ...(finished ? ending(start, ms(span.last.receivedAt)) : { end: null }),
        derived: false,
      });
    }
  }
  return items;
}

/** The axis a range is drawn on, decided by the whole range; span is in axis units (ms or records). */
export function axisFrame(items: readonly LaneItem[], limit = 2000) {
  const shown = items.slice(0, limit);
  const timed = items.every((item) => item.start !== null);
  const starts = shown.map((item) => item.start ?? 0);
  const origin = timed && shown.length ? Math.min(...starts) : null;
  const last =
    timed && shown.length ? Math.max(...shown.map((item) => item.end ?? item.start ?? 0)) : 0;
  // At least one second, so a burst of near-simultaneous events doesn't fill the axis with noise.
  const span = origin === null ? shown.length : Math.max(1000, last - origin);
  return { axis: timed ? ('time' as const) : ('order' as const), origin, span, shown };
}

export function layoutLanes(items: readonly LaneItem[], limit = 2000, minWidth = 0.006) {
  const { axis, origin, span, shown } = axisFrame(items, limit);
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
    axis,
    origin,
    span,
    truncated: items.length - shown.length,
    lanes: [...lanes.values()].sort(
      (a, b) => rank[a.kind] - rank[b.kind] || a.key.localeCompare(b.key),
    ),
  } satisfies LaneLayout;
}

/** A range on the axis, in axis units: milliseconds from the origin, or record positions. */
export type AxisRange = { a: number; b: number };
/** Zoom steps the user took (the breadcrumb trail below the whole range) and the visible range; a null view fits the last step. */
export type ZoomState = { steps: AxisRange[]; view: AxisRange | null };

const same = (x: AxisRange, y: AxisRange) =>
  Math.abs(x.a - y.a) <= 1e-9 * (1 + Math.abs(x.a)) &&
  Math.abs(x.b - y.b) <= 1e-9 * (1 + Math.abs(x.b));

/** Keep a range inside a limit, at least min long, moving it rather than cutting it. */
export function clampRange(range: AxisRange, limit: AxisRange, min: number): AxisRange {
  const length = Math.min(Math.max(min, range.b - range.a), limit.b - limit.a);
  const a = Math.max(limit.a, Math.min(range.a, limit.b - length));
  return { a, b: a + length };
}

/** Zoom into a drawn range as a new step, after dropping steps that do not contain it. */
export function zoomInto(
  state: ZoomState,
  range: AxisRange,
  root: AxisRange,
  min: number,
): ZoomState {
  const drawn = { a: Math.min(range.a, range.b), b: Math.max(range.a, range.b) };
  const steps = [...state.steps];
  for (let last = steps.at(-1); last && (drawn.a < last.a || drawn.b > last.b); last = steps.at(-1))
    steps.pop();
  const bounds = steps.at(-1) ?? root;
  const middle = (drawn.a + drawn.b) / 2;
  const next = clampRange(
    drawn.b - drawn.a < min ? { a: middle - min / 2, b: middle + min / 2 } : drawn,
    bounds,
    min,
  );
  // A range that covers the whole step is not a zoom; a too-short drag still zooms to the shortest range.
  if (next.b - next.a >= (bounds.b - bounds.a) * 0.999) return state;
  return { steps: [...steps, next], view: null };
}

/**
 * Show a range (after a pan, a resize or a zoom inside the step). When the view fitted its step, the step follows it;
 * otherwise the step moves only as far as needed to keep containing the view, and outer steps follow the same way.
 */
export function showRange(
  state: ZoomState,
  range: AxisRange,
  root: AxisRange,
  min: number,
): ZoomState {
  const view = clampRange(range, root, min);
  if (!state.steps.length) return { steps: [], view: same(view, root) ? null : view };
  const follow = (inner: AxisRange, outer: AxisRange, fits: boolean) => {
    const length = outer.b - outer.a;
    if (fits || inner.b - inner.a > length) return { ...inner };
    if (inner.a < outer.a) return { a: inner.a, b: inner.a + length };
    if (inner.b > outer.b) return { a: inner.b - length, b: inner.b };
    return outer;
  };
  // Walk from the innermost step outwards: each step keeps containing the one inside it.
  const steps: AxisRange[] = [];
  let inner = view;
  [...state.steps].reverse().forEach((outer, index) => {
    inner = follow(inner, outer, index === 0 && state.view === null);
    steps.unshift(inner);
  });
  return { steps, view: same(view, steps.at(-1) ?? root) ? null : view };
}

/** The overview shows eight times the visible range around it, so its window stays large enough to grab. */
export function contextRange(view: AxisRange, root: AxisRange, factor = 8): AxisRange {
  const length = (view.b - view.a) * factor;
  if (length >= root.b - root.a) return root;
  const middle = (view.a + view.b) / 2;
  return clampRange({ a: middle - length / 2, b: middle + length / 2 }, root, 0);
}

const timeSteps = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000,
  600000, 900000, 1800000, 3600000,
];
const orderSteps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
/** The smallest round tick step that keeps ticks at least gap pixels apart. */
export function tickStep(length: number, width: number, axis: 'time' | 'order', gap = 90) {
  const units = (gap * length) / Math.max(1, width);
  const steps = axis === 'time' ? timeSteps : orderSteps;
  const largest = steps[steps.length - 1] ?? 1;
  return steps.find((step) => step >= units) ?? Math.ceil(units / largest) * largest;
}

/** A length of time, as short as it can be read. */
export function duration(ms: number) {
  if (ms > 0 && ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms > 0 && ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** An offset from the range start, as precise as the tick step needs. */
export function clock(ms: number, step: number) {
  const digits = step < 10 ? 3 : step < 100 ? 2 : step < 1000 ? 1 : 0;
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = ((ms % 60000) / 1000).toFixed(digits);
  if (hours)
    return `${hours}h ${String(minutes).padStart(2, '0')}m${step < 60000 ? ` ${seconds}s` : ''}`;
  if (minutes) return step >= 60000 ? `${minutes}m` : `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}
