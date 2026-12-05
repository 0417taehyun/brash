import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = await mkdtemp(path.join(tmpdir(), 'brash-swimlane-'));
const output = path.join(dir, 'model.mjs');
await build({
  entryPoints: ['src/renderer/swimlane-model.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: output,
});
const {
  historyLaneItems,
  liveLaneItems,
  layoutLanes,
  clampRange,
  zoomInto,
  showRange,
  contextRange,
  tickStep,
} = await import(pathToFileURL(output).href);
test.after(() => rm(dir, { recursive: true, force: true }));

const at = (second) => new Date(Date.UTC(2026, 11, 1, 10, 0, second)).toISOString();
const event = (id, kind, label, phase, start, end = null, detail = '', startsTurn = false) => ({
  id,
  nativeId: id,
  parentId: null,
  messageId: id,
  kind,
  label,
  phase,
  nativeAt: start === null ? null : at(start),
  endedAt: end === null ? null : at(end),
  detail,
  ...(startsTurn ? { startsTurn: true } : {}),
});
const history = [
  event('u1', 'message', 'User message', 'unknown', 0, null, 'Fix login'),
  event('w', 'tool', 'Write', 'completed', 1, 3),
  event('r', 'tool', 'Read', 'requested', 2),
  event('s', 'skill', 'Skill', 'completed', 1, 1, 'dev-flow'),
  event('u2', 'message', 'User message', 'unknown', 10, null, 'Run tests'),
  event('b', 'tool', 'Bash', 'failed', 11, 12),
];

test('history events become actor lanes split into user-request scopes with a derived response span', () => {
  const { scopes, items } = historyLaneItems(history, 'claude');
  assert.deepEqual(
    scopes.map((scope) => scope.id),
    ['u2', 'u1'],
  );
  const lanes = (scope) =>
    items.filter((item) => item.scope === scope).map((item) => [item.id, item.lane, item.status]);
  assert.deepEqual(lanes('u1'), [
    ['u1', 'user', 'completed'],
    ['response:u1', 'agent:claude', 'unknown'],
    ['w', 'tool:claude', 'completed'],
    ['r', 'tool:claude', 'requested'],
    ['s', 'skill:claude', 'completed'],
  ]);
  const response = items.find((item) => item.id === 'response:u1');
  assert.equal(response.derived, true);
  assert.equal(response.start, Date.parse(at(0)));
  assert.equal(response.end, Date.parse(at(3)));
  const failed = items.find((item) => item.id === 'response:u2');
  assert.deepEqual([failed.end, failed.status], [Date.parse(at(12)), 'failed']);
});

test('a notice that starts a turn ends the response span; one that arrives mid-turn does not', () => {
  const { scopes, items } = historyLaneItems(
    [
      event('u1', 'message', 'User message', 'unknown', 0, null, 'Review it'),
      event('w', 'tool', 'Write', 'completed', 1, 2),
      event('m', 'tool', 'Agent "Lint" failed', 'failed', 2, 2, 'Background task failed'),
      event('w2', 'tool', 'Edit', 'completed', 2, 3),
      event('n', 'tool', 'Agent "Review" failed', 'failed', 20, 20, 'Background task failed', true),
      event('b', 'tool', 'Bash', 'completed', 21, 25),
      event(
        'n2',
        'tool',
        'Agent "Fix" done',
        'completed',
        30,
        30,
        'Background task completed',
        true,
      ),
    ],
    'claude',
  );
  const t = (second) => Date.parse(at(second));
  assert.deepEqual(
    [
      scopes.map((scope) => scope.id),
      items
        .filter((item) => item.derived || item.kind === 'user')
        .map((item) => [item.id, item.status, item.start, item.end]),
    ],
    [
      ['u1'],
      [
        ['u1', 'completed', t(0), null],
        ['response:u1', 'unknown', t(0), t(3)],
        ['after:n', 'unknown', t(20), t(25)],
      ],
    ],
  );
});

test('a scope with times uses a shared time axis; overlapping calls in one lane take separate rows', () => {
  const { items } = historyLaneItems(history, 'claude');
  const layout = layoutLanes(items.filter((item) => item.scope === 'u1'));
  assert.equal(layout.axis, 'time');
  assert.deepEqual(
    layout.lanes.map((lane) => [lane.key, lane.rows]),
    [
      ['user', 1],
      ['agent:claude', 1],
      ['skill:claude', 1],
      ['tool:claude', 2],
    ],
  );
  const placed = Object.fromEntries(
    layout.lanes.flatMap((lane) => lane.items).map((p) => [p.item.id, p]),
  );
  assert.equal(placed.w.x0, 1 / 3);
  assert.equal(placed.w.x1, 1);
  assert.equal(placed.r.x1, placed.r.x0, 'a request without a result has no invented length');
  assert.notEqual(placed.r.row, placed.w.row);
});

test('any item without a start time switches the scope to an order axis', () => {
  const { items } = historyLaneItems(
    [
      event('u', 'message', 'User message', 'unknown', 0),
      event('x', 'tool', 'Edit', 'completed', null),
    ],
    'codex',
  );
  const layout = layoutLanes(items);
  assert.equal(layout.axis, 'order');
  const slots = layout.lanes.flatMap((lane) => lane.items).map((p) => p.x1 - p.x0);
  assert.ok(slots.every((width) => Math.abs(width - slots[0]) < 1e-9));
});

test('an end earlier than its start is drawn as a point marked broken, and the item cap is reported', () => {
  const { items } = historyLaneItems([event('z', 'tool', 'Bash', 'completed', 5, 2)], 'claude');
  assert.equal(items[0].end, null);
  assert.equal(items[0].endBeforeStart, true);
  const many = Array.from({ length: 5 }, (_, i) => ({ ...items[0], id: `z${i}` }));
  const layout = layoutLanes(many, 3);
  assert.equal(layout.truncated, 2);
  const lateUntimed = many.map((item, i) => (i === 4 ? { ...item, start: null } : item));
  assert.equal(layoutLanes(lateUntimed, 3).axis, 'order', 'the axis is decided by the whole range');
  assert.equal(
    layout.lanes.reduce((total, lane) => total + lane.items.length, 0),
    3,
  );
});

test('Brash runs map spans to user, waiting, agent, tool and host lanes per Provider and role', () => {
  const observation = (spanId, kind, phase, second, label = kind) => ({
    id: `${spanId}:${phase}`,
    spanId,
    parentSpanId: null,
    kind,
    phase,
    label,
    source: 'host',
    receivedAt: at(second),
    nativeAt: null,
    nativeId: null,
  });
  const run = {
    id: 'run-1',
    provider: 'codex',
    role: 'review',
    status: 'completed',
    startedAt: at(0),
    endedAt: at(20),
    text: '',
    error: null,
    usage: null,
    events: [],
    interaction: null,
    targetVersion: null,
    observations: [
      observation('run', 'run', 'started', 0),
      observation('memory', 'memory', 'completed', 0),
      observation('tool', 'tool', 'requested', 2, 'Read'),
      observation('tool', 'tool', 'completed', 4, 'Read'),
      observation('approval', 'approval', 'requested', 5),
      observation('approval', 'approval', 'completed', 9),
      observation('run', 'run', 'completed', 20),
    ],
  };
  const items = liveLaneItems([run], [{ id: 'm', runId: 'run-1', text: 'Review it' }]);
  assert.deepEqual(
    items.map((item) => [item.lane, item.status, item.start, item.end]),
    [
      ['user', 'completed', Date.parse(at(0)), null],
      ['agent:codex:review', 'completed', Date.parse(at(0)), Date.parse(at(20))],
      ['host', 'completed', Date.parse(at(0)), Date.parse(at(0))],
      ['tool:codex', 'completed', Date.parse(at(2)), Date.parse(at(4))],
      ['wait', 'completed', Date.parse(at(5)), Date.parse(at(9))],
    ],
  );
  assert.deepEqual(
    layoutLanes(items).lanes.map((lane) => lane.key),
    ['user', 'wait', 'agent:codex:review', 'tool:codex', 'host'],
  );
});

const root = { a: 0, b: 2_078_000 };
const near = (actual, expected) =>
  assert.ok(
    Math.abs(actual.a - expected.a) < 1e-6 && Math.abs(actual.b - expected.b) < 1e-6,
    JSON.stringify(actual),
  );

test('dragging a range zooms in as a new step, again and again, and never past the shortest range', () => {
  let state = { steps: [], view: null };
  state = zoomInto(state, { a: 1_357_000, b: 1_324_000 }, root, 10);
  assert.deepEqual(
    state,
    { steps: [{ a: 1_324_000, b: 1_357_000 }], view: null },
    'a backwards drag still zooms',
  );
  state = zoomInto(state, { a: 1_340_000, b: 1_346_000 }, root, 10);
  assert.equal(state.steps.length, 2, 'zooming again nests inside the current step');
  near(zoomInto(state, { a: 1_342_000, b: 1_342_002 }, root, 10).steps[2], {
    a: 1_341_996,
    b: 1_342_006,
  });
  assert.equal(
    zoomInto(state, { a: 1_340_000, b: 1_346_000 }, root, 10),
    state,
    'covering the whole step is not a zoom',
  );
  const elsewhere = zoomInto(state, { a: 1_400_000, b: 1_420_000 }, root, 10);
  assert.deepEqual(
    elsewhere.steps,
    [{ a: 1_400_000, b: 1_420_000 }],
    'a range outside the trail starts from the step that contains it',
  );
});

test('panning moves the view; a fitted step follows it and outer steps move only as far as needed', () => {
  const fitted = {
    steps: [
      { a: 1_000_000, b: 1_100_000 },
      { a: 1_090_000, b: 1_100_000 },
    ],
    view: null,
  };
  const moved = showRange(fitted, { a: 1_095_000, b: 1_105_000 }, root, 10);
  assert.equal(moved.view, null, 'the view still fits its step');
  near(moved.steps[1], { a: 1_095_000, b: 1_105_000 });
  near(moved.steps[0], { a: 1_005_000, b: 1_105_000 });
  const inside = { steps: [{ a: 1_000_000, b: 1_100_000 }], view: { a: 1_010_000, b: 1_020_000 } };
  assert.deepEqual(
    showRange(inside, { a: 1_050_000, b: 1_060_000 }, root, 10).steps,
    inside.steps,
    'a view inside its step leaves the trail alone',
  );
  near(showRange(inside, { a: 1_095_000, b: 1_105_000 }, root, 10).steps[0], {
    a: 1_005_000,
    b: 1_105_000,
  });
  near(showRange({ steps: [], view: null }, { a: 2_070_000, b: 2_090_000 }, root, 10).view, {
    a: 2_058_000,
    b: 2_078_000,
  });
  assert.equal(
    showRange({ steps: [], view: { a: 0, b: 10 } }, root, root, 10).view,
    null,
    'showing everything is the fitted view',
  );
});

test('the overview spans eight views around the view, and ticks use round steps at least 90px apart', () => {
  near(contextRange({ a: 1_340_000, b: 1_346_000 }, root), { a: 1_319_000, b: 1_367_000 });
  near(contextRange({ a: 0, b: 6_000 }, root), { a: 0, b: 48_000 });
  assert.deepEqual(contextRange({ a: 0, b: 300_000 }, root), root);
  near(clampRange({ a: -5, b: 5 }, { a: 0, b: 100 }, 20), { a: 0, b: 20 });
  assert.equal(tickStep(6_000, 960, 'time'), 1_000);
  assert.equal(tickStep(2_078_000, 960, 'time'), 300_000);
  assert.equal(tickStep(40, 960, 'order'), 5);
  assert.equal(tickStep(100 * 3_600_000, 960, 'time'), 36_000_000);
});
