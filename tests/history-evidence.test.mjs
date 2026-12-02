import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
const folder = await mkdtemp(resolve('dist/history-evidence-test-'));
await build({
  entryPoints: [
    'src/adapters/history-evidence.ts',
    'src/adapters/history-extraction.ts',
    'src/adapters/cli-history.ts',
  ],
  outdir: folder,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  outExtension: { '.js': '.mjs' },
});
const { createHistoryEvidenceService } = await import(join(folder, 'history-evidence.mjs'));
const { extractHistoryEvidence, htmlReferences, mergeHistoryEvents } = await import(
  join(folder, 'history-extraction.mjs')
);
const { createHistoryReader } = await import(join(folder, 'cli-history.mjs'));
test.after(() => rm(folder, { recursive: true, force: true }));
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const message = (uuid, content, extra = {}) => ({
  uuid,
  type: 'assistant',
  message: { content },
  ...extra,
});
const info = (n) => ({
  sessionId: id(n),
  summary: `Session${n}`,
  lastModified: 1700000000000,
  cwd: folder,
});
test('Viewer uses session HTML references, not neighboring project PNGs or source files; missing references stay visible', async () => {
  await writeFile(join(folder, 'one.html'), '<h1>One</h1>');
  await writeFile(join(folder, 'two.html'), '<h1>Two</h1>');
  await writeFile(join(folder, 'unrelated.png'), 'bytes');
  const reader = createHistoryReader({
    claudeList: async () => [info(1), info(2)],
    claudeInfo: async () => info(1),
    claudeMessages: async (sessionId) => [
      message('m', [
        {
          type: 'text',
          text:
            sessionId === id(1)
              ? '[one](one.html) [missing](missing.html) /tmp/source.ts /tmp/x.png'
              : '[two](two.html)',
        },
      ]),
    ],
    codex: async () => ({ data: [] }),
  });
  await reader.list('claude', null);
  const service = createHistoryEvidenceService(reader);
  const one = await service.inspect('claude', id(1));
  const two = await service.inspect('claude', id(2));
  assert.deepEqual(
    one.documents.map((x) => [x.name, x.status]),
    [
      ['one.html', 'available'],
      ['missing.html', 'missing'],
    ],
  );
  assert.deepEqual(
    two.documents.map((x) => x.name),
    ['two.html'],
  );
  assert.equal(service.document(one.documents[0].id).path, join(folder, 'one.html'));
  assert.throws(() => service.document(join(folder, 'one.html')), /not registered/);
  assert.throws(() => service.document(one.documents[1].id), /not registered/);
  await assert.rejects(service.inspect('claude', id(3)), /목록/);
  const app = await service.inspectApp({
    id: 'app',
    provider: 'claude',
    workspacePath: folder,
    messages: [],
    runs: [{ id: 'run', text: '[two](two.html)' }],
    nativeSession: { id: id(1) },
  });
  assert.deepEqual(
    app.documents.map((x) => x.name),
    ['one.html', 'two.html', 'missing.html'],
  );
});
test('native tool identity, result and timestamps survive; missing time is null and skill success does not fabricate workflow duration', () => {
  const page = extractHistoryEvidence('claude', [
    message(
      'a',
      [
        {
          type: 'tool_use',
          id: 'native-call',
          name: 'Write',
          input: { file_path: 'visual/report.html' },
        },
      ],
      { timestamp: '2026-12-01T00:00:00Z' },
    ),
    message('b', [{ type: 'tool_result', tool_use_id: 'native-call', is_error: true }], {
      timestamp: '2026-12-01T00:00:03Z',
      type: 'user',
    }),
    message('c', [
      { type: 'tool_use', id: 'skill-call', name: 'Skill', input: { skill: 'dev-flow' } },
    ]),
  ]);
  assert.equal(page.documents[0].path, 'visual/report.html');
  const events = mergeHistoryEvents(page.events);
  assert.equal(events.length, 2);
  assert.equal(events[0].nativeId, 'native-call');
  assert.equal(events[0].phase, 'failed');
  assert.equal(events[0].nativeAt, '2026-12-01T00:00:00.000Z');
  assert.equal(events[0].endedAt, '2026-12-01T00:00:03.000Z');
  assert.equal(events[1].kind, 'skill');
  assert.equal(events[1].nativeAt, null);
  assert.equal(events[1].endedAt, null);
  assert.ok(!('duration' in events[1]));
  const codex = extractHistoryEvidence('codex', [
    {
      turnId: 'turn',
      item: {
        id: 'cmd',
        type: 'commandExecution',
        status: 'completed',
        command: 'open ./view.html',
      },
    },
  ]);
  assert.equal(codex.events[0].parentId, 'turn');
  assert.equal(codex.events[0].nativeAt, null);
  assert.equal(codex.events[0].phase, 'completed');
});
test('registered Claude raw records reveal precompaction evidence, while SDK conversation chain remains unchanged', async () => {
  let reads = 0;
  const reader = createHistoryReader({
    claudeList: async () => [info(1)],
    claudeInfo: async () => info(1),
    claudeMessages: async () => [message('current', [{ type: 'text', text: 'Compacted summary' }])],
    claudeEvidence: async () => {
      reads++;
      return [
        message('old', [
          { type: 'tool_use', id: 'write', name: 'Write', input: { file_path: 'old.html' } },
        ]),
      ];
    },
    codex: async () => ({ data: [] }),
  });
  await assert.rejects(reader.evidence('claude', id(1)), /목록/);
  assert.equal(reads, 0);
  await reader.list('claude', null);
  const evidence = await reader.evidence('claude', id(1));
  assert.equal(evidence.documents[0].path, 'old.html');
  assert.ok(evidence.notices.includes('native-transcript-all-records'));
  assert.equal((await reader.read('claude', id(1), null)).messages[0].id, 'current');
});
test('HTML reference extraction rejects remote URLs and data URLs, handles relative and encoded local links', () => {
  assert.deepEqual(
    htmlReferences(
      'https://example.com/no.html //example.com/no.html data:text/html,no.html [local](visual/report.html) file:///tmp/hello%20world.html ~/visuals/a.html',
      'm',
    ).map((x) => x.path),
    ['visual/report.html', '/tmp/hello world.html', '~/visuals/a.html'],
  );
});

