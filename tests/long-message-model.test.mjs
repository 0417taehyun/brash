import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

test('long messages fold to their first 8 lines or 600 characters; short ones stay whole', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-long-message-'));
  try {
    const output = path.join(directory, 'model.mjs');
    await build({
      entryPoints: ['src/renderer/long-message-model.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: output,
    });
    const { messageHead } = await import(pathToFileURL(output).href);
    assert.equal(messageHead('short'), null);
    assert.equal(messageHead('x'.repeat(1200)), null);
    const wide = messageHead(`${'가'.repeat(599)}😀${'나'.repeat(700)}`);
    assert.equal(wide, `${'가'.repeat(599)}…`, 'a cut surrogate pair is dropped');
    const tall = Array.from({ length: 17 }, (_, lineIndex) => `line ${lineIndex}`).join('\n');
    assert.equal(messageHead(tall), `${tall.split('\n').slice(0, 8).join('\n')}…`);
    assert.equal(messageHead('a short summary', true), null, 'nothing to fold');
    assert.match(messageHead('one\ntwo\n'.repeat(5), true) ?? '', /…$/);
    assert.equal(messageHead(`${'\n'.repeat(20)}start`), null, 'nothing left to fold');
    assert.equal(
      messageHead(`\n\n\n${'line\n'.repeat(20)}`)?.split('\n')[0],
      'line',
      'blank lead skipped',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
