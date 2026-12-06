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
const { createHistoryReader, wholeLines } = await import(join(folder, 'history.mjs'));
await build({
  entryPoints: ['src/adapters/codex-history.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(folder, 'transport.mjs'),
});
const { createCodexHistorySource } = await import(join(folder, 'transport.mjs'));
await build({
  entryPoints: ['src/renderer/request-model.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(folder, 'request-model.mjs'),
});
const { requestRows } = await import(join(folder, 'request-model.mjs'));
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

test('Codex item wrapper conversion leaves unseen records out and enforces visible output bounds', async () => {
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
    ['user', 'assistant', 'notice'],
    'tool items and unseen records are not listed',
  );
  assert.match(page.messages[0].text, /이미지/);
  assert.ok(page.messages[1].text.length <= 20100);
  assert.doesNotMatch(JSON.stringify(page), /futureRecord/);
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

test('Claude rows the harness added stay out of the transcript and do not start requests', async () => {
  const row = (uuid, content, extra = {}) => ({
    uuid,
    type: 'user',
    message: { content },
    ...extra,
  });
  const opening =
    'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\n';
  const closing =
    '\n\nIf you need specific details from before compaction (like exact code snippets, error messages, or content you generated), read the full transcript at: /DO_NOT_SHOW.jsonl\nContinue the conversation from where it left off without asking the user any further questions. Resume directly \u2014 do not acknowledge the summary, do not recap what was happening, do not preface with "I\'ll continue" or similar. Pick up the last task as if the break never happened.\n\nThe messages after this summary are the most recent messages from before compaction, kept verbatim. The summary was written without seeing them, so something it says has not happened yet may already have happened in them.';
  // The analysis quotes the reminder's end and "Summary:", so a loose pattern would cut into it.
  const analysis = `${opening}<system-reminder>\n<tools-used-before-summary>Read</tools-used-before-summary>\n</system-reminder>\n<analysis>Quoting </system-reminder>\nSummary:\n</analysis>\n\nSummary:\n1. Request`;
  const notice = (taskId, status, summary) =>
    `<task-notification>\n<task-id>${taskId}</task-id>\n${status ? `<status>${status}</status>\n` : ''}<summary>${summary}</summary>\n</task-notification>`;
  const rows = [
    row('meta', '<system-reminder>DO_NOT_SHOW</system-reminder>', { isMeta: true }),
    row('sdk-meta', [{ type: 'text', text: 'Base directory for this skill: DO_NOT_SHOW' }], {
      is_meta: true,
    }),
    row(
      'summary',
      `${opening}<system-reminder>\n<tools-used-before-summary>DO_NOT_SHOW</tools-used-before-summary>\n</system-reminder>\nSummary:\n1. Primary Request${closing}`,
      { isCompactSummary: true, is_meta: true },
    ),
    row('analysis-summary', analysis, { isCompactSummary: true }),
    row('odd-summary', 'Summary in another shape', { isCompactSummary: true }),
    row(
      'slash',
      '<command-message>dev-flow</command-message>\n<command-name>/dev-flow</command-name>\n<command-args>resume</command-args>',
      { origin: { kind: 'human' } },
    ),
    row('bang', '<bash-input>git status</bash-input>'),
    row(
      'output',
      '<bash-stdout>DO_NOT_SHOW</bash-stdout><bash-stderr></bash-stderr><bash-exit-code>1</bash-exit-code>',
    ),
    row('local-output', '<local-command-stdout>DO_NOT_SHOW</local-command-stdout>'),
    row('pasted', '<local-command-stdout>pasted by hand</local-command-stdout>', {
      origin: { kind: 'human' },
    }),
    row('task', notice('t1', 'failed', 'Agent "Review" failed'), {
      origin: { kind: 'task-notification' },
      timestamp: '2026-12-04T00:00:01.000Z',
    }),
    row('monitor', notice('m1', '', 'Monitor "build" event'), {
      origin: { kind: 'task-notification' },
      timestamp: '2026-12-04T00:00:02.000Z',
    }),
    row('scheduled', 'Run the nightly check', {
      origin: { kind: 'task-notification', subkind: 'scheduled-trigger' },
    }),
    row('peer', 'Review done, DO_NOT_SHOW in the transcript', {
      is_meta: true,
      origin: { kind: 'peer', from: 'reviewer-agent', name: 'Reviewer' },
    }),
    row('typed', 'Mention <command-name>/x</command-name> in prose'),
  ];
  // Only the raw record has these: a notice that arrived while Claude worked, and one whose own row is above.
  const queued = (uuid, source, prompt) => ({
    uuid,
    type: 'attachment',
    timestamp: '2026-12-04T00:00:03.000Z',
    attachment: {
      type: 'queued_command',
      prompt,
      origin: { kind: 'task-notification' },
      source_uuid: source,
    },
  });
  const reader = createHistoryReader(
    sources({
      claudeMessages: async () => rows,
      claudeEvidence: async () => [
        ...rows,
        queued('queued', 'not-in-record', notice('t2', 'killed', 'Agent "Fix" was stopped')),
        queued('queued-copy', 'task', notice('t1', 'failed', 'Agent "Review" failed')),
      ],
    }),
  );
  await reader.list('claude', null);
  const page = await reader.read('claude', id(1), null);
  assert.deepEqual(
    page.messages.map((message) => [message.id, message.text, message.isCompactSummary ?? false]),
    [
      ['summary', '1. Primary Request', true],
      ['analysis-summary', analysis, true],
      ['odd-summary', 'Summary in another shape', true],
      ['slash', '/dev-flow resume', false],
      ['bang', '! git status', false],
      ['pasted', '<local-command-stdout>pasted by hand</local-command-stdout>', false],
      ['scheduled', 'Run the nightly check', false],
      ['typed', 'Mention <command-name>/x</command-name> in prose', false],
    ],
  );
  assert.doesNotMatch(JSON.stringify(page), /DO_NOT_SHOW/);
  const { events } = await reader.evidence('claude', id(1));
  assert.deepEqual(
    events.map((event) => [event.kind, event.label, event.phase, event.detail, event.endedAt]),
    [
      // A compacted summary opens its own range (압축 후 이어짐) without becoming a request.
      ['message', 'Compacted summary', 'unknown', '', null],
      ['message', 'Compacted summary', 'unknown', '', null],
      ['message', 'Compacted summary', 'unknown', '', null],
      ['message', 'User message', 'unknown', '/dev-flow resume', null],
      ['message', 'User message', 'unknown', '! git status', null],
      [
        'message',
        'User message',
        'unknown',
        '<local-command-stdout>pasted by hand</local-command-stdout>',
        null,
      ],
      [
        'tool',
        'Agent "Review" failed',
        'failed',
        'Background task failed',
        '2026-12-04T00:00:01.000Z',
      ],
      ['tool', 'Monitor "build" event', 'unknown', 'Background task status not recorded', null],
      ['message', 'User message', 'unknown', 'Run the nightly check', null],
      ['host', 'Reviewer', 'unknown', 'Review done, DO_NOT_SHOW in the transcript', null],
      [
        'message',
        'User message',
        'unknown',
        'Mention <command-name>/x</command-name> in prose',
        null,
      ],
      [
        'tool',
        'Agent "Fix" was stopped',
        'cancelled',
        'Background task killed',
        '2026-12-04T00:00:03.000Z',
      ],
    ],
  );
  // Rows that began a turn end a response span; the queued attachment arrived while Claude worked.
  assert.deepEqual(
    events.filter((event) => event.startsTurn === true).map((event) => event.label),
    ['Agent "Review" failed', 'Monitor "build" event', 'Reviewer'],
  );
});

test('a part read from the end of a record keeps only its whole lines', () => {
  const bytes = Buffer.from('ut line\n{"a":1}\n{"b":2}\n{"c":');
  // Cut at the front: the partial first line is dropped, and the line still being written is left.
  assert.deepEqual(wholeLines(bytes, 100), { start: 108, end: 124 });
  // At the start of the file, the first line is whole.
  assert.deepEqual(wholeLines(bytes, 0), { start: 0, end: 24 });
  // One line longer than the part: no whole line, so the read widens.
  assert.equal(wholeLines(Buffer.from('a very long line with no end'), 100), null);
  assert.equal(wholeLines(Buffer.from('end of a long line\n'), 100), null);
  assert.deepEqual(wholeLines(Buffer.from('end of a long line\n'), 0), { start: 0, end: 19 });
});

test('rows of a kind never seen before stay as unknown events and are counted, not shown', async () => {
  const reader = createHistoryReader(
    sources({
      claudeEvidence: async () => [
        {
          uuid: 'u1',
          type: 'user',
          timestamp: '2026-12-04T00:00:00.000Z',
          message: { content: 'Hello' },
        },
        {
          uuid: 'a1',
          type: 'assistant',
          timestamp: '2026-12-04T00:00:03.000Z',
          message: { content: [{ type: 'tool_use', id: 'tool', name: 'Read', input: {} }] },
        },
        ...Array.from({ length: 12000 }, () => ({ type: 'future-row', note: 'DO_NOT_SHOW' })),
        {
          uuid: 'n1',
          type: 'future-row',
          timestamp: '2026-12-04T01:00:00.000Z',
          message: { content: 'DO_NOT_SHOW' },
        },
        { uuid: 'm1', type: 'mode', mode: 'default' },
      ],
      codex: async (method) =>
        method === 'thread/list'
          ? { data: [codex(1)], nextCursor: null }
          : {
              data: [
                { turnId: 't', item: { id: 'c1', type: 'userMessage', content: [] } },
                { turnId: 't', item: { id: 'c2', type: 'futureItem', secret: 'DO_NOT_SHOW' } },
                { turnId: 't', item: { id: 'c3', type: 'plan' } },
              ],
              nextCursor: null,
            },
    }),
  );
  await reader.list('claude', null);
  await reader.list('codex', null);
  const claude = await reader.evidence('claude', id(1));
  const codexEvidence = await reader.evidence('codex', id(1));
  const unknown = (events) =>
    events.filter((event) => event.kind === 'unknown').map((event) => event.label);
  assert.deepEqual(new Set(unknown(claude.events)), new Set(['future-row']));
  assert.equal(unknown(claude.events).length, 200, 'unseen rows keep a small list of their own');
  assert.deepEqual(unknown(codexEvidence.events), ['futureItem']);
  assert.deepEqual([claude.unseen, codexEvidence.unseen], [12001, 1]);
  assert.doesNotMatch(JSON.stringify([claude, codexEvidence]), /DO_NOT_SHOW/);
  const { rows } = requestRows(claude.events, claude.usage, 'claude');
  assert.equal(rows[0].response, 3000, 'an unseen row an hour later does not stretch the response');
  const page = await reader.read('codex', id(1), null);
  assert.doesNotMatch(JSON.stringify(page), /futureItem|DO_NOT_SHOW/);
  await reader.close();
});
