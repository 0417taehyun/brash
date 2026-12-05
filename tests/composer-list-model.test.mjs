import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

test('composer list keys continue, nest, outdent and end Markdown lists', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'brash-composer-list-'));
  try {
    const output = path.join(dir, 'model.mjs');
    await build({
      entryPoints: ['src/renderer/composer-list-model.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: output,
    });
    const { listEdit } = await import(pathToFileURL(output).href);
    // `|` marks the caret; returns the draft with the caret after the key, or null.
    const press = (draft, key) => {
      const caret = draft.indexOf('|');
      const value = draft.replace('|', '');
      const edit = listEdit(value, caret, key);
      if (!edit) return null;
      const next = value.slice(0, edit.start) + edit.text + value.slice(edit.end);
      return `${next.slice(0, edit.caret)}|${next.slice(edit.caret)}`;
    };

    assert.equal(press('- a|', 'newline'), '- a\n- |');
    assert.equal(press('  * a|b', 'newline'), '  * a\n  * |b', 'same indent, rest moves down');
    assert.equal(press('9. a|', 'newline'), '9. a\n10. |');
    assert.equal(press('1) a|', 'newline'), '1) a\n2) |');
    assert.equal(press('plain|', 'newline'), null);
    assert.equal(press('|- a', 'newline'), null, 'caret before the marker adds a plain line');

    assert.equal(press('- a\n- b|', 'indent'), '- a\n  - b|');
    assert.equal(press('1. a\n2. b|', 'indent'), '1. a\n   1. b|', 'nested ordered restarts at 1');
    assert.equal(press('- a|', 'indent'), null, 'nothing to nest under: Tab moves focus');
    assert.equal(press('- a\n  - b|', 'indent'), null, 'already nested under a');
    assert.equal(press('plain|', 'indent'), null);

    assert.equal(press('- a\n  - b\n    - c|', 'outdent'), '- a\n  - b\n  - c|');
    assert.equal(press('1. a\n   1. b|', 'outdent'), '1. a\n2. b|');
    assert.equal(press('- a|', 'outdent'), null, 'top level: Shift+Tab moves focus');

    assert.equal(press('- a\n- |', 'newline'), '- a\n|', 'empty item ends the list');
    assert.equal(press('- a\n  - |', 'newline'), '- a\n- |', 'nested empty item outdents first');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
