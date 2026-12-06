import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
const directory = await mkdtemp(resolve('dist/observation-test-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [name, file] of [
  ['service', 'src/application/desktop-service.ts'],
  ['contract', 'src/contracts/desktop.ts'],
  ['model', 'src/renderer/live-observation-model.ts'],
]) {
  await build({
    entryPoints: [file],
    bundle: true,
    platform: 'neutral',
    format: 'esm',
    outfile: join(directory, `${name}.mjs`),
  });
}
const { DesktopService } = await import(join(directory, 'service.mjs'));
const { isSession } = await import(join(directory, 'contract.mjs'));
const { observedSpans } = await import(join(directory, 'model.mjs'));
const until = async (predicate) => {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('transition timed out');
};
function fixture(runner, additions = {}) {
  let id = 0;
  let saved = [];
  let failSave = false;
  const journal = [];
  const dependencies = {
    newId: () => `id-${++id}`,
    permissionDefault: async () => ({ mode: 'acceptEdits', repoBypass: false }),
    runner,
    discoverProviders: async () => [
      { id: 'claude', available: true, executable: '/fixture/claude' },
      { id: 'codex', available: true, executable: '/fixture/codex' },
    ],
    models: { list: async () => [], close: async () => {} },
    skills: {
      list: async () => ({ skills: [], notices: [] }),
      resolve: () => ({ name: 'fixture' }),
      close: async () => {},
    },
    history: {
      list: async () => ({ sessions: [], nextCursor: null, notices: [] }),
      read: async () => {
        throw new Error('unused');
      },
      close: async () => {},
    },
    store: {
      load: () => [],
      save: (sessions) => {
        if (failSave) throw new Error('disk unavailable');
        saved = structuredClone(sessions);
      },
      record: (_, event) => journal.push(structuredClone(event)),
    },
    workspace: {
      create: async () => ({ path: '/fixture/project', title: 'fixture' }),
      collectArtifacts: async () => [],
      reviewSnapshot: async () => ({ path: '/fixture/snapshot', version: 'v1', attachments: [] }),
      removeSnapshot: async () => {},
      importAttachment: async () => {
        throw new Error('unused');
      },
      readArtifact: async () => {
        throw new Error('unused');
      },
    },
    ...additions,
  };
  const service = new DesktopService('/fixture/storage', () => {}, dependencies);
  return {
    service,
    dependencies,
    saved: () => saved,
    journal,
    fail: (value) => {
      failSave = value;
    },
  };
}
const observation = (nativeId, phase, extra = {}) => ({
  type: 'observation',
  nativeId,
  kind: 'tool',
  phase,
  label: 'Read',
  source: 'claude-sdk',
  ...extra,
});

test('structured request/result, approval wait and scoped usage persist without raw tool payloads', async () => {
  const harness = fixture(async (input) => {
    input.onEvent(observation('tool-1', 'requested'));
    input.onEvent(observation('tool-1', 'requested'));
    const answer = await input.interact({
      id: 'approval-1',
      kind: 'approval',
      title: 'Edit',
      detail: 'PRIVATE_APPROVAL_DETAIL',
    });
    assert.equal(answer.decision, 'deny');
    input.onEvent(observation('tool-1', 'failed'));
    input.onEvent({ type: 'usage', usage: { inputTokens: 0, outputTokens: 9 }, scope: 'session' });
    return { status: 'completed', text: 'Declined safely' };
  });
  await harness.service.initialize();
  const id = await harness.service.create('claude');
  harness.service.send({ sessionId: id, text: 'Inspect', attachmentIds: [] });
  const run = harness.service.sessions[0].runs[0];
  await until(() => run.status === 'waiting');
  assert.equal(
    harness.saved()[0].runs[0].observations.filter((event) => event.nativeId === 'tool-1').length,
    1,
  );
  assert.ok(
    harness
      .saved()[0]
      .runs[0].observations.some((event) => event.kind === 'approval' && event.phase === 'started'),
  );
  harness.service.respond(run.id, { requestId: 'approval-1', decision: 'deny' });
  await until(() => run.endedAt !== null);
  assert.equal(run.status, 'completed');
  assert.equal(run.usageScope, 'session');
  assert.equal(run.usage.inputTokens, 0);
  assert.equal(observedSpans(run).find((span) => span.id.endsWith('tool-1')).status, 'failed');
  assert.ok(
    run.observations.some(
      (event) =>
        event.kind === 'approval' && event.phase === 'completed' && event.label.includes('deny'),
    ),
  );
  assert.ok(run.observations.some((event) => event.kind === 'run' && event.phase === 'completed'));
  assert.ok(isSession(harness.saved()[0]));
  assert.equal(JSON.stringify(run.observations).includes('PRIVATE_APPROVAL_DETAIL'), false);
  assert.equal(JSON.stringify(harness.journal).includes('PRIVATE_APPROVAL_DETAIL'), false);
  await harness.service.close();
});

