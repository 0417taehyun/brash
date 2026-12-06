import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
const out = await mkdtemp(join(tmpdir(), 'brash-workspace-test-'));
await build({
  entryPoints: ['src/adapters/workspace.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(out, 'workspace.mjs'),
});
const { readArtifact, collectArtifacts, importAttachment } = await import(
  join(out, 'workspace.mjs')
);
test('artifact access rejects traversal and symlinks, imports copies without mutating originals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brash-files-'));
  const outside = await mkdtemp(join(tmpdir(), 'brash-outside-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>Artifact</h1>');
    await writeFile(join(outside, 'secret.txt'), 'original');
    await symlink(join(outside, 'secret.txt'), join(root, 'leak.txt'));
    assert.equal((await collectArtifacts(root)).length, 1);
    await assert.rejects(readArtifact(root, '../secret.txt'));
    await assert.rejects(readArtifact(root, 'leak.txt'));
    assert.equal((await readArtifact(root, 'index.html')).content, '<h1>Artifact</h1>');
    const attachment = await importAttachment(root, join(outside, 'secret.txt'));
    assert.notEqual(attachment.path, join(outside, 'secret.txt'));
    assert.equal(attachment.name, 'secret.txt');
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
after(async () => {
  await rm(out, { recursive: true, force: true });
});
