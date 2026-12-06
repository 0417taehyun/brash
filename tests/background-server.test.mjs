import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';

await mkdir('dist', { recursive: true });
const output = await mkdtemp(resolve('dist/background-server-test-'));
await build({
  entryPoints: { server: 'src/host/server.ts', client: 'src/adapters/host-client.ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  outdir: output,
  outExtension: { '.js': '.mjs' },
});
const { startHost } = await import(join(output, 'server.mjs'));
const { connectHost, hostPaths } = await import(join(output, 'client.mjs'));
after(() => rm(output, { recursive: true, force: true }));

async function until(predicate) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (predicate()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error('State transition timed out');
}
async function serverWithFakeProviders(context, runner, options = {}) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'brash-host-'));
  const project = join(dataDirectory, 'project');
  await mkdir(project);
  const notes = [];
  const host = await startHost({
    dataDir: dataDirectory,
    runner,
    discoverProviders: async () => [
      { id: 'claude', available: true, executable: '/fake/claude' },
      { id: 'codex', available: true, executable: '/fake/codex' },
    ],
    notify: (text) => notes.push(text),
    ...options,
  });
  assert.ok(host);
  let ended = false;
  void host.closed.then(() => {
    ended = true;
  });
  context.after(async () => {
    await host.shutdown().catch(() => {});
    await rm(dataDirectory, { recursive: true, force: true });
  });
  return { dataDir: dataDirectory, project, notes, host, ended: () => ended };
}
async function appWithLatestState(dataDirectory, options = {}) {
  const view = { state: null };
  const link = await connectHost(dataDirectory, {
    ...options,
    onState: (state) => (view.state = state),
  });
  view.state = link.state;
  view.link = link;
  view.run = () => view.state?.sessions[0]?.runs[0];
  return view;
}

test('a run keeps going without apps, and the next app gets everything that changed', async (context) => {
  let release;
  let signal;
  const {
    dataDir: dataDirectory,
    project,
    notes,
  } = await serverWithFakeProviders(context, async (input) => {
    signal = input.signal;
    input.onEvent({ type: 'text', text: 'before ' });
    await new Promise((done) => (release = done));
    input.onEvent({ type: 'text', text: 'after' });
    const answer = await input.interact({
      id: 'request-1',
      kind: 'approval',
      title: 'Claude Code · Bash',
      detail: 'command: cat secret.txt',
    });
    return { status: 'completed', text: `done ${answer.decision}` };
  });
  const first = await appWithLatestState(dataDirectory);
  const id = await first.link.call('openProject', 'claude', project);
  await first.link.call('send', { sessionId: id, text: 'hello', attachmentIds: [] });
  await until(() => release);
  first.link.close();
  await first.link.closed;
  release();
  await until(() => notes.length === 1);
  assert.equal(signal.aborted, false);
  const notificationNamingTheRequestNeverItsCommand = 'Brash · 승인 대기 · hello · Bash';
  assert.equal(notes[0], notificationNamingTheRequestNeverItsCommand);

  const second = await appWithLatestState(dataDirectory);
  assert.equal(second.run().status, 'waiting');
  assert.equal(second.run().text, 'before after');
  assert.equal(second.run().interaction.id, 'request-1');
  await second.link.call('respond', second.run().id, { requestId: 'request-1', decision: 'allow' });
  await until(() => second.run()?.status === 'completed');
  assert.equal(notes.length, 1);
});

test('an app with the wrong token is turned away', async (context) => {
  const { dataDir: dataDirectory } = await serverWithFakeProviders(context, async () => ({
    status: 'completed',
    text: '',
  }));
  await assert.rejects(connectHost(dataDirectory, { token: 'f'.repeat(64) }), /받지 않았습니다/);
  assert.equal((await appWithLatestState(dataDirectory)).state.sessions.length, 0);
});

test('an app of another major version may only ask status and stop everything', async (context) => {
  const { dataDir: dataDirectory, host } = await serverWithFakeProviders(context, async () => ({
    status: 'completed',
    text: '',
  }));
  const other = await connectHost(dataDirectory, { protocol: '2.0' });
  assert.equal(other.protocol, '1.0');
  assert.equal(other.state, null);
  await assert.rejects(other.call('snapshot'), /status와 shutdownAll만/);
  await assert.rejects(other.call('noSuchMethod'), /지원하지 않는 호출/);
  assert.deepEqual(await other.call('status'), { protocol: '1.0', busy: { runs: 0, tasks: 0 } });
  await other.call('shutdownAll');
  await host.closed;
});

