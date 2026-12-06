import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const folder = await mkdtemp(path.join(tmpdir(), 'brash-compatibility-test-'));
await build({
  entryPoints: ['src/contracts/compatibility.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(folder, 'compatibility.mjs'),
});
const { dependencies, missingDependencies, providerErrorSentence } = await import(
  pathToFileURL(path.join(folder, 'compatibility.mjs')).href
);
test.after(() => rm(folder, { recursive: true, force: true }));
const fixtures = path.resolve('tests/fixtures/compat');
const snapshots = await Promise.all(
  (await readdir(fixtures))
    .filter((name) => name.endsWith('.json'))
    .map(async (name) => JSON.parse(await readFile(path.join(fixtures, name), 'utf8'))),
);

test('every supported CLI snapshot has everything Brash depends on', () => {
  assert.deepEqual(
    snapshots.map((snapshot) => `${snapshot.provider}-${snapshot.version}`).toSorted(),
    ['claude-2.1.337', 'codex-0.172.0', 'codex-0.174.0'],
  );
  for (const snapshot of snapshots)
    assert.deepEqual(
      missingDependencies(dependencies, snapshot.provider, snapshot.names),
      [],
      `${snapshot.provider} ${snapshot.version}`,
    );
});

test('a method gone from the schema comes back with the feature it breaks', () => {
  const codex = snapshots.find((snapshot) => snapshot.version === '0.174.0');
  const names = {
    ...codex.names,
    method: codex.names.method.filter((name) => name !== 'thread/queue/add'),
  };
  assert.deepEqual(missingDependencies(dependencies, 'codex', names), [
    {
      provider: 'codex',
      kind: 'method',
      name: 'thread/queue/add',
      feature: '답이 오는 중에 보낸 메시지를 대기열에 넣기',
    },
  ]);
});

test('a protocol error names the version and the feature, and keeps the original', () => {
  assert.equal(
    providerErrorSentence('codex', '0.180.0', 'Codex: Method not found: thread/queue/add'),
    'Codex 0.180.0에서 답이 오는 중에 보낸 메시지를 대기열에 넣기가 안 됩니다. (원문: Codex: Method not found: thread/queue/add)',
  );
  assert.equal(
    providerErrorSentence(
      'codex',
      '0.180.0',
      'Codex: Invalid request: unknown variant `turn/start`, expected one of `initialize`',
    ),
    'Codex 0.180.0에서 Codex에 메시지 보내기가 안 됩니다. (원문: Codex: Invalid request: unknown variant `turn/start`, expected one of `initialize`)',
  );
  assert.equal(
    providerErrorSentence('claude', '2.1.400', "error: unknown option '--resume'"),
    "Claude Code 2.1.400에서 대화 이어 가기가 안 됩니다. (원문: error: unknown option '--resume')",
  );
});

test('an error of an unknown shape keeps its original after the Provider and version', () => {
  assert.equal(
    providerErrorSentence('claude', '2.1.400', 'Claude Code process exited with code 1'),
    'Claude Code 2.1.400: Claude Code process exited with code 1',
  );
  assert.equal(providerErrorSentence('codex', null, 'x'.repeat(400)), `Codex: ${'x'.repeat(400)}`);
});
