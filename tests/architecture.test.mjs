import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, copyFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');

async function inspect(files) {
  const folder = await mkdtemp(join(tmpdir(), 'brash-architecture-'));
  try {
    await copyFile(join(root, '.dependency-cruiser.cjs'), join(folder, '.dependency-cruiser.cjs'));
    await copyFile(join(root, 'tsconfig.json'), join(folder, 'tsconfig.json'));
    await copyFile(join(root, 'package.json'), join(folder, 'package.json'));
    await symlink(join(root, 'node_modules'), join(folder, 'node_modules'), 'dir');
    for (const [name, contents] of Object.entries(files)) {
      const path = join(folder, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents);
    }
    const result = spawnSync(
      process.execPath,
      [
        join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
        'src',
        '--config',
        '.dependency-cruiser.cjs',
        '--output-type',
        'err',
      ],
      { cwd: folder, encoding: 'utf8', timeout: 30_000 },
    );
    assert.ifError(result.error);
    assert.notEqual(result.status, null, result.stderr);
    return { status: result.status, output: result.stdout + result.stderr };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const cases = [
  {
    name: 'rejects domain importing infrastructure even through a type-only edge',
    files: {
      'src/domain/task.ts': 'export type { StoredTask } from "../adapters/store.js";',
      'src/adapters/store.ts': 'export type StoredTask = { id: string };',
    },
    expected: ['domain-dependencies'],
  },
  {
    name: 'rejects renderer direct Node filesystem access',
    files: {
      'src/renderer/view.ts':
        'import { readFile } from "node:fs/promises"; export const read = readFile;',
    },
    expected: ['renderer-has-no-node-or-electron'],
  },
  {
    name: 'rejects preload importing runtime main',
    files: {
      'src/preload/bridge.ts': 'export { secret } from "../main/index.js";',
      'src/main/index.ts': 'export const secret = "fixture";',
    },
    expected: ['preload-dependencies'],
  },
  {
    name: 'rejects cycles inside an otherwise allowed layer',
    files: {
      'src/domain/a.ts': 'export { b } from "./b.js"; export const a = 1;',
      'src/domain/b.ts': 'export { a } from "./a.js"; export const b = 2;',
    },
    expected: ['no-circular'],
  },
  {
    name: 'rejects application runtime dependency on Node',
    files: {
      'src/application/run.ts':
        'import { spawn } from "node:child_process"; export const start = spawn;',
    },
    expected: ['pure-layers-have-no-external-runtime'],
  },
  {
    name: 'rejects renderer importing a theme folder around the registration',
    files: {
      'src/themes/brand/brand.js': 'export const brand = {};',
      'src/renderer/view.ts': 'export { brand } from "../themes/brand/brand.js";',
    },
    expected: ['renderer-dependencies'],
  },
  {
    name: 'rejects renderer model files importing React',
    files: { 'src/renderer/zoom-model.ts': 'export { useState } from "react";' },
    expected: ['renderer-models-stay-pure'],
  },
  {
    name: 'rejects generated theme files importing application layers',
    files: {
      'src/themes/brand/brand.js': 'export { secret } from "../../main/index.js";',
      'src/main/index.ts': 'export const secret = "fixture";',
    },
    expected: ['generated-themes-stay-isolated'],
  },
  {
    name: 'rejects generated theme files reaching Node',
    files: {
      'src/themes/brand/brand.js': 'export { readFile } from "node:fs/promises";',
    },
    expected: ['generated-themes-have-no-node-or-electron'],
  },
  {
    name: 'rejects the background server importing Electron',
    files: { 'src/host/server.ts': 'export { app } from "electron";' },
    expected: ['host-has-no-electron'],
  },
  {
    name: 'rejects main starting a Provider itself',
    files: {
      'src/main/desktop.ts': 'export { run } from "../adapters/providers/claude.js";',
      'src/adapters/providers/claude.ts': 'export const run = 1;',
    },
    expected: ['main-has-no-providers-or-host'],
  },
  {
    name: 'rejects main importing the background server',
    files: {
      'src/main/desktop.ts': 'export { start } from "../host/server.js";',
      'src/host/server.ts': 'export const start = 1;',
    },
    expected: ['main-has-no-providers-or-host', 'main-dependencies'],
  },
  {
    name: 'rejects renderer importing the background server',
    files: {
      'src/renderer/view.ts': 'export { start } from "../host/server.js";',
      'src/host/server.ts': 'export const start = 1;',
    },
    expected: ['renderer-dependencies'],
  },
];

for (const example of cases) {
  test(example.name, async () => {
    const result = await inspect(example.files);
    assert.equal(result.status === 0, example.expected.length === 0, result.output);
    for (const name of example.expected) assert.ok(result.output.includes(name), result.output);
  });
}
