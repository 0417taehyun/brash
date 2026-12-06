import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
const output = await mkdtemp(resolve('dist/service-test-'));
await build({
  entryPoints: ['src/host/desktop-service.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  outfile: join(output, 'service.mjs'),
});
const { DesktopService } = await import(join(output, 'service.mjs'));
await build({
  entryPoints: ['src/application/desktop-service.ts'],
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  outfile: join(output, 'application-service.mjs'),
});
const { DesktopService: ApplicationDesktopService } = await import(
  join(output, 'application-service.mjs')
);
after(async () => {
  await rm(output, { recursive: true, force: true });
});
async function until(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('State transition timed out');
}
function fakeService(root, runner) {
  const service = new DesktopService(root, () => {}, runner);
  service.providers = [
    { id: 'claude', available: true, executable: '/fake/claude' },
    { id: 'codex', available: true, executable: '/fake/codex' },
  ];
  return service;
}
async function project(root) {
  const path = join(root, 'project');
  await mkdir(path, { recursive: true });
  return path;
}
test('application use cases run through injected ports and roll back an unpersisted review', async () => {
  let nextId = 0;
  let failSave = false;
  let providerCalls = 0;
  let historyClosed = false;
  const removed = [];
  const events = [];
  const service = new ApplicationDesktopService('/virtual/storage', () => {}, {
    newId: () => `id-${++nextId}`,
    permissionDefault: async () => ({ mode: 'acceptEdits', repoBypass: false }),
    discoverProviders: async () => [
      { id: 'claude', available: true, executable: '/fake/claude' },
      { id: 'codex', available: true, executable: '/fake/codex' },
    ],
    models: { list: async () => [], close: async () => {} },
    skills: {
      list: async () => ({ skills: [], notices: [] }),
      resolve: () => {
        throw new Error('Unknown skill');
      },
      close: async () => {},
    },
    history: {
      close: async () => {
        historyClosed = true;
      },
      list: async () => ({ sessions: [], nextCursor: null, notices: [] }),
      read: async () => {
        throw new Error('No test history');
      },
    },
    store: {
      load: () => [],
      save() {
        if (failSave) throw new Error('persistence unavailable');
      },
      record: (_, event) => events.push(event),
    },
    workspace: {
      create: async (id) => ({ path: `/virtual/${id}`, title: 'Injected workspace' }),
      collectArtifacts: async () => [],
      importAttachment: async () => {
        throw new Error('unused');
      },
      readArtifact: async () => {
        throw new Error('unused');
      },
      reviewSnapshot: async (workspace, attachments) => {
        assert.equal(workspace, '/virtual/id-1');
        assert.deepEqual(attachments, []);
        return { path: '/virtual/review', version: 'frozen-version', attachments: [] };
      },
      removeSnapshot: async (path) => {
        removed.push(path);
      },
    },
    runner: async (input) => {
      providerCalls++;
      assert.equal(input.cwd, '/virtual/id-1');
      return { status: 'completed', text: 'actual output' };
    },
  });
  try {
    await service.initialize();
    const id = await service.create('claude', '/virtual/project');
    assert.equal(service.sessions[0].title, 'Injected workspace');
    service.send({ sessionId: id, text: 'build', attachmentIds: [] });
    await until(() => events.some((event) => event.type === 'run.ended'));
    failSave = true;
    await assert.rejects(service.review(id), /persistence unavailable/);
    assert.deepEqual(removed, ['/virtual/review']);
    assert.equal(providerCalls, 1);
    assert.equal(service.sessions[0].runs.length, 1);
    assert.equal(service.hasActiveRuns(), false);
    await assert.rejects(service.close(), /persistence unavailable/);
    assert.equal(historyClosed, true);
  } finally {
    failSave = false;
    await service.close();
  }
});
test('question response is scoped to pending request and completion persists only actual output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-service-'));
  let reply;
  const service = fakeService(root, async (input) => {
    input.onEvent({ type: 'text', text: 'Actual delta' });
    reply = await input.interact({
      id: 'request-1',
      kind: 'question',
      title: 'Choose',
      questions: [{ id: 'q', text: 'Pick', options: ['Alpha', 'Beta'], multiSelect: false }],
    });
    return { status: 'completed', text: 'Actual delta' };
  });
  try {
    const id = await service.create('claude', await project(root));
    service.send({ sessionId: id, text: 'hello', attachmentIds: [] });
    await until(() => service.snapshot().sessions[0].runs[0].status === 'waiting');
    const run = service.snapshot().sessions[0].runs[0];
    assert.throws(
      () => service.respond(run.id, { requestId: 'stale', answers: { q: ['Alpha'] } }),
      /만료/,
    );
    service.respond(run.id, { requestId: 'request-1', answers: { q: ['Alpha'] } });
    assert.throws(
      () => service.respond(run.id, { requestId: 'request-1', answers: { q: ['Alpha'] } }),
      /만료/,
    );
    await until(() => run.status === 'completed');
    assert.deepEqual(reply.answers, { q: ['Alpha'] });
    await service.close();
    const restored = fakeService(root, async () => {
      throw new Error('not invoked');
    });
    assert.equal(restored.snapshot().sessions[0].runs[0].text, 'Actual delta');
    assert.equal(restored.snapshot().sessions[0].runs[0].usage, null);
    assert.deepEqual(restored.snapshot().sessions[0].runs[0].responses, [
      { question: 'Pick', answers: ['Alpha'] },
    ]);
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('a turn the Provider starts by itself gets a run of its own after the run that started it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-service-'));
  let followUp;
  const service = fakeService(root, async (input) => {
    followUp = input.followUp;
    return { status: 'completed', text: 'Started' };
  });
  try {
    const id = await service.create('claude', await project(root));
    service.send({ sessionId: id, text: 'hello', attachmentIds: [] });
    await until(() => service.snapshot().sessions[0].runs[0].status === 'completed');
    let end;
    followUp((turn) => {
      turn.onEvent({ type: 'replaceText', text: 'Done' });
      return new Promise((resolve) => {
        end = resolve;
      });
    });
    const runs = () => service.snapshot().sessions[0].runs;
    assert.equal(runs().length, 2);
    assert.equal(runs()[1].status, 'running');
    assert.throws(
      () => service.send({ sessionId: id, text: 'again', attachmentIds: [] }),
      /실행 중/,
    );
    end({ status: 'completed', text: 'Done' });
    await until(() => runs()[1].status === 'completed');
    assert.equal(runs()[1].text, 'Done');
    assert.equal(service.snapshot().sessions[0].messages.length, 1);
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('approval requests that arrive together are shown one after another, never dropped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-service-'));
  const ask = (input, id) => input.interact({ id, kind: 'approval', title: 'Bash', detail: id });
  const service = fakeService(root, async (input) => {
    const answers = await Promise.all([ask(input, 'first'), ask(input, 'second')]);
    return { status: 'completed', text: answers.map((answer) => answer.decision).join() };
  });
  try {
    const id = await service.create('claude', await project(root));
    service.send({ sessionId: id, text: 'hello', attachmentIds: [] });
    const run = () => service.snapshot().sessions[0].runs[0];
    await until(() => run().interaction?.id === 'first');
    service.respond(run().id, { requestId: 'first', decision: 'allow' });
    assert.equal(run().status, 'waiting');
    assert.equal(run().interaction?.id, 'second');
    service.respond(run().id, { requestId: 'second', decision: 'deny' });
    await until(() => run().status === 'completed');
    assert.equal(run().text, 'allow,deny');
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('a request answered in another client closes here and says so in words', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-service-'));
  const withdrawn = new AbortController();
  const ask = (input, id, signal) =>
    input.interact({ id, kind: 'approval', title: 'Bash', detail: id }, signal);
  const service = fakeService(root, async (input) => {
    const elsewhere = ask(input, 'elsewhere', withdrawn.signal).then(
      () => 'answered here',
      (error) => error.message,
    );
    const next = await ask(input, 'next');
    return { status: 'completed', text: `${await elsewhere} ${next.decision}` };
  });
  try {
    const id = await service.create('codex', await project(root));
    service.send({ sessionId: id, text: 'hello', attachmentIds: [] });
    const run = () => service.snapshot().sessions[0].runs[0];
    await until(() => run().interaction?.id === 'elsewhere');
    withdrawn.abort();
    assert.equal(run().interaction?.id, 'next');
    assert.equal(run().answeredElsewhere, true);
    service.respond(run().id, { requestId: 'next', decision: 'allow' });
    await until(() => run().status === 'completed');
    assert.equal(run().text, '다른 곳에서 답했습니다. allow');
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('cancellation stays stopping until provider has finished cleanup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-cancel-'));
  let finish;
  const service = fakeService(
    root,
    async (input) =>
      new Promise((resolve) => {
        input.signal.addEventListener(
          'abort',
          () => {
            finish = () => resolve({ status: 'cancelled', text: '' });
          },
          { once: true },
        );
      }),
  );
  try {
    const id = await service.create('codex', await project(root));
    service.send({ sessionId: id, text: 'long task', attachmentIds: [] });
    const run = service.snapshot().sessions[0].runs[0];
    service.cancel(run.id);
    assert.equal(run.status, 'stopping');
    finish();
    await until(() => run.status === 'cancelled');
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('review snapshot uses the other provider and excludes original write path', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-review-'));
  const calls = [];
  const service = fakeService(root, async (input) => {
    calls.push(input);
    if (input.readOnly)
      assert.equal(await readFile(input.attachments[0].path, 'utf8'), 'review requirement');
    return { status: 'completed', text: 'result' };
  });
  try {
    const id = await service.create('claude', await project(root));
    const session = service.snapshot().sessions[0];
    await writeFile(join(session.workspacePath, 'index.html'), '<h1>demo</h1>');
    await writeFile(join(root, 'brief.txt'), 'review requirement');
    const [file] = await service.attach(id, [join(root, 'brief.txt')]);
    service.send({ sessionId: id, text: 'build', attachmentIds: [file.id] });
    await until(() => session.runs[0].status === 'completed');
    await service.review(id);
    await until(() => session.runs[1].status === 'completed');
    assert.equal(calls[1].provider, 'codex');
    assert.equal(calls[1].readOnly, true);
    assert.notEqual(calls[1].cwd, session.workspacePath);
    assert.ok(session.runs[1].targetVersion);
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('storage failures preserve pending responses and do not start ghost runs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-storage-failure-'));
  let calls = 0;
  const service = fakeService(root, async (input) => {
    calls++;
    await input.interact({ id: 'approve', kind: 'approval', title: 'Write', detail: 'fixture' });
    return { status: 'completed', text: 'done' };
  });
  try {
    const id = await service.create('claude', await project(root));
    await mkdir(join(root, 'sessions.tmp'));
    assert.throws(() => service.send({ sessionId: id, text: 'run', attachmentIds: [] }), /EISDIR/);
    assert.equal(calls, 0);
    assert.equal(service.hasActiveRuns(), false);
    await rm(join(root, 'sessions.tmp'), { recursive: true });
    service.send({ sessionId: id, text: 'run', attachmentIds: [] });
    const run = service.sessions[0].runs[0];
    await until(() => run.status === 'waiting');
    const log = join(root, `${id}.jsonl`);
    await rename(log, log + '.original');
    await mkdir(log);
    assert.throws(
      () => service.respond(run.id, { requestId: 'approve', decision: 'deny' }),
      /EISDIR/,
    );
    assert.equal(run.status, 'waiting');
    assert.equal(run.interaction.id, 'approve');
    await rm(log, { recursive: true });
    await rename(log + '.original', log);
    service.respond(run.id, { requestId: 'approve', decision: 'deny' });
    await until(() => run.status === 'completed');
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('provider cleanup failure is failed even after a cancellation request', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-cleanup-'));
  const service = fakeService(
    root,
    async (input) =>
      new Promise((_, reject) =>
        input.signal.addEventListener('abort', () => reject(new Error('cleanup unconfirmed')), {
          once: true,
        }),
      ),
  );
  try {
    const id = await service.create('claude', await project(root));
    service.send({ sessionId: id, text: 'run', attachmentIds: [] });
    const run = service.sessions[0].runs[0];
    service.cancel(run.id);
    await until(() => run.endedAt !== null);
    assert.equal(run.status, 'failed');
    assert.match(run.error, /cleanup unconfirmed/);
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
