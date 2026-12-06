import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

test('navigation deduplicates native bindings without merging Providers or directories', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-navigation-'));
  try {
    const output = path.join(directory, 'model.mjs');
    await build({
      entryPoints: ['src/renderer/navigation-model.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: output,
    });
    const { navigationEntries, filterNavigation } = await import(pathToFileURL(output).href);
    const native = {
      id: 'native-1',
      provider: 'claude',
      title: 'Original session',
      projectPath: '/team-a/api',
      updatedAt: '2026-12-01T12:00:00Z',
      archived: true,
    };
    const bound = {
      id: 'app-1',
      provider: 'claude',
      title: 'Resumed session',
      workspacePath: '/team-a/api',
      nativeSession: { id: 'native-1' },
      createdAt: '2026-12-01T13:00:00Z',
      runs: [],
      messages: [],
    };
    const entries = navigationEntries(
      [bound],
      [
        native,
        { ...native, provider: 'codex' },
        { ...native, id: 'native-2', projectPath: '/team-b/api' },
      ],
    );
    assert.equal(entries.length, 3);
    const merged = entries.find((entry) => entry.appSessionId === 'app-1');
    assert.equal(merged.history.id, 'native-1');
    assert.equal(merged.history.archived, true);
    assert.equal(merged.at, native.updatedAt, 'Creating a binding is not native activity');
    const [continued] = navigationEntries(
      [
        {
          ...bound,
          runs: [{ startedAt: '2026-12-02T12:00:00Z', endedAt: '2026-12-02T12:01:00Z' }],
        },
      ],
      [native],
    );
    assert.equal(continued.at, '2026-12-02T12:01:00Z', 'Completed app run advances activity');
    assert.equal(filterNavigation(entries, '/team-a/api', '', 'all').length, 2);
    assert.equal(filterNavigation(entries, '/team-a/api', 'original', 'codex').length, 1);
    assert.equal(filterNavigation(entries, '/team-a/api', '', 'claude').length, 1);
    assert.equal(filterNavigation(entries, '/team-b/api', '', 'all').length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
