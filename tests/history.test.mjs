import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

await mkdir('dist', { recursive: true });
const folder = await mkdtemp(resolve('dist/history-test-'));
await build({
  entryPoints: ['src/adapters/cli-history.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  outfile: join(folder, 'history.mjs'),
});
const { createHistoryReader } = await import(join(folder, 'history.mjs'));
await build({
  entryPoints: ['src/adapters/codex-history.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(folder, 'transport.mjs'),
});
const { createCodexHistorySource } = await import(join(folder, 'transport.mjs'));
test.after(() => rm(folder, { recursive: true, force: true }));
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const claude = (n) => ({
  sessionId: id(n),
  summary: `Session ${n}`,
  lastModified: 1700000000000 + n,
  cwd: '/project',
  archived: n === 52,
});
const codex = (n) => ({
  id: id(n),
  name: `Thread ${n}`,
  preview: 'Fallback',
  updatedAt: 1700000000,
  cwd: '/project',
});
function sources(overrides = {}) {
  return {
    claudeList: async ({ offset, limit }) =>
      Array.from({ length: 52 }, (_, n) => claude(n + 1)).slice(offset, offset + limit),
    claudeInfo: async () => claude(1),
    claudeMessages: async () => [],
    codex: async () => ({ data: [], nextCursor: null }),
    ...overrides,
  };
}

test('history discovers pageable projects and archived records with opaque idempotent cursors', async () => {
  const requests = [];
  const reader = createHistoryReader(
    sources({
      codex: async (method, params) => {
        requests.push({ method, params });
        return { data: [codex(params.archived ? 2 : 1)], nextCursor: null };
      },
    }),
  );
  const first = await reader.list('claude', null);
  assert.equal(first.sessions.length, 50);
  assert.ok(first.nextCursor);
  const second = await reader.list('claude', first.nextCursor);
  assert.equal(second.sessions.length, 2);
  assert.equal(second.sessions[1].archived, true);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(await reader.list('claude', first.nextCursor), second);
  await assert.rejects(reader.list('codex', first.nextCursor), /커서/);
  const active = await reader.list('codex', null);
  const archived = await reader.list('codex', active.nextCursor);
  assert.equal(active.sessions[0].archived, false);
  assert.equal(archived.sessions[0].archived, true);
  assert.equal(archived.nextCursor, null);
  assert.ok(requests.every((x) => x.params.useStateDbOnly === true));
});

test('transcripts keep chronological pages and show what was said, not tool calls or their inputs', async () => {
  const calls = [];
  const history = Array.from({ length: 101 }, (_, n) => ({
    uuid: id(n + 1),
    type: n % 2 ? 'assistant' : 'user',
    ...(n === 4 || n === 5 ? { isCompactSummary: true } : {}),
    message: {
      content:
        n === 0
          ? [
              { type: 'text', text: 'first' },
              { type: 'image', source: { data: 'DO_NOT_SHOW' } },
              { type: 'tool_use', name: 'Write', input: { secret: 'DO_NOT_SHOW' } },
            ]
          : n === 1
            ? [{ type: 'tool_use', name: 'Read', input: { path: 'DO_NOT_SHOW' } }]
            : n === 2
              ? [{ type: 'tool_result', content: 'DO_NOT_SHOW' }]
              : `message-${n}`,
    },
  }));
  const reader = createHistoryReader(
    sources({
      claudeMessages: async (session, options) => {
        calls.push({ session, options });
        return history.slice(options.offset, options.offset + options.limit);
      },
    }),
  );
  await assert.rejects(reader.read('claude', id(1), null), /목록/);
  await reader.list('claude', null);
  const first = await reader.read('claude', id(1), null);
  assert.equal(first.messages.length, 98, 'tool-only records are not listed');
  assert.equal(first.messages[1].text, 'message-3');
  assert.match(first.messages[0].text, /first/);
  assert.match(first.messages[0].text, /이미지/);
  assert.doesNotMatch(first.messages[0].text, /Write|도구/);
  assert.deepEqual(
    first.messages.filter((message) => message.isCompactSummary).map((message) => message.text),
    ['message-4'],
    'only a user record marked by the SDK is a continuation summary',
  );
  assert.doesNotMatch(JSON.stringify(first), /DO_NOT_SHOW/);
  const next = await reader.read('claude', id(1), first.nextCursor);
  assert.equal(next.messages[0].text, 'message-100');
  assert.equal(next.nextCursor, null);
  await assert.rejects(reader.read('claude', id(2), first.nextCursor), /커서/);
  await assert.rejects(reader.read('codex', id(1), null), /목록/);
  assert.equal(calls.length, 2);
});

test('Codex item wrapper conversion preserves unknown records and enforces visible output bounds', async () => {
  let request;
  const reader = createHistoryReader(
    sources({
      codex: async (method, params) => {
        if (method === 'thread/list') return { data: [codex(1)], nextCursor: null };
        request = params;
        return {
          data: [
            {
              turnId: 't',
              item: {
                id: 'u',
                type: 'userMessage',
                content: [
                  { type: 'text', text: 'hello' },
                  { type: 'localImage', path: '/private/image.png' },
                ],
              },
            },
            { turnId: 't', item: { id: 'a', type: 'agentMessage', text: 'x'.repeat(30000) } },
            {
              turnId: 't',
              item: {
                id: 'c',
                type: 'commandExecution',
                status: 'completed',
                command: 'DO_NOT_SHOW',
                aggregatedOutput: 'DO_NOT_SHOW',
              },
            },
            {
              turnId: 't',
              item: { id: 'future', type: 'futureRecord', privateData: 'DO_NOT_SHOW' },
            },
            {
              turnId: 't',
              item: {
                id: 'hidden',
                type: 'agentMessage',
                text: 'DO_NOT_SHOW',
                moderation: { display: { mode: 'hide' } },
              },
            },
          ],
          nextCursor: null,
        };
      },
    }),
  );
  await reader.list('codex', null);
  const page = await reader.read('codex', id(1), null);
  assert.equal(request.sortDirection, 'asc');
  assert.deepEqual(
    page.messages.map((m) => m.role),
    ['user', 'assistant', 'notice', 'notice'],
    'tool items are not listed',
  );
  assert.match(page.messages[0].text, /이미지/);
  assert.ok(page.messages[1].text.length <= 20100);
  assert.match(page.messages[2].text, /futureRecord/);
  assert.doesNotMatch(JSON.stringify(page), /DO_NOT_SHOW/);
  assert.ok(page.notices.some((x) => /일부/.test(x)));
});

test('provider failures and malformed records remain errors without hiding the other provider', async () => {
  const reader = createHistoryReader(
    sources({
      codex: async () => {
        throw new Error('unavailable');
      },
    }),
  );
  await assert.rejects(reader.list('codex', null), /unavailable/);
  assert.equal((await reader.list('claude', null)).sessions.length, 50);
  const malformed = createHistoryReader(
    sources({ claudeList: async () => [{ sessionId: '../../secret' }] }),
  );
  await assert.rejects(malformed.list('claude', null));
  await assert.rejects(reader.list('claude', 'forged-cursor'), /커서/);
});

test('close prevents new reads and a delayed discovery cannot spawn afterward', async () => {
  let closed = 0;
  const reader = createHistoryReader(
    sources({
      close: async () => {
        closed++;
      },
    }),
  );
  await reader.list('claude', null);
  await reader.close();
  assert.equal(closed, 1);
  await assert.rejects(reader.list('claude', null), /종료/);
  await assert.rejects(reader.read('claude', id(1), null), /종료/);
  let resolveCommand;
  const transport = createCodexHistorySource(
    () =>
      new Promise((resolve) => {
        resolveCommand = resolve;
      }),
  );
  const reading = transport.read('thread/list', {});
  const rejected = assert.rejects(reading, /종료/);
  await transport.close();
  resolveCommand({ executable: '/must-never-be-spawned', args: [], cwd: folder });
  await rejected;
  await assert.rejects(transport.read('thread/list', {}), /종료/);
});

test('persisted native bindings restore their known source beyond the first list page without allowing arbitrary IDs', async () => {
  const offsets = [];
  const source = sources({
    claudeList: async ({ offset, limit }) => {
      offsets.push(offset);
      return Array.from({ length: 52 }, (_, n) => claude(n + 1)).slice(offset, offset + limit);
    },
    claudeInfo: async (session) => claude(Number(session.slice(-12))),
    claudeMessages: async () => [
      { uuid: 'restored', type: 'assistant', message: { content: 'Actual stored conversation' } },
    ],
  });
  const reader = createHistoryReader(source, [{ provider: 'claude', id: id(52) }]);
  await assert.rejects(reader.read('claude', id(51), null), /목록/);
  const result = await reader.read('claude', id(52), null);
  assert.deepEqual(offsets, [0, 50]);
  assert.equal(result.session.id, id(52));
  assert.equal(result.session.archived, true);
  assert.equal(result.messages[0].text, 'Actual stored conversation');
  await reader.close();
});

test('Codex evidence reads the newest pages first and keeps time order', async () => {
  const items = Array.from({ length: 250 }, (_, n) => ({
    turnId: 'turn',
    item: { id: `cmd${n}`, type: 'commandExecution', status: 'completed', command: 'ls' },
    startedAtMs: 1700000000000 + n,
    completedAtMs: 1700000000000 + n,
  }));
  const directions = new Set();
  const reader = createHistoryReader(
    sources({
      codex: async (method, params) => {
        if (method === 'thread/list') return { data: [codex(1)], nextCursor: null };
        if (method !== 'thread/items/list') return { data: [], nextCursor: null };
        directions.add(params.sortDirection);
        const ordered = params.sortDirection === 'desc' ? [...items].reverse() : items;
        const start = Number(params.cursor ?? 0);
        const end = start + params.limit;
        return {
          data: ordered.slice(start, end),
          nextCursor: end < ordered.length ? String(end) : null,
        };
      },
    }),
  );
  await reader.list('codex', null);
  const ids = (await reader.evidence('codex', id(1))).events.map((event) => event.nativeId);
  assert.ok(directions.has('desc'));
  assert.equal(ids.length, 250);
  assert.deepEqual([ids[0], ids[1], ids.at(-1)], ['cmd0', 'cmd1', 'cmd249']);
});
