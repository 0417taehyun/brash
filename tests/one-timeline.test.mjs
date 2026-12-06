import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

async function load(context, entry) {
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-one-timeline-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const outfile = path.join(directory, 'module.mjs');
  await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile });
  return import(pathToFileURL(outfile).href);
}

test('a request older Brash wrapped in its instructions shows only what the user wrote', async (context) => {
  const { brashTypedText } = await load(context, 'src/adapters/history-extraction.ts');
  const wrapped = (said) =>
    `\nBrash can display native interactive explanations inline with your text. More rules.\n\nMEMORY\nUSER: earlier\nASSISTANT: reply\nUSER: ${said}`;
  assert.equal(brashTypedText(wrapped('고쳐줘')), '고쳐줘');
  assert.equal(
    brashTypedText(
      `${wrapped('이 단계 설명해줘')}\nA2UI USER ACTION: {"a":1}\nThis action requests explanation only.`,
    ),
    '이 단계 설명해줘',
  );
  const notBrashWrapper = 'USER: typed by hand';
  assert.equal(brashTypedText(notBrashWrapper), notBrashWrapper);
  const unresolvableWrapper =
    '\nBrash can display native interactive explanations inline with your text. no user';
  assert.equal(brashTypedText(unresolvableWrapper), unresolvableWrapper);
});

test('the timeline hides the rows Brash wrote and keeps terminal rows in time order', async (context) => {
  const { nativeOnly, mergeTimeline } = await load(context, 'src/renderer/timeline-model.ts');
  const run = (id, provider, startedAt, endedAt) => ({ id, provider, startedAt, endedAt });
  const runs = [
    run('r1', 'claude', '2026-12-05T10:00:00.000Z', '2026-12-05T10:05:00.000Z'),
    run('review', 'codex', '2026-12-05T10:06:00.000Z', '2026-12-05T10:08:00.000Z'),
    run('r2', 'claude', '2026-12-05T10:10:00.000Z', null),
  ];
  const row = (id, at, entrypoint) => ({ id, role: 'user', text: id, at, entrypoint });
  const rows = [
    row('before', '2026-12-05T09:00:00.000Z', 'cli'),
    row('brash', '2026-12-05T10:01:00.000Z', 'sdk-cli'),
    row('terminal-during-brash', '2026-12-05T10:02:00.000Z', 'cli'),
    row('during-review', '2026-12-05T10:07:00.000Z', 'sdk-cli'),
    row('brash-running', '2026-12-05T10:11:00.000Z', 'sdk-cli'),
  ];
  const shown = nativeOnly(rows, runs, 'claude');
  assert.deepEqual(
    shown.map((message) => message.id),
    ['before', 'terminal-during-brash', 'during-review'],
  );
  const codexRowsWithoutEntrypoint = rows.map((message) => ({
    ...message,
    entrypoint: null,
  }));
  assert.deepEqual(
    nativeOnly(codexRowsWithoutEntrypoint, runs, 'claude').map((message) => message.id),
    ['before', 'during-review'],
  );
  assert.deepEqual(
    mergeTimeline(runs, shown).map((entry) =>
      entry.kind === 'run' ? entry.run.id : entry.message.id,
    ),
    ['before', 'r1', 'terminal-during-brash', 'review', 'during-review', 'r2'],
  );
});

test('a conversation is open elsewhere only when a live terminal process holds it', async (context) => {
  const { isOpenElsewhere } = await load(context, 'src/adapters/open-elsewhere.ts');
  const id = '00000000-0000-4000-8000-000000000001';
  const alive = (processId) => processId === 10;
  const claude = (entry) => isOpenElsewhere({ provider: 'claude', sessions: [entry] }, id, alive);
  assert.equal(claude({ pid: 10, sessionId: id, entrypoint: 'cli' }), true);
  assert.equal(claude({ pid: 11, sessionId: id, entrypoint: 'cli' }), false, 'process ended');
  assert.equal(claude({ pid: 10, sessionId: id, entrypoint: 'sdk-cli' }), false, 'an SDK run');
  assert.equal(claude({ pid: 10, sessionId: 'other', entrypoint: 'cli' }), false);
  assert.equal(claude(null), false);
});

test('an earlier server holds a conversation when a live SDK process other than its own has it', async (context) => {
  const { isHeldBySdk } = await load(context, 'src/adapters/open-elsewhere.ts');
  const id = '00000000-0000-4000-8000-000000000001';
  const alive = (processId) => processId === 10 || processId === 12;
  const held = (entry) =>
    isHeldBySdk({ provider: 'claude', sessions: [entry] }, id, alive, new Set([12]));
  assert.equal(held({ pid: 10, sessionId: id, entrypoint: 'sdk-ts' }), true);
  assert.equal(held({ pid: 12, sessionId: id, entrypoint: 'sdk-ts' }), false, "this server's own");
  assert.equal(held({ pid: 11, sessionId: id, entrypoint: 'sdk-ts' }), false, 'process ended');
  assert.equal(held({ pid: 10, sessionId: id, entrypoint: 'cli' }), false, 'a terminal');
});
