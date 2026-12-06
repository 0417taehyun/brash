import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

const output = await mkdtemp(join(tmpdir(), 'brash-resume-test-'));
await build({
  entryPoints: ['src/application/desktop-service.ts'],
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  outfile: join(output, 'service.mjs'),
});
const { DesktopService } = await import(join(output, 'service.mjs'));
test.after(() => rm(output, { recursive: true, force: true }));
const nativeId = '00000000-0000-4000-8000-000000000001';

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function settled(service) {
  for (let attempt = 0; attempt < 100; attempt++) {
    await new Promise((resolve) => setImmediate(resolve));
    if (!service.hasActiveRuns()) return;
  }
  throw new Error('Fixture run did not settle');
}
async function fixture(context) {
  const calls = [];
  const created = [];
  const events = [];
  const saved = [];
  const removed = [];
  let sequence = 0;
  const controls = {
    failSave: false,
    models: null,
    selectedSkill: null,
    source: {
      id: nativeId,
      provider: 'claude',
      title: 'Original title',
      projectPath: '/fixture/project',
      updatedAt: '2026-01-01T00:00:00.000Z',
      archived: false,
    },
    read: null,
    records: new Set(),
    run: async () => ({ status: 'completed', text: 'fixture output' }),
  };
  const service = new DesktopService('/fixture/storage', () => {}, {
    newId: () => `app-${++sequence}`,
    permissionDefault: async () => ({ mode: 'acceptEdits', repoBypass: false }),
    discoverProviders: async () =>
      ['claude', 'codex'].map((id) => ({ id, available: true, executable: `/fixture/${id}` })),
    models: {
      list: async (provider) =>
        controls.models
          ? controls.models(provider)
          : [
              {
                id: `${provider}-model`,
                label: provider,
                description: '',
                efforts: ['low', 'high'],
                defaultEffort: 'low',
              },
            ],
      close: async () => {},
    },
    skills: {
      list: async () => ({ skills: [], notices: [] }),
      resolve: (provider, cwd, id) => {
        if (
          controls.selectedSkill &&
          provider === 'claude' &&
          id === 'chosen' &&
          cwd.startsWith('/fixture/')
        )
          return controls.selectedSkill;
        throw new Error('Unknown skill');
      },
      close: async () => {},
    },
    history: {
      list: async () => ({ sessions: [], nextCursor: null, notices: [] }),
      read: async (...readArguments) => {
        if (controls.read) return controls.read(...readArguments);
        return { session: controls.source, messages: [], nextCursor: null, notices: [] };
      },
      bind: async (provider, id) => controls.records.has(`${provider}:${id}`),
      close: async () => {},
    },
    store: {
      load: () => [],
      save: (sessions) => {
        if (controls.failSave) throw new Error('fixture persistence failure');
        saved.push(structuredClone(sessions));
      },
      record: (sessionId, event) => events.push({ sessionId, ...event }),
    },
    workspace: {
      create: async (id, folder) => {
        created.push({ id, folder });
        return { path: folder ?? `/fixture/${id}`, title: 'Workspace' };
      },
      collectArtifacts: async () => [],
      reviewSnapshot: async () => ({
        path: '/fixture/snapshot',
        version: 'version',
        attachments: [],
      }),
      removeSnapshot: async (path) => removed.push(path),
      importAttachment: async () => {
        throw new Error('unused');
      },
      readArtifact: async () => {
        throw new Error('unused');
      },
    },
    runner: async (input) => {
      calls.push(input);
      return controls.run(input);
    },
  });
  await service.initialize();
  context.after(async () => {
    controls.failSave = false;
    await service.close();
  });
  return { service, controls, calls, created, saved, removed, events };
}

test('native binding prepares without execution, reuses the original binding and rejects concurrent preparation', async (context) => {
  const { service, controls, calls, created, saved } = await fixture(context);
  const gate = deferred();
  controls.read = async () => {
    await gate.promise;
    return { session: controls.source, messages: [], nextCursor: null, notices: [] };
  };
  const pending = service.resumeHistory('claude', nativeId);
  await assert.rejects(service.resumeHistory('claude', nativeId), /여는 중/);
  gate.resolve();
  const id = await pending;
  assert.equal(await service.resumeHistory('claude', nativeId), id);
  assert.equal(created.length, 1);
  assert.equal(service.sessions.length, 1);
  assert.deepEqual(service.sessions[0].nativeSession, { id: nativeId });
  assert.equal(service.sessions[0].title, 'Original title');
  assert.deepEqual(saved.at(-1)[0].nativeSession, { id: nativeId });
  assert.deepEqual(service.sessions[0].runs, []);
  assert.deepEqual(service.sessions[0].messages, []);
  assert.equal(calls.length, 0);
});

