import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
const out = await mkdtemp(join(tmpdir(), 'brash-preview-test-'));
after(() => rm(out, { recursive: true, force: true }));
await build({
  entryPoints: ['src/adapters/artifact-preview.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(out, 'preview.mjs'),
});
const { ArtifactPreviews } = await import(join(out, 'preview.mjs'));
test('interactive preview resolves local assets while confining access to its selected folder', async () => {
  const root = join(out, 'project');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), '<script src="app.js"></script>');
  await writeFile(join(root, 'app.js'), 'document.body.dataset.ready="yes"');
  await writeFile(join(root, '.secret.js'), 'private');
  await writeFile(join(out, 'outside.js'), 'private');
  await symlink(join(out, 'outside.js'), join(root, 'escape.js'));
  const previews = new ArtifactPreviews();
  const content = await previews.open(join(root, 'index.html'));
  assert.equal(content.kind, 'html');
  assert.ok(content.previewUrl);
  const page = await previews.resource(content.previewUrl);
  assert.match(page.mime, /html/);
  assert.match(page.data.toString(), /app.js/);
  const assetUrl = new URL('app.js', content.previewUrl).href;
  assert.match((await previews.resource(assetUrl)).data.toString(), /ready/);
  for (const name of [
    '../outside.js',
    '.secret.js',
    'escape.js',
    'index.json',
    '%2e%2e%2foutside.js',
  ])
    await assert.rejects(previews.resource(new URL(name, content.previewUrl).href));
  await assert.rejects(previews.resource('brash-preview://unknown/index.html'));
});

test('preview refresh reads new HTML and rejects directory rebinding', async () => {
  const { realpath, rename } = await import('node:fs/promises');
  const root = await realpath(await mkdtemp(join(out, 'bound-')));
  const page = join(root, 'page');
  const outside = join(out, 'outside');
  await mkdir(page);
  await mkdir(outside);
  await writeFile(join(page, 'index.html'), '<h1>old</h1>');
  await writeFile(join(outside, 'private.js'), 'secret');
  const previews = new ArtifactPreviews();
  const original = await previews.open(join(page, 'index.html'), undefined, root);
  await writeFile(join(page, 'index.html'), '<h1>new</h1>');
  assert.match((await previews.reload(original.previewUrl)).content, /new/);
  await rename(page, page + '-old');
  await symlink(outside, page);
  await assert.rejects(previews.open(join(page, 'index.html'), original, root));
  if (process.platform === 'darwin') {
    await assert.rejects(previews.resource(new URL('private.js', original.previewUrl).href));
    await assert.rejects(previews.reload(original.previewUrl));
  }
});