test('structured paths preserve spaces, command secrets and read-result templates are omitted, and document limits are explicit', () => {
  const page = extractHistoryEvidence('claude', [
    message('space', [
      {
        type: 'tool_use',
        id: 'write',
        name: 'Write',
        input: { file_path: '/tmp/a project/visual/sample.html' },
      },
    ]),
    message('secret', [
      {
        type: 'tool_use',
        id: 'bash',
        name: 'Bash',
        input: { command: 'curl -H "Authorization: Bearer SYNTHETIC_TOKEN" https://example.com' },
      },
    ]),
    message('template', [
      { type: 'tool_result', tool_use_id: 'read', content: 'Use /tmp/example.html as a template' },
    ]),
    ...Array.from({ length: 300 }, (_, index) =>
      message(`doc${index}`, [
        {
          type: 'tool_use',
          id: `w${index}`,
          name: 'Write',
          input: { file_path: `/tmp/file${index}.html` },
        },
      ]),
    ),
  ]);
  assert.equal(page.documents[0].path, '/tmp/a project/visual/sample.html');
  assert.doesNotMatch(JSON.stringify(page.events), /SYNTHETIC_TOKEN|Authorization/);
  assert.equal(page.documents.length, 256);
  assert.ok(page.notices.includes('history-document-limit'));
  assert.ok(!page.documents.some((document) => document.path === '/tmp/example.html'));
  const long = extractHistoryEvidence(
    'claude',
    Array.from({ length: 10001 }, (_, index) =>
      message(`m${index}`, [
        { type: 'tool_use', id: `t${index}`, name: 'Bash', input: { command: 'ls' } },
      ]),
    ),
  );
  assert.equal(long.events.length, 10000);
  assert.ok(long.notices.includes('history-event-limit'));
  assert.equal(long.events[0].nativeId, 't1', 'the oldest event is the one dropped');
});

