import { compactedLabel, isTaskNotice } from '../contracts/history-evidence.js';
import type {
  HistoryEvent,
  HistoryUsage,
  ModelCall,
  SubAgent,
  TokenUsage,
} from '../contracts/history-evidence.js';
import { duration, historyLaneItems } from './swimlane-model.js';
import type { LaneItem } from './swimlane-model.js';

/** New tokens are input, cache write and output; total adds cache reads. */
export type TokenSum = { total: number; fresh: number };
/** `some`: the sum is a lower bound; `all`: nothing is known and the sum means nothing. */
export type Tokens = TokenSum & { unknown: 'none' | 'some' | 'all' };
export type AgentRow = {
  /** Empty when its launch recorded no agentId: unknown tokens and time. */
  agentId: string;
  toolId: string;
  name: string;
  /** First to last record of its own file, in ms. */
  duration: number | null;
  /** How long it ran after the response span ended. */
  after: number | null;
  tokens: TokenSum | null;
  calls: number | null;
  partial: boolean;
};
/** Observed time of one tool or skill name: the union of its runs, and how many runs had no end. */
export type NameTime = { name: string; kind: 'tool' | 'skill'; time: number; open: number };
export type RequestRow = {
  id: string;
  /** Record order, for ties. */
  order: number;
  label: string;
  isSummary: boolean;
  isInterrupted: boolean;
  at: number | null;
  /** The response span's length (derived), in ms. */
  response: number | null;
  /** Main conversation model calls; null when the record has no usage (Codex). */
  calls: number | null;
  tools: number;
  failures: number;
  main: TokenSum | null;
  /** The main sum is a lower bound: a call's usage could not be read, or the usage limit was hit. */
  mainPartial: boolean;
  tokens: Tokens;
  agents: AgentRow[];
  after: number | null;
  /** The response span minus the union of tool and skill runs inside it (derived). */
  outside: number | null;
  names: NameTime[];
};
export type TotalRow = RequestRow & { unknownRows: number };
export type SortKey = 'fresh' | 'total' | 'response' | 'tools';