test('binding rejects missing or mismatched history metadata and rolls back failed persistence', async (context) => {
  const { service, controls, calls, created } = await fixture(context);
  controls.source = { ...controls.source, projectPath: null };
  await assert.rejects(service.resumeHistory('claude', nativeId), /프로젝트 경로/);
  controls.source = { ...controls.source, provider: 'codex', projectPath: '/fixture/project' };
  await assert.rejects(service.resumeHistory('claude', nativeId), /원래 세션/);
  assert.equal(created.length, 0);
  controls.source = { ...controls.source, provider: 'claude' };
  controls.failSave = true;
  await assert.rejects(service.resumeHistory('claude', nativeId), /persistence failure/);
  assert.equal(service.sessions.length, 0);
  assert.equal(calls.length, 0);
  controls.failSave = false;
  await service.resumeHistory('claude', nativeId);
  assert.equal(service.sessions.length, 1, 'failed preparation releases the binding guard');
});

test('native send supplies the original id and only new user context, with separate review context', async (context) => {
  const { service, controls, calls, events, removed } = await fixture(context);
  const id = await service.resumeHistory('claude', nativeId);
  controls.run = async () => ({ status: 'completed', text: 'OLD_NATIVE_REPLY' });
  service.send({ sessionId: id, text: 'OLD_NATIVE_REQUEST', attachmentIds: [] });
  await settled(service);
  controls.run = async () => ({ status: 'completed', text: 'EXTERNAL_REVIEW' });
  await service.review(id);
  await settled(service);
  assert.equal(calls[1].provider, 'codex');
  assert.equal(calls[1].resumeSessionId, undefined);
  assert.equal(calls[1].cwd, '/fixture/snapshot');
  assert.equal(calls[1].readOnly, true);
  assert.deepEqual(removed, ['/fixture/snapshot']);
  service.send({ sessionId: id, text: 'NEW_REQUEST', attachmentIds: [] });
  await settled(service);
  assert.equal(calls[2].resumeSessionId, nativeId);
  assert.equal(calls[2].prompt, 'NEW_REQUEST', 'the CLI records only what the user wrote');
  assert.match(calls[2].instructions, /EXTERNAL_REVIEW/);
  assert.doesNotMatch(calls[2].instructions, /OLD_NATIVE_REQUEST|OLD_NATIVE_REPLY/);
  assert.equal(service.sessions[0].title, 'Original title');
  assert.deepEqual(
    events.filter((event) => event.type === 'run.started').map((event) => event.nativeSessionId),
    [nativeId, null, nativeId],
  );
});

test('native concurrency excludes duplicate ids across workspace aliases but runs other conversations in the same project', async (context) => {
  const { service, controls, calls } = await fixture(context);
  const original = await service.resumeHistory('claude', nativeId);
  const alias = await service.create('claude', '/fixture/alias', { id: nativeId, title: 'Alias' });
  const sameWorkspace = await service.create('codex', '/fixture/project');
  const independent = await service.create('codex', '/fixture/other', {
    id: nativeId,
    title: 'Other Provider',
  });
  const gate = deferred();
  controls.run = async () => {
    await gate.promise;
    return { status: 'completed', text: 'done' };
  };
  try {
    service.send({ sessionId: original, text: 'start', attachmentIds: [] });
    assert.throws(
      () => service.send({ sessionId: alias, text: 'duplicate', attachmentIds: [] }),
      /실행 중/,
    );
    assert.throws(
      () => service.send({ sessionId: original, text: 'second turn', attachmentIds: [] }),
      /실행 중/,
      'one conversation never takes two turns at once',
    );
    service.send({ sessionId: sameWorkspace, text: 'same workspace', attachmentIds: [] });
    service.send({ sessionId: independent, text: 'independent', attachmentIds: [] });
    assert.equal(calls.length, 3);
  } finally {
    gate.resolve();
    await settled(service);
  }
});