test('when two apps answer one request, only the first answer counts', async (context) => {
  const { dataDir: dataDirectory, project } = await serverWithFakeProviders(
    context,
    async (input) => {
      const answer = await input.interact({
        id: 'request-1',
        kind: 'approval',
        title: 'Claude Code · Bash',
        detail: 'ls',
      });
      return { status: 'completed', text: answer.decision };
    },
  );
  const firstApp = await appWithLatestState(dataDirectory);
  const secondApp = await appWithLatestState(dataDirectory);
  const id = await firstApp.link.call('openProject', 'claude', project);
  await firstApp.link.call('send', { sessionId: id, text: 'hello', attachmentIds: [] });
  await until(() => firstApp.run()?.status === 'waiting' && secondApp.run()?.status === 'waiting');
  const runId = firstApp.run().id;
  const results = await Promise.allSettled([
    firstApp.link.call('respond', runId, { requestId: 'request-1', decision: 'allow' }),
    secondApp.link.call('respond', runId, { requestId: 'request-1', decision: 'deny' }),
  ]);
  const won = results.findIndex((result) => result.status === 'fulfilled');
  assert.deepEqual(
    results.map((result) => result.status),
    won === 0 ? ['fulfilled', 'rejected'] : ['rejected', 'fulfilled'],
  );
  assert.match(results[1 - won].reason.message, /만료/);
  await until(() => secondApp.run()?.status === 'completed');
  assert.equal(secondApp.run().text, won === 0 ? 'allow' : 'deny');
});

test('stopping everything ends the server only after the run has stopped', async (context) => {
  let stopped = false;
  const {
    dataDir: dataDirectory,
    project,
    host,
  } = await serverWithFakeProviders(
    context,
    (input) =>
      new Promise((done) =>
        input.signal.addEventListener('abort', () =>
          setTimeout(() => {
            stopped = true;
            done({ status: 'cancelled', text: '' });
          }, 100),
        ),
      ),
  );
  const view = await appWithLatestState(dataDirectory);
  const id = await view.link.call('openProject', 'codex', project);
  await view.link.call('send', { sessionId: id, text: 'long task', attachmentIds: [] });
  await until(() => view.run()?.status === 'running');
  await view.link.call('shutdownAll');
  assert.equal(stopped, true);
  await host.closed;
  const saved = JSON.parse(await readFile(join(dataDirectory, 'local', 'sessions.json'), 'utf8'));
  assert.equal(saved[0].runs[0].status, 'cancelled');
  const paths = hostPaths(dataDirectory);
  assert.deepEqual(
    [paths.socket, paths.token, paths.lock].filter((file) => existsSync(file)),
    [],
  );
});

test('a dead server’s lock and socket are cleaned up, and a live one keeps a second server out', async (context) => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'brash-host-'));
  context.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const paths = hostPaths(dataDirectory);
  await mkdir(paths.folder, { recursive: true });
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  await writeFile(paths.lock, String(dead));
  await writeFile(paths.socket, 'left over');
  const options = { dataDir: dataDirectory, discoverProviders: async () => [], notify: () => {} };
  const first = await startHost(options);
  assert.ok(first);
  assert.equal((await connectHost(dataDirectory)).state.sessions.length, 0);
  assert.equal(await startHost(options), null, 'a live server holds the lock');
  await first.shutdown();

  const processIdInUseAgain = process.pid;
  const timeBeforeThisBoot = 0;
  await writeFile(paths.lock, String(processIdInUseAgain));
  await utimes(paths.lock, new Date(timeBeforeThisBoot), new Date(timeBeforeThisBoot));
  const second = await startHost(options);
  assert.ok(second);
  await second.shutdown();
});

test('a server of an older build keeps its run, then hands over once the run ends, apps or not', async (context) => {
  let release;
  const {
    dataDir: dataDirectory,
    project,
    host,
    ended,
  } = await serverWithFakeProviders(
    context,
    async () => {
      await new Promise((done) => (release = done));
      return { status: 'completed', text: 'done' };
    },
    { build: 'old', idleMs: 100 },
  );
  const view = await appWithLatestState(dataDirectory);
  assert.equal(view.link.build, 'old');
  const id = await view.link.call('openProject', 'claude', project);
  await view.link.call('send', { sessionId: id, text: 'work', attachmentIds: [] });
  await until(() => release);
  await view.link.call('retire');
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(ended(), false, 'a running run keeps it');
  release();
  await host.closed;
  const saved = JSON.parse(await readFile(join(dataDirectory, 'local', 'sessions.json'), 'utf8'));
  assert.equal(saved[0].runs[0].status, 'completed');
});

test('the server ends by itself once nothing has needed it for the idle time', async (context) => {
  const {
    dataDir: dataDirectory,
    ended,
    host,
  } = await serverWithFakeProviders(context, async () => ({ status: 'completed', text: '' }), {
    idleMs: 100,
  });
  const view = await appWithLatestState(dataDirectory);
  await new Promise((done) => setTimeout(done, 400));
  assert.equal(ended(), false, 'an attached app keeps it');
  view.link.close();
  await host.closed;
  assert.ok(existsSync(join(dataDirectory, 'local', 'sessions.json')));
});