const ms = (value: string | null) => {
  const parsed = value === null ? NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const sum = (usage: TokenUsage): TokenSum => {
  const fresh = usage.input + usage.cacheWrite + usage.output;
  return { fresh, total: fresh + usage.cacheRead };
};
const add = (a: TokenSum, b: TokenSum): TokenSum => ({
  total: a.total + b.total,
  fresh: a.fresh + b.fresh,
});
const agentRow = (agent: SubAgent, end: number | null): AgentRow => {
  const first = ms(agent.firstAt);
  const last = ms(agent.lastAt);
  return {
    agentId: agent.agentId,
    toolId: agent.toolId,
    name: agent.name,
    duration: first !== null && last !== null ? last - first : null,
    after: last !== null && end !== null ? Math.max(0, last - end) : null,
    tokens: agent.usage ? sum(agent.usage) : null,
    calls: agent.calls,
    partial: agent.partial,
  };
};
const callSum = (calls: readonly ModelCall[]) =>
  calls.reduce((all, call) => (call.usage ? add(all, sum(call.usage)) : all), {
    total: 0,
    fresh: 0,
  });
/** Length of the union of intervals: overlapping parallel runs count once. */
function union(intervals: readonly [number, number][]) {
  let length = 0;
  let end = -Infinity;
  for (const [a, b] of intervals.toSorted((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    length += b - Math.max(a, end);
    end = b;
  }
  return length;
}
const work = (item: LaneItem) =>
  (item.kind === 'tool' || item.kind === 'skill') && !item.derived && !isTaskNotice(item);
function names(items: readonly LaneItem[]): NameTime[] {
  const groups = new Map<
    string,
    { kind: 'tool' | 'skill'; runs: [number, number][]; open: number }
  >();
  for (const item of items.filter(work)) {
    const kind = item.kind === 'skill' ? 'skill' : 'tool';
    const name = kind === 'skill' ? `/${item.detail || item.label}` : item.label;
    const group = groups.get(name) ?? { kind, runs: [], open: 0 };
    groups.set(name, group);
    if (item.start !== null && item.end !== null) group.runs.push([item.start, item.end]);
    else group.open++;
  }
  return [...groups]
    .map(([name, group]) => ({ name, kind: group.kind, time: union(group.runs), open: group.open }))
    .toSorted((a, b) => b.time - a.time);
}

/**
 * One row per request (or compacted summary) of a history's evidence, and the whole conversation: tokens,
 * response time, counts and where the time went. Unknown values stay unknown and are never added as zero.
 */
export function requestRows(
  events: readonly HistoryEvent[],
  usage: HistoryUsage | undefined,
  provider: string,
): { rows: RequestRow[]; total: TotalRow; items: LaneItem[] } {
  const lastRecords = new Map<string, number>();
  for (const call of usage?.calls ?? []) {
    const at = ms(call.at);
    if (call.spanId && at !== null)
      lastRecords.set(call.spanId, Math.max(at, lastRecords.get(call.spanId) ?? at));
  }
  const { items } = historyLaneItems(events, provider, lastRecords);
  const scopeOf = new Map(items.map((item) => [item.id, item.scope]));
  const toolScope = new Map(
    events.flatMap((event) =>
      event.nativeId ? [[event.nativeId, scopeOf.get(event.id) ?? 'start'] as const] : [],
    ),
  );
  const partial = usage?.limited === true;
  // Grouped once, so a long conversation is not scanned once per request.
  const group = <T>(values: readonly T[], key: (value: T) => string | undefined) => {
    const groups = new Map<string, T[]>();
    for (const value of values) {
      const name = key(value);
      if (name === undefined) continue;
      const list = groups.get(name) ?? [];
      list.push(value);
      groups.set(name, list);
    }
    return groups;
  };
  const itemsOf = group(items, (item) => item.scope);
  const callsOf = group(usage?.calls ?? [], (call) => scopeOf.get(call.spanId ?? ''));
  const agentsOf = group(usage?.agents ?? [], (agent) => toolScope.get(agent.toolId));
  const spans = new Map(items.map((item) => [item.id, item]));
  const row = (event: HistoryEvent, order: number): RequestRow => {
    const id = event.id;
    const scoped = itemsOf.get(id) ?? [];
    const span = spans.get(`response:${id}`);
    const start = span?.start ?? null;
    const end = span?.end ?? null;
    const response = start !== null && end !== null ? end - start : null;
    const inside = scoped
      .filter(work)
      .flatMap((item): [number, number][] =>
        item.start !== null && item.end !== null && start !== null && end !== null
          ? [[Math.max(item.start, start), Math.min(item.end, end)]]
          : [],
      )
      .filter(([a, b]) => b >= a);
    const calls = usage ? (callsOf.get(id) ?? []) : undefined;
    const agents = (agentsOf.get(id) ?? []).map((agent) => agentRow(agent, end));
    const main = calls ? callSum(calls) : null;
    const mainPartial = partial || (calls ?? []).some((call) => !call.usage);
    const known = agents.reduce(
      (all, agent) => (agent.tokens ? add(all, agent.tokens) : all),
      main ?? { total: 0, fresh: 0 },
    );
    const afters = agents.flatMap((agent) => (agent.after === null ? [] : [agent.after]));
    return {
      id,
      order,
      label: event.detail.split('\n')[0] ?? '',
      isSummary: event.label === compactedLabel,
      isInterrupted: event.interrupted === true,
      at: ms(event.nativeAt),
      response,
      calls: calls ? calls.length : null,
      tools: scoped.filter((item) => item.kind === 'tool' && work(item)).length,
      failures: scoped.filter((item) => work(item) && item.status === 'failed').length,
      main,
      mainPartial,
      tokens: {
        ...known,
        unknown: !main
          ? 'all'
          : mainPartial || agents.some((agent) => !agent.tokens || agent.partial)
            ? 'some'
            : 'none',
      },
      agents,
      after: afters.length ? Math.max(...afters) : null,
      outside: response === null ? null : response - union(inside),
      names: names(scoped),
    };
  };
  const requests = events.filter((event) => event.kind === 'message');
  const rows = requests.map(row);
  // The whole conversation also holds what came before the first request.
  // Calls whose span was before the first request, or dropped by the event limit.
  const leading = usage?.calls.filter(
    (call) => (scopeOf.get(call.spanId ?? '') ?? 'start') === 'start',
  );
  const orphans = (usage?.agents ?? []).filter(
    (agent) => (toolScope.get(agent.toolId) ?? 'start') === 'start',
  );
  const extra = [
    callSum(leading ?? []),
    ...orphans.flatMap((agent) => (agent.usage ? [sum(agent.usage)] : [])),
  ];
  const known = <T>(values: (T | null)[]) => values.filter((value): value is T => value !== null);
  const responses = known(rows.map((item) => item.response));
  const outsides = known(rows.map((item) => item.outside));
  const unknownRows = rows.filter((item) => item.tokens.unknown !== 'none').length;
  const tokens = [
    ...rows.filter((item) => item.tokens.unknown !== 'all').map((item) => item.tokens),
    ...extra,
  ].reduce(add, { total: 0, fresh: 0 });
  const mains = known(rows.map((item) => item.main));
  // Sub-agents no request holds (their launch is before the first request or past the event limit) too.
  const allAgents = [
    ...rows.flatMap((item) => item.agents),
    ...orphans.map((agent) => agentRow(agent, null)),
  ];
  const mainPartial =
    partial || rows.some((item) => item.mainPartial) || (leading ?? []).some((c) => !c.usage);
  const total: TotalRow = {
    id: 'all',
    order: rows.length,
    label: '',
    isSummary: false,
    isInterrupted: false,
    at: null,
    response: responses.length ? responses.reduce((a, b) => a + b, 0) : null,
    calls: usage ? usage.calls.length : null,
    tools: rows.reduce((all, item) => all + item.tools, 0),
    failures: rows.reduce((all, item) => all + item.failures, 0),
    main: usage ? [...mains, callSum(leading ?? [])].reduce(add, { total: 0, fresh: 0 }) : null,
    mainPartial,
    tokens: {
      ...tokens,
      unknown: !usage
        ? 'all'
        : unknownRows || mainPartial || allAgents.some((agent) => !agent.tokens || agent.partial)
          ? 'some'
          : 'none',
    },
    agents: allAgents.toSorted((a, b) => (b.tokens?.total ?? -1) - (a.tokens?.total ?? -1)),
    after: null,
    outside: outsides.length ? outsides.reduce((a, b) => a + b, 0) : null,
    names: names(items),
    unknownRows,
  };
  return { rows, total, items };
}

const value = (row: RequestRow, key: SortKey) =>
  key === 'tools'
    ? row.tools
    : key === 'response'
      ? row.response
      : row.tokens.unknown === 'all'
        ? null
        : row.tokens[key];

/** Largest first; the more recent first on a tie; rows whose value is unknown last. */
export function sortRows(rows: readonly RequestRow[], key: SortKey): RequestRow[] {
  return rows.toSorted((a, b) => {
    const x = value(a, key);
    const y = value(b, key);
    if (x === null || y === null) return x === y ? b.order - a.order : x === null ? 1 : -1;
    return y - x || b.order - a.order;
  });
}

/** A token count as people read it: 7.9만 and 3,441만 in Korean, 79.5K and 34.4M in English. */
export function tokenCount(value: number, locale: 'ko' | 'en') {
  if (locale === 'en')
    return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(
      value,
    );
  if (value < 10000) return value.toLocaleString('ko-KR');
  const man = value / 10000;
  return `${(man < 100 ? Math.round(man * 10) / 10 : Math.round(man)).toLocaleString('ko-KR')}만`;
}
/** A length of time: S초, M분 S초, H시간 M분. */
export function elapsed(ms: number, locale: 'ko' | 'en') {
  if (locale === 'en') return duration(ms);
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}초`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
  return `${Math.floor(seconds / 3600)}시간 ${Math.floor((seconds % 3600) / 60)}분`;
}

/** The row a chat message or a Brash run belongs to, found only by ids the record and the run hold. */
export function requestLinks(
  events: readonly HistoryEvent[],
  usage: HistoryUsage | undefined,
  rows: readonly RequestRow[],
  provider: string,
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  // A native message by its record id; Codex timeline ids are `<turn>:<item>`.
  const byMessage = new Map(
    events.flatMap((event) => {
      const row = byId.get(event.id);
      if (!row) return [];
      return [
        [
          provider === 'codex' ? `${event.parentId ?? ''}:${event.id}` : event.messageId,
          row,
        ] as const,
      ];
    }),
  );
  // A Codex turn's request, for Brash runs that name their turn.
  const byTurn = new Map(
    events.flatMap((event) => {
      const row = byId.get(event.id);
      return row && event.parentId ? [[event.parentId, row] as const] : [];
    }),
  );
  const callSpan = new Map(
    (usage?.calls ?? []).map((call) => [call.messageId, call.spanId ?? ''] as const),
  );
  return {
    message: (messageId: string) => byMessage.get(messageId) ?? null,
    // Only by the ids the run observed: an assistant message id (Claude) or a turn id (Codex).
    run: (nativeIds: readonly string[]) => {
      for (const nativeId of nativeIds) {
        const [kind, ...rest] = nativeId.split(':');
        const value = rest.join(':');
        const row =
          kind === 'message'
            ? byId.get(callSpan.get(value) ?? '')
            : kind === 'turn'
              ? byTurn.get(value)
              : undefined;
        if (row) return row;
      }
      return null;
    },
  };
}

/**
 * At the last message of an answer, the id of the user message it answers; null elsewhere. A null entry
 * (a Brash run between native messages) ends an answer and is never crossed.
 */
export function answeredRequest(
  messages: readonly ({ id: string; role: string } | null)[],
  index: number,
): string | null {
  const next = messages[index + 1];
  if (next && next.role !== 'user') return null;
  for (let back = index; back >= 0; back--) {
    const message = messages[back];
    if (!message) return null;
    if (message.role === 'user') return message.id;
  }
  return null;
}