test('a reviewer diagram follow-up cannot reuse the owner Providers native session', async (context) => {
  const { service, controls, calls } = await fixture(context);
  const id = await service.resumeHistory('claude', nativeId);
  service.send({ sessionId: id, text: 'implement', attachmentIds: [] });
  await settled(service);
  const diagram = {
    version: '1.0',
    createSurface: {
      surfaceId: 'review',
      catalogId: 'urn:brash:a2ui:explanation:1',
      components: [
        { id: 'root', component: 'Column', children: ['flow'] },
        {
          id: 'flow',
          component: 'FlowDiagram',
          title: 'Review',
          edges: [],
          nodes: [
            {
              id: 'node',
              label: 'Finding',
              detail: 'Fixture finding details',
              action: {
                event: {
                  name: 'explain_node',
                  context: { nodeId: 'node' },
                  userMessage: 'Explain finding',
                },
              },
            },
          ],
        },
      ],
    },
  };
  controls.run = async () => ({
    status: 'completed',
    text: `\`\`\`a2ui\n${JSON.stringify(diagram)}\n\`\`\``,
  });
  await service.review(id);
  await settled(service);
  service.send({
    sessionId: id,
    text: 'untrusted replacement',
    attachmentIds: [],
    a2ui: {
      runId: service.sessions[0].runs.at(-1).id,
      surfaceId: 'review',
      componentId: 'flow',
      itemId: 'node',
    },
  });
  await settled(service);
  assert.equal(calls[2].provider, 'codex');
  assert.equal(calls[2].resumeSessionId, undefined);
  assert.equal(calls[2].explanationOnly, true);
  assert.equal(calls[2].readOnly, true);
  assert.match(calls[2].prompt, /Explain finding/);
  assert.doesNotMatch(calls[2].prompt, /untrusted replacement/);
});

test('composer validates provider-scoped model and effort and persists the actual selection', async (context) => {
  const { service, calls } = await fixture(context);
  const id = await service.create('claude');
  await service.composerOptions('codex', id);
  assert.throws(
    () =>
      service.send({
        sessionId: id,
        text: 'hello',
        attachmentIds: [],
        provider: 'codex',
        model: 'claude-model',
      }),
    /모델/,
  );
  assert.throws(
    () =>
      service.send({
        sessionId: id,
        text: 'hello',
        attachmentIds: [],
        provider: 'codex',
        model: 'codex-model',
        effort: 'ultra',
      }),
    /effort/,
  );
  service.send({
    sessionId: id,
    text: 'hello',
    attachmentIds: [],
    provider: 'codex',
    model: 'codex-model',
    effort: 'high',
  });
  await settled(service);
  assert.equal(calls[0].provider, 'codex');
  assert.equal(calls[0].model, 'codex-model');
  assert.equal(calls[0].effort, 'high');
  assert.equal(service.sessions[0].provider, 'codex');
  assert.equal(service.sessions[0].runs[0].model, 'codex-model');
});

test('native composer rejects provider switching and failed persistence rolls back unbound provider', async (context) => {
  const { service, controls, calls } = await fixture(context);
  const native = await service.resumeHistory('claude', nativeId);
  assert.throws(
    () => service.send({ sessionId: native, text: 'hello', attachmentIds: [], provider: 'codex' }),
    /원래/,
  );
  const fresh = await service.create('claude');
  controls.failSave = true;
  assert.throws(
    () => service.send({ sessionId: fresh, text: 'hello', attachmentIds: [], provider: 'codex' }),
    /persistence/,
  );
  assert.equal(service.sessions.find((session) => session.id === fresh).provider, 'claude');
  assert.equal(calls.length, 0);
});

test('a late old catalog response cannot invalidate a newer model selection', async (context) => {
  const { service, controls, calls } = await fixture(context);
  const id = await service.create('claude');
  const old = deferred();
  let count = 0;
  controls.models = async () =>
    ++count === 1
      ? old.promise
      : [{ id: 'new-model', label: 'New', description: '', efforts: [], defaultEffort: null }];
  const first = service.composerOptions('claude', id);
  await service.composerOptions('claude', id);
  old.resolve([]);
  await first;
  service.send({ sessionId: id, text: 'hello', attachmentIds: [], model: 'new-model' });
  await settled(service);
  assert.equal(calls[0].model, 'new-model');
});

