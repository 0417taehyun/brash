import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
const output = await mkdtemp(join(tmpdir(), 'brash-memory-test-'));
await build({
  entryPoints: [
    'src/application/memory-service.ts',
    'src/adapters/memory-store.ts',
    'src/contracts/memory.ts',
  ],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outdir: output,
});
const { MemoryService } = await import(join(output, 'application/memory-service.js'));
const { MemoryStore } = await import(join(output, 'adapters/memory-store.js'));
const { parseMemorySave, parseMemoryList } = await import(join(output, 'contracts/memory.js'));
test.after(() => rm(output, { recursive: true, force: true }));
let sequence = 0;
function service(store) {
  return new MemoryService({
    store,
    newId: () => `memory-${++sequence}`,
    now: () => new Date().toISOString(),
  });
}
function input(overrides = {}) {
  return {
    sessionId: 'session-a',
    kind: 'note',
    scope: 'global',
    title: 'Preference',
    body: 'Explain with a small concrete example.',
    includeInContext: false,
    ...overrides,
  };
}
function update(entry, overrides = {}) {
  return input({ ...entry, expectedRevision: entry.revision, ...overrides });
}
async function disk() {
  const directory = await mkdtemp(join(output, 'store-'));
  return { directory, store: new MemoryStore(directory) };
}

test('private versioned memory survives restart; enabled global/project context stays scoped', async () => {
  const { directory, store } = await disk(),
    app = service(store);
  const global = app.save(input({ includeInContext: true }), '/project/a', []);
  const project = app.save(
    input({
      scope: 'project',
      title: 'A-only',
      body: 'Use auth fixture A.',
      includeInContext: true,
    }),
    '/project/a',
    [],
  );
  app.save(
    input({
      scope: 'project',
      title: 'B-only',
      body: 'Private project B.',
      includeInContext: true,
    }),
    '/project/b',
    [],
  );
  app.save(input({ title: 'Stored only', body: 'Do not transmit this.' }), '/project/a', []);
  const reload = service(new MemoryStore(directory)),
    context = reload.context('/project/a');
  assert.deepEqual(new Set(context.entryIds), new Set([global.id, project.id]));
  assert.match(context.text, /Use auth fixture A/);
  assert.doesNotMatch(context.text, /Private project B|Do not transmit/);
  assert.equal(reload.list(null).length, 2);
  assert.equal(reload.list('/project/a').length, 3);
  assert.equal(JSON.parse(await readFile(join(directory, 'memory.json'), 'utf8')).version, 1);
  assert.equal((await stat(join(directory, 'memory.json'))).mode & 0o777, 0o600);
  const copy = reload.list(null);
  copy[0].body = 'mutated renderer object';
  assert.doesNotMatch(reload.context('/project/a').text, /mutated renderer/);
});
test('updates require current revision; disabling and deleting remove future context', async () => {
  const { store } = await disk(),
    app = service(store),
    first = app.save(input({ includeInContext: true }), '/a', []);
  const second = app.save(update(first, { body: 'Changed', includeInContext: false }), '/a', []);
  assert.equal(second.revision, 2);
  assert.equal(app.context('/a').text, '');
  assert.throws(() => app.save(update(first), '/a', []), /changed/);
  app.delete(second.id, null);
  assert.deepEqual(service(store).list(null), []);
});
test('project IDs cannot be edited, moved or deleted through another project; source run validated', async () => {
  const { store } = await disk(),
    app = service(store);
  const entry = app.save(
    input({ scope: 'project', kind: 'feedback', sourceRunId: 'run-a' }),
    '/a',
    ['run-a'],
  );
  assert.throws(() => app.save(update(entry, { scope: 'global' }), '/b', []), /another project/);
  assert.throws(() => app.delete(entry.id, '/b'), /another project/);
  assert.throws(
    () => app.save(input({ kind: 'feedback', sourceRunId: 'run-b' }), '/a', ['run-a']),
    /source run/,
  );
  assert.throws(() => app.save(input({ scope: 'project' }), null, []), /known project/);
  const supplied = parseMemorySave(input({ projectPath: '/attacker/path' }));
  assert.equal('projectPath' in supplied, false);
  assert.equal(entry.projectPath, '/a');
});
test('storage failure leaves cached context and revision unchanged for retry', () => {
  let fail = false,
    persisted = [];
  const store = {
    load: () => persisted,
    save: (entries) => {
      if (fail) throw new Error('disk full');
      persisted = structuredClone(entries);
    },
  };
  const app = service(store),
    entry = app.save(input({ includeInContext: true }), '/a', []),
    before = app.context('/a');
  fail = true;
  assert.throws(
    () => app.save(update(entry, { body: 'must not become active' }), '/a', []),
    /disk full/,
  );
  assert.deepEqual(app.context('/a'), before);
  assert.throws(() => app.delete(entry.id, null), /disk full/);
  assert.equal(app.list(null).length, 1);
  fail = false;
  assert.equal(app.save(update(entry, { body: 'retry' }), '/a', []).revision, 2);
});
test('context overflow rejects whole save; never silently truncates enabled memory', async () => {
  const { store } = await disk(),
    app = service(store);
  const first = app.save(input({ body: 'a'.repeat(7000), includeInContext: true }), '/a', []);
  const before = app.context('/a');
  assert.throws(
    () =>
      app.save(
        input({ scope: 'project', body: 'b'.repeat(7000), includeInContext: true }),
        '/a',
        [],
      ),
    /12,000/,
  );
  assert.deepEqual(app.context('/a'), before);
  assert.equal(app.list('/a').length, 1);
  const pending = app.save(input({ body: 'b'.repeat(7000) }), '/a', []);
  assert.equal(app.list('/a').length, 2);
  assert.deepEqual(app.context('/a').entryIds, [first.id]);
  assert.throws(() => app.save(update(pending, { includeInContext: true }), '/a', []), /12,000/);
});
test('malformed or future-version disk data fails visibly and preserves original bytes', async () => {
  const { directory, store } = await disk();
  const file = join(directory, 'memory.json');
  for (const bytes of [
    '{bad json',
    JSON.stringify({ version: 2, entries: [] }),
    JSON.stringify({ version: 1, entries: [{ id: 'bad' }] }),
  ]) {
    await writeFile(file, bytes);
    assert.throws(() => service(store));
    assert.equal(await readFile(file, 'utf8'), bytes);
  }
});
test('disk symlinks and malformed boundary input rejected', async () => {
  const { directory, store } = await disk(),
    target = join(directory, 'other.json');
  await writeFile(target, '[]');
  await symlink(target, join(directory, 'memory.json'));
  assert.throws(() => store.load());
  assert.equal(await readFile(target, 'utf8'), '[]');
  assert.throws(() => parseMemorySave(input({ title: ' ', body: 'x' })));
  assert.throws(() => parseMemorySave(input({ id: 'existing' })));
  assert.throws(() => parseMemorySave(input({ scope: 'project', sessionId: null })));
  assert.throws(() => parseMemoryList([{}, {}]));
});