test('bounded observations expose truncation and do not invent completion for missing native results', async () => {
  const harness = fixture(async (input) => {
    for (let index = 0; index < 1003; index++)
      input.onEvent(observation(`call-${index}`, 'requested'));
    return { status: 'completed', text: 'done' };
  });
  await harness.service.initialize();
  const id = await harness.service.create('claude');
  harness.service.send({ sessionId: id, text: 'inspect', attachmentIds: [] });
  const run = harness.service.sessions[0].runs[0];
  await until(() => run.endedAt !== null);
  assert.equal(run.observations.length, 1000);
  assert.ok(run.observationsDropped > 0);
  assert.ok(isSession(harness.saved()[0]));
  const unfinished = observedSpans(run).find((span) => span.kind === 'tool');
  assert.equal(unfinished.status, 'unknown');
  assert.equal(unfinished.receivedDuration, null);
  await harness.service.close();
});

test('invalid typed telemetry fails the run before subsequent provider work', async () => {
  let continued = false;
  const harness = fixture(async (input) => {
    input.onEvent(observation('bad', 'completed', { nativeAt: 'not-a-date' }));
    continued = true;
    return { status: 'completed', text: 'bad' };
  });
  await harness.service.initialize();
  const id = await harness.service.create('claude');
  harness.service.send({ sessionId: id, text: 'inspect', attachmentIds: [] });
  const run = harness.service.sessions[0].runs[0];
  await until(() => run.endedAt !== null);
  assert.equal(continued, false);
  assert.equal(run.status, 'failed');
  assert.match(run.error, /Invalid structured/);
  assert.ok(isSession(harness.saved()[0]));
  await harness.service.close();
});

test('stop reaches the runner even when persistence is unavailable', async () => {
  let aborted = false;
  const harness = fixture(async (input) => {
    await new Promise((resolve) =>
      input.signal.addEventListener(
        'abort',
        () => {
          aborted = true;
          resolve();
        },
        { once: true },
      ),
    );
    return { status: 'cancelled', text: '' };
  });
  await harness.service.initialize();
  const id = await harness.service.create('claude');
  harness.service.send({ sessionId: id, text: 'inspect', attachmentIds: [] });
  const run = harness.service.sessions[0].runs[0];
  harness.fail(true);
  harness.service.cancel(run.id);
  assert.equal(aborted, true);
  assert.equal(run.status, 'stopping');
  harness.fail(false);
  await until(() => run.endedAt !== null);
  assert.equal(run.status, 'cancelled');
  await harness.service.close();
});

test('artifact refresh rejects stale completion and rolls back failed save', async () => {
  const harness = fixture(async () => ({ status: 'completed', text: '' }));
  await harness.service.initialize();
  const id = await harness.service.create('claude');
  const pending = [];
  harness.dependencies.workspace.collectArtifacts = () =>
    new Promise((resolve) => pending.push(resolve));
  const first = harness.service.refreshArtifacts(id);
  const second = harness.service.refreshArtifacts(id);
  const artifact = { path: 'new.html', name: 'new.html', kind: 'html', version: 'new', size: 1 };
  pending[1]([artifact]);
  await second;
  pending[0]([]);
  assert.deepEqual(await first, [artifact]);
  harness.fail(true);
  const third = harness.service.refreshArtifacts(id);
  pending[2]([]);
  await assert.rejects(third, /disk/);
  assert.deepEqual(harness.service.sessions[0].artifacts, [artifact]);
  harness.fail(false);
  await harness.service.close();
});

test('enabled memory reaches actual sends and reviews; telemetry records only inclusion ids', async () => {
  const prompts = [];
  const harness = fixture(
    async (input) => {
      prompts.push(`${input.instructions ?? ''}\n${input.prompt}`);
      return { status: 'completed', text: 'done' };
    },
    {
      memory: {
        context: () => ({
          text: 'PRIVATE_MEMORY_BODY',
          entryIds: ['memory-1'],
          version: '[["memory-1",2]]',
        }),
      },
    },
  );
  await harness.service.initialize();
  const id = await harness.service.create('claude');
  harness.service.send({ sessionId: id, text: 'inspect', attachmentIds: [] });
  await until(() => harness.service.sessions[0].runs[0].endedAt !== null);
  await harness.service.review(id);
  await until(() => harness.service.sessions[0].runs[1].endedAt !== null);
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.match(prompt, /PRIVATE_MEMORY_BODY/);
    assert.match(prompt, /never override host approvals/);
  }
  for (const run of harness.service.sessions[0].runs) {
    assert.equal(JSON.stringify(run.observations).includes('PRIVATE_MEMORY_BODY'), false);
    assert.deepEqual(run.observations.find((event) => event.kind === 'memory').memoryEntryIds, [
      'memory-1',
    ]);
  }
  await harness.service.close();
});

test('legacy labels never become synthetic spans; zero received interval differs from missing endpoints', () => {
  assert.deepEqual(
    observedSpans({ status: 'completed', events: [{ at: '2026-12-01', label: 'Read' }] }),
    [],
  );
  const event = {
    id: 'one',
    spanId: 'tool',
    parentSpanId: 'run',
    kind: 'tool',
    phase: 'requested',
    label: 'Read',
    source: 'claude-sdk',
    receivedAt: '2026-12-01T00:00:00.000Z',
    nativeAt: null,
    nativeId: 'tool',
  };
  const run = {
    status: 'completed',
    observations: [event, { ...event, id: 'two', phase: 'completed' }],
  };
  assert.equal(observedSpans(run)[0].receivedDuration, 0);
  assert.equal(
    observedSpans({ ...run, observations: [run.observations[1]] })[0].receivedDuration,
    null,
  );
  const invalid = structuredClone(event);
  invalid.phase = 'invented';
  assert.equal(isSession({}), false);
});