test('skill selection resolves in the host and rejects mismatched or unknown slash commands', async (context) => {
  const { service, controls, calls, saved } = await fixture(context);
  const id = await service.create('claude');
  controls.selectedSkill = { name: 'review-fixture', path: '/trusted/SKILL.md' };
  assert.throws(
    () =>
      service.send({ sessionId: id, text: '/other review', attachmentIds: [], skillId: 'chosen' }),
    /일치/,
  );
  assert.throws(
    () =>
      service.send({
        sessionId: id,
        text: '/review-fixture',
        attachmentIds: [],
        skillId: '/forged/SKILL.md',
      }),
    /Unknown/,
  );
  service.send({
    sessionId: id,
    text: '/review-fixture compare files',
    attachmentIds: [],
    skillId: 'chosen',
  });
  await settled(service);
  assert.deepEqual(calls[0].selectedSkill, {
    ...controls.selectedSkill,
    arguments: 'compare files',
  });
  assert.equal(service.sessions[0].runs[0].skillId, 'chosen');
  assert.equal(JSON.stringify(saved).includes('/trusted/SKILL.md'), false);
});

test('typed Claude commands run natively and permission modes reach only Claude runs', async (context) => {
  const { service, calls } = await fixture(context);
  const id = await service.create('claude');
  assert.equal((await service.composerOptions('claude', id)).permissionMode, 'acceptEdits');
  assert.equal((await service.composerOptions('codex', id)).permissionMode, null);
  service.send({
    sessionId: id,
    text: '/compact keep the plan',
    attachmentIds: [],
    permissionMode: 'plan',
  });
  await settled(service);
  assert.deepEqual(calls[0].selectedSkill, { name: 'compact', arguments: 'keep the plan' });
  assert.equal(calls[0].permissionMode, 'plan');
  assert.equal(service.sessions[0].runs[0].permissionMode, 'plan');
  assert.equal(calls[0].readOnly, false);
  service.send({ sessionId: id, text: '/Users/me/notes.md 읽어줘', attachmentIds: [] });
  await settled(service);
  assert.equal(calls[1].selectedSkill, undefined);
  assert.equal(calls[1].permissionMode, undefined, 'no choice: the runner reads the settings');
  const choiceCardReplyKeepingModeAndNeverRunAsCommand = {
    sessionId: id,
    text: '/deploy prod',
    attachmentIds: [],
    permissionMode: 'plan',
    fromCard: true,
  };
  service.send(choiceCardReplyKeepingModeAndNeverRunAsCommand);
  await settled(service);
  assert.equal(calls[2].selectedSkill, undefined);
  assert.equal(calls[2].permissionMode, 'plan');
  assert.equal(calls[2].prompt, '/deploy prod');
  const codex = await service.create('codex');
  assert.throws(
    () =>
      service.send({ sessionId: codex, text: 'hello', attachmentIds: [], permissionMode: 'plan' }),
    /config\.toml/,
  );
  service.send({ sessionId: codex, text: '/review-fixture now', attachmentIds: [] });
  await settled(service);
  assert.equal(calls[3].provider, 'codex');
  assert.equal(calls[3].selectedSkill, undefined);
  assert.equal(calls[3].prompt, '/review-fixture now');
});