test('Bash and Codex command references include bare local relative HTML but reject remote URLs', () => {
  const claude = extractHistoryEvidence('claude', [
    message('bash', [
      {
        type: 'tool_use',
        id: 'call',
        name: 'Bash',
        input: { command: 'open visual/report.html https://example.com/no.html' },
      },
    ]),
  ]);
  const codex = extractHistoryEvidence('codex', [
    {
      turnId: 'turn',
      item: {
        id: 'cmd',
        type: 'commandExecution',
        command: 'open visual/report.html https://example.com/no.html',
        status: 'completed',
      },
    },
  ]);
  for (const page of [claude, codex])
    assert.deepEqual(
      page.documents.map((document) => document.path),
      ['visual/report.html'],
    );
});
test('Viewer opens the built document instead of a same-named unbuilt src fragment, labels lone fragments and disambiguates equal names', async () => {
  const root = join(folder, 'visuals');
  for (const dir of ['src', 'a', 'b']) await mkdir(join(root, dir), { recursive: true });
  await writeFile(
    join(root, 'src', 'design.html'),
    '<!--v\ntitle: x\n-->\n<section>fragment</section>',
  );
  await writeFile(join(root, 'design.html'), '<!DOCTYPE html><html><body>built</body></html>');
  await writeFile(join(root, 'src', 'draft.html'), '<section>no build yet</section>');
  await writeFile(join(root, 'a', 'same.html'), '<html></html>');
  await writeFile(join(root, 'b', 'same.html'), '<html></html>');
  const text = [
    ...['src/design.html', 'design.html', 'src/draft.html', 'a/same.html', 'b/same.html'].map(
      (path) => join(root, path),
    ),
    join(folder, 'elsewhere', 'design.html'),
    '`design.html`',
  ].join(' ');
  const reader = createHistoryReader({
    claudeList: async () => [info(9)],
    claudeInfo: async () => info(9),
    claudeMessages: async () => [message('m', [{ type: 'text', text }])],
    codex: async () => ({ data: [] }),
  });
  await reader.list('claude', null);
  const evidence = await createHistoryEvidenceService(reader).inspect('claude', id(9));
  assert.deepEqual(
    evidence.documents.map((x) => [x.name, x.path, x.isUnbuiltSource]),
    [
      ['visuals/design.html', join(root, 'design.html'), false],
      ['draft.html', join(root, 'src', 'draft.html'), true],
      ['a/same.html', join(root, 'a', 'same.html'), false],
      ['b/same.html', join(root, 'b', 'same.html'), false],
      ['elsewhere/design.html', join(folder, 'elsewhere', 'design.html'), false],
    ],
    'an absolute missing path stays listed; only the relative one resolved from the wrong folder is hidden',
  );
  assert.ok(evidence.notices.includes('history-document-misresolved'), evidence.notices.join());
});
test('Codex App Server item times and user requests become timeline evidence', () => {
  const page = extractHistoryEvidence('codex', [
    {
      turnId: 't1',
      startedAtMs: Date.parse('2026-12-01T10:00:00Z'),
      completedAtMs: Date.parse('2026-12-01T10:00:00Z'),
      item: { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'Fix the login' }] },
    },
    {
      turnId: 't1',
      startedAtMs: Date.parse('2026-12-01T10:00:05Z'),
      completedAtMs: Date.parse('2026-12-01T10:00:09Z'),
      item: { type: 'commandExecution', id: 'c1', status: 'completed', command: 'npm test' },
    },
    { turnId: 't1', item: { type: 'fileChange', id: 'f1', status: 'failed', changes: [] } },
  ]);
  assert.deepEqual(
    page.events.map((e) => [e.kind, e.label, e.phase, e.nativeAt, e.endedAt, e.detail]),
    [
      ['message', 'User message', 'unknown', '2026-12-01T10:00:00.000Z', null, 'Fix the login'],
      [
        'tool',
        'commandExecution',
        'completed',
        '2026-12-01T10:00:05.000Z',
        '2026-12-01T10:00:09.000Z',
        '',
      ],
      ['tool', 'fileChange', 'failed', null, null, ''],
    ],
  );
});
test('injected Claude rows do not become user requests, and out-of-range numeric times are not recorded', () => {
  const user = (uuid, text, extra = {}) =>
    message(uuid, [{ type: 'text', text }], { type: 'user', ...extra });
  const claude = extractHistoryEvidence('claude', [
    user('real', 'Add a login page'),
    user('skill', 'Base directory for this skill: /x', { isMeta: true }),
    user('summary', 'This session is being continued', { isCompactSummary: true }),
    user('sdk', 'Injected via SDK', { is_meta: true }),
  ]);
  assert.deepEqual(
    claude.events.filter((e) => e.kind === 'message').map((e) => e.detail),
    ['Add a login page'],
  );
  const codex = extractHistoryEvidence('codex', [
    { turnId: 't', startedAtMs: 9e15, item: { type: 'userMessage', id: 'u', content: [] } },
  ]);
  assert.deepEqual(
    codex.events.map((e) => [e.kind, e.nativeAt, e.detail]),
    [['message', null, '']],
    'a request without text still opens a range',
  );
});