test('Provider handoff prepares editable excerpts without execution and preserves the native source', async (context) => {
  const { service, controls, calls } = await fixture(context);
  controls.read = async () => ({
    session: controls.source,
    messages: [
      { id: 's', role: 'user', text: 'COMPACT_SUMMARY', isCompactSummary: true },
      { id: 'u', role: 'user', text: 'ORIGINAL_GOAL' },
      { id: 'secret', role: 'notice', text: 'PRIVATE_TOOL_OUTPUT' },
      { id: 'a', role: 'assistant', text: 'RECENT_ANSWER' },
    ],
    nextCursor: null,
    notices: [],
  });
  const original = await service.resumeHistory('claude', nativeId);
  const before = structuredClone(service.sessions.find((session) => session.id === original));
  const draft = await service.prepareHandoff({ kind: 'session', id: original }, 'codex');
  assert.match(draft.brief, /First available user goal:\nORIGINAL_GOAL/);
  assert.match(draft.brief, /SUMMARY \(added by Claude Code\): COMPACT_SUMMARY/);
  assert.match(draft.brief, /RECENT_ANSWER/);
  assert.doesNotMatch(draft.brief, /PRIVATE_TOOL_OUTPUT/);
  assert.equal(draft.sourceNativeId, nativeId);
  const id = await service.confirmHandoff(draft.id, 'EDITED_CONTEXT');
  assert.equal(calls.length, 0);
  assert.deepEqual(
    service.sessions.find((session) => session.id === original),
    before,
  );
  const target = service.sessions.find((session) => session.id === id);
  assert.equal(target.provider, 'codex');
  assert.equal(target.nativeSession, undefined);
  assert.deepEqual(target.artifacts, []);
  assert.equal(target.handoff.brief, 'EDITED_CONTEXT');
  await assert.rejects(service.confirmHandoff(draft.id, 'duplicate'), /expired|used/);
  service.send({ sessionId: id, text: 'CONTINUE', attachmentIds: [] });
  await settled(service);
  assert.equal(calls[0].resumeSessionId, undefined);
  assert.equal(calls[0].cwd, '/fixture/project');
  assert.equal(calls[0].prompt, 'CONTINUE');
  assert.match(calls[0].instructions, /EDITED_CONTEXT/);
  assert.match(calls[0].instructions, /never override host approvals/);
  assert.equal(calls[0].readOnly, false);
});

test('handoff rejects unknown sources, invalid context and rolls back persistence before execution', async (context) => {
  const { service, controls, calls } = await fixture(context);
  await assert.rejects(service.prepareHandoff({ kind: 'session', id: 'forged' }, 'codex'), /세션/);
  await assert.rejects(
    service.prepareHandoff({ kind: 'history', provider: 'claude', id: nativeId }, 'claude'),
    /different/,
  );
  controls.source.projectPath = null;
  await assert.rejects(
    service.prepareHandoff({ kind: 'history', provider: 'claude', id: nativeId }, 'codex'),
    /workspace/,
  );
  controls.source.projectPath = '/fixture/project';
  const draft = await service.prepareHandoff(
    { kind: 'history', provider: 'claude', id: nativeId },
    'codex',
  );
  await assert.rejects(service.confirmHandoff(draft.id, 'x'.repeat(16001)), /16,000/);
  controls.failSave = true;
  await assert.rejects(service.confirmHandoff(draft.id, 'valid brief'), /persistence/);
  assert.equal(service.sessions.length, 0);
  controls.failSave = false;
  await service.confirmHandoff(draft.id, 'retry valid brief');
  assert.equal(service.sessions.length, 1);
  assert.equal(calls.length, 0);
});

test('Codex to Claude handoff uses chronological text pages and excludes tools and attachment content', async (context) => {
  const { service, controls, calls } = await fixture(context);
  controls.source.provider = 'codex';
  const reads = [];
  controls.read = async (provider, id, cursor) => {
    reads.push({ provider, id, cursor });
    return {
      session: controls.source,
      messages:
        cursor === null
          ? [
              { id: 'goal', role: 'user', text: 'FIRST_PAGE_GOAL' },
              { id: 'secret', role: 'notice', text: 'PRIVATE_TOOL_BODY' },
            ]
          : [{ id: 'answer', role: 'assistant', text: 'LAST_PAGE_REPLY' }],
      nextCursor: cursor === null ? 'next-page' : null,
      notices: [],
    };
  };
  const draft = await service.prepareHandoff(
    { kind: 'history', provider: 'codex', id: nativeId },
    'claude',
  );
  assert.equal(reads.length, 2);
  assert.match(draft.brief, /FIRST_PAGE_GOAL/);
  assert.match(draft.brief, /LAST_PAGE_REPLY/);
  assert.doesNotMatch(draft.brief, /PRIVATE_TOOL_BODY/);
  const id = await service.confirmHandoff(draft.id, draft.brief);
  service.send({ sessionId: id, text: 'Continue', attachmentIds: [] });
  await settled(service);
  assert.equal(calls[0].provider, 'claude');
  assert.equal(calls[0].resumeSessionId, undefined);
  assert.deepEqual(calls[0].attachments, []);
});

test('handoff bounded history is explicit and the transferred conversation runs beside its source', async (context) => {
  const { service, controls, calls } = await fixture(context);
  controls.read = async () => ({
    session: controls.source,
    messages: [{ id: 'u', role: 'user', text: 'x'.repeat(30000) }],
    nextCursor: 'still-more',
    notices: [],
  });
  const source = await service.create('claude', '/fixture/project');
  const draft = await service.prepareHandoff(
    { kind: 'history', provider: 'claude', id: nativeId },
    'codex',
  );
  assert.ok(draft.brief.length <= 16000);
  assert.ok(draft.limitations.some((text) => text.includes('may not be the latest')));
  const id = await service.confirmHandoff(draft.id, draft.brief);
  const gate = deferred();
  controls.run = async () => {
    await gate.promise;
    return { status: 'completed', text: 'done' };
  };
  try {
    service.send({ sessionId: source, text: 'start', attachmentIds: [] });
    service.send({ sessionId: id, text: 'same project', attachmentIds: [] });
    assert.equal(calls.length, 2);
  } finally {
    gate.resolve();
    await settled(service);
  }
});

test('a new conversation binds the CLI session its failed or cancelled first run created, once the record exists', async (context) => {
  const { service, controls, calls } = await fixture(context);
  const sessionOf = (id) => service.sessions.find((session) => session.id === id);
  const runOnce = async (folder, record, run) => {
    const id = await service.create('claude', folder);
    const created = `00000000-0000-4000-8000-00000000000${calls.length + 2}`;
    if (record) controls.records.add(`claude:${created}`);
    controls.run = async (input) => {
      input.onEvent({ type: 'session', id: created });
      return run();
    };
    service.send({ sessionId: id, text: 'first', attachmentIds: [] });
    await settled(service);
    return { id, created };
  };
  const failed = await runOnce('/fixture/failed', true, () => {
    throw new Error('provider failed after the session started');
  });
  assert.deepEqual(sessionOf(failed.id).nativeSession, { id: failed.created });
  assert.equal(
    sessionOf(failed.id).runs[0].status,
    'failed',
    'binding does not turn a failure into success',
  );
  const cancelled = await runOnce('/fixture/cancelled', true, () => ({
    status: 'cancelled',
    text: '',
  }));
  assert.deepEqual(sessionOf(cancelled.id).nativeSession, { id: cancelled.created });
  assert.equal(sessionOf(cancelled.id).runs[0].status, 'cancelled');
  const namedButNeverRecorded = await runOnce('/fixture/unsaved', false, () => {
    throw new Error('provider failed before saving');
  });
  assert.equal(sessionOf(namedButNeverRecorded.id).nativeSession, undefined);
  controls.run = async () => ({ status: 'completed', text: 'continued' });
  service.send({ sessionId: failed.id, text: 'again', attachmentIds: [] });
  await settled(service);
  assert.equal(
    calls.at(-1).resumeSessionId,
    failed.created,
    'the next send continues that session',
  );
});

test('a new conversation opens in a known project, keeps one unsent conversation per project and needs a path', async (context) => {
  const { service, controls, created } = await fixture(context);
  const fromHistory = { kind: 'history', provider: 'claude', id: nativeId };
  const first = await service.newConversation('codex', fromHistory);
  assert.deepEqual(created.at(-1), { id: first, folder: '/fixture/project' });
  assert.equal(service.sessions.find((session) => session.id === first).provider, 'codex');
  assert.equal(
    await service.newConversation('claude', { kind: 'session', id: first }),
    first,
    'an unsent conversation in the same project is reused',
  );
  assert.equal(created.length, 1);
  service.send({ sessionId: first, text: 'first', attachmentIds: [] });
  await settled(service);
  const second = await service.newConversation('claude', { kind: 'session', id: first });
  assert.notEqual(second, first, 'once sent, the next one is new');
  assert.equal(created.at(-1).folder, '/fixture/project');
  await assert.rejects(service.newConversation('claude', { kind: 'session', id: 'missing' }));
  controls.source = { ...controls.source, projectPath: null };
  await assert.rejects(service.newConversation('claude', fromHistory), /프로젝트 경로/);
  await assert.rejects(service.newConversation('claude', { kind: 'folder', path: '/etc' }));
});
