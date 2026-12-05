import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

async function fixture(mode, run) {
  const dir = await mkdtemp(path.join(tmpdir(), 'brash-provider-test-'));
  try {
    const bundle = path.join(dir, 'codex.mjs');
    await build({
      entryPoints: ['src/adapters/providers/codex.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundle,
    });
    const executable = path.join(dir, 'codex');
    await writeFile(executable, `#!${process.execPath}\n${fakeServer(mode)}`);
    await chmod(executable, 0o700);
    const { runCodex } = await import(pathToFileURL(bundle).href);
    await writeFile(path.join(dir, 'index.html'), '<h1>Review fixture</h1>');
    await run({ dir, executable, runCodex });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
function fakeServer(mode) {
  return `
const fs=require('node:fs');const readline=require('node:readline');
if(process.argv[2]==='mcp'){console.log('[]');process.exit(0)}
if(process.argv[4]==='version'){process.stderr.write('Error: failed to connect\\n');process.exit(1)}
fs.writeFileSync('argv.json',JSON.stringify(process.argv.slice(2)));
const send=o=>process.stdout.write(JSON.stringify(o)+'\\n');
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
if(m.method)fs.appendFileSync('methods.txt',m.method+'\\n');
if(m.method==='initialize')send({id:m.id,result:{}});
if(m.method==='thread/resume'){fs.writeFileSync('policy.json',JSON.stringify(m.params));send({id:m.id,result:{thread:{id:${mode === 'resume-wrong' ? '"wrong-id"' : 'm.params.threadId'},cwd:m.params.cwd}}})}
if(m.method==='thread/start'){fs.writeFileSync('policy.json',JSON.stringify(m.params));send({id:m.id,result:{thread:{id:'t'}}})}
if(m.method==='turn/start'){fs.writeFileSync('turn.json',JSON.stringify(m.params));send({id:m.id,result:{turn:{id:'u'}}});
${mode === 'invalid' ? "process.stdout.write('not json\\n');" : mode === 'file-details' ? "send({method:'item/started',params:{item:{id:'patch-1',type:'fileChange',status:'inProgress',changes:[{path:'index.html',kind:{type:'update'},diff:'-old title\\n+new title'}]}}});send({id:99,method:'item/fileChange/requestApproval',params:{itemId:'patch-1'}});" : mode === 'file-missing' ? "send({id:99,method:'item/fileChange/requestApproval',params:{itemId:'unknown'}});" : mode === 'approval' ? "send({id:99,method:'item/fileChange/requestApproval',params:{reason:'write request'}});" : mode === 'permissions' ? "send({id:99,method:'item/permissions/requestApproval',params:{reason:'needs network',permissions:{network:{enabled:true}}}});" : mode === 'elicitation' ? "send({id:99,method:'mcpServer/elicitation/request',params:{serverName:'docs',threadId:'t',mode:'form',message:'Allow docs search?',requestedSchema:{type:'object',properties:{}}}});" : mode === 'cancel' ? "send({method:'item/agentMessage/delta',params:{itemId:'a',delta:'waiting'}});" : "send({id:99,method:'item/tool/requestUserInput',params:{questions:[{id:'q1',question:'Choose',options:[{label:'Alpha'},{label:'Beta'}]}]}});"}}
if(m.id===99&&!m.method){fs.writeFileSync('answer.json',JSON.stringify(m.result));send({method:'item/agentMessage/delta',params:{itemId:'a',delta:'done'}});send({method:'item/completed',params:{item:{id:'a',type:'agentMessage',text:'done'}}});send({method:'thread/tokenUsage/updated',params:{tokenUsage:{total:{inputTokens:12,outputTokens:2}}}});send({method:'turn/completed',params:{turn:{status:'completed'}}})}
if(m.method==='turn/interrupt'){send({id:m.id,result:{}});send({method:'turn/completed',params:{turn:{status:'interrupted'}}})}
});`;
}
function input(executable, cwd, overrides = {}) {
  return {
    provider: 'codex',
    executable,
    cwd,
    prompt: 'fixture',
    attachments: [],
    readOnly: false,
    permissionMode: 'default',
    signal: new AbortController().signal,
    onEvent: () => {},
    interact: () => {
      throw new Error('Unexpected interaction');
    },
    ...overrides,
  };
}

test('read-only reviewer denies writes without exposing approval UI and reports real counters', async () =>
  fixture('approval', async ({ dir, executable, runCodex }) => {
    const events = [];
    const result = await runCodex(
      input(executable, dir, { readOnly: true, onEvent: (event) => events.push(event) }),
    );
    const { readFile } = await import('node:fs/promises');
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'answer.json'), 'utf8')), {
      decision: 'decline',
    });
    const policy = JSON.parse(await readFile(path.join(dir, 'policy.json'), 'utf8'));
    assert.equal(policy.sandbox, 'read-only');
    assert.equal(policy.approvalPolicy, 'never');
    assert.deepEqual(policy.environments, []);
    const argv = JSON.parse(await readFile(path.join(dir, 'argv.json'), 'utf8'));
    assert.ok(argv.includes('features.hooks=false'));
    const turn = JSON.parse(await readFile(path.join(dir, 'turn.json'), 'utf8'));
    assert.ok(turn.input[0].text.includes('<h1>Review fixture</h1>'));
    assert.deepEqual(result, { status: 'completed', text: 'done' });
    assert.ok(events.some((e) => e.type === 'usage' && e.usage.inputTokens === 12));
  }));
test('native question preserves ids and sends user-selected answers', async () =>
  fixture('question', async ({ dir, executable, runCodex }) => {
    await runCodex(
      input(executable, dir, {
        interact: async (request) => {
          assert.equal(request.questions[0].id, 'q1');
          return { requestId: request.id, answers: { q1: ['Beta'] } };
        },
      }),
    );
    const { readFile } = await import('node:fs/promises');
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'answer.json'), 'utf8')), {
      answers: { q1: { answers: ['Beta'] } },
    });
  }));
test('Codex implementation runs leave sandbox, approvals, MCP and hooks to the user config', async () =>
  fixture('question', async ({ dir, executable, runCodex }) => {
    await runCodex(
      input(executable, dir, {
        interact: async (request) => ({ requestId: request.id, answers: { q1: ['Alpha'] } }),
      }),
    );
    const policy = JSON.parse(await readFile(path.join(dir, 'policy.json'), 'utf8'));
    for (const key of ['sandbox', 'approvalPolicy', 'developerInstructions', 'config'])
      assert.equal(policy[key], undefined, key);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'argv.json'), 'utf8')), [
      'app-server',
      '--stdio',
    ]);
  }));
for (const [mode, expected] of [
  ['permissions', { permissions: { network: { enabled: true } }, scope: 'turn' }],
  ['elicitation', { action: 'accept', content: {} }],
])
  test(`Codex ${mode} request reaches the host approval`, async () =>
    fixture(mode, async ({ dir, executable, runCodex }) => {
      const details = [];
      await runCodex(
        input(executable, dir, {
          interact: async (request) => {
            details.push(request.detail);
            return { requestId: request.id, decision: 'allow' };
          },
        }),
      );
      assert.match(details.join(), /needs network|Allow docs search/);
      assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'answer.json'), 'utf8')), expected);
    }));
test('explanation-only action runs in an empty workspace without reading a snapshot and declines writes', async () =>
  fixture('approval', async ({ dir, executable, runCodex }) => {
    const empty = path.join(dir, 'empty');
    await mkdir(empty);
    const result = await runCodex(
      input(executable, empty, { readOnly: true, explanationOnly: true }),
    );
    assert.equal(result.status, 'completed');
    const policy = JSON.parse(await readFile(path.join(empty, 'policy.json'), 'utf8'));
    assert.equal(policy.sandbox, 'read-only');
    assert.deepEqual(policy.environments, []);
    assert.match(policy.developerInstructions, /Explain/);
    const turn = JSON.parse(await readFile(path.join(empty, 'turn.json'), 'utf8'));
    assert.equal(turn.input[0].text, 'fixture');
    assert.deepEqual(JSON.parse(await readFile(path.join(empty, 'answer.json'), 'utf8')), {
      decision: 'decline',
    });
  }));
test('Claude explanation mode exposes no tools and denies every tool callback', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'brash-claude-explanation-'));
  try {
    const bundle = path.join(dir, 'claude.mjs');
    await build({
      entryPoints: ['src/adapters/providers/claude.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundle,
      plugins: [
        {
          name: 'offline-claude-sdk',
          setup(build) {
            build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
              path: 'sdk',
              namespace: 'fixture',
            }));
            build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
              contents: `
                import assert from 'node:assert/strict';
                export function query({options}) {
                  assert.deepEqual(options.tools, []);
                  return {
                    async *[Symbol.asyncIterator]() {
                      for (const name of ['Read', 'Write', 'Bash', 'AskUserQuestion', 'mcp__arbitrary']) {
                        const result = await options.canUseTool(name, {}, {signal: new AbortController().signal});
                        assert.equal(result.behavior, 'deny', name);
                      }
                      yield {type: 'result', subtype: 'success', usage: {}, result: 'Explanation'};
                    },
                    close() {},
                    async interrupt() {},
                  };
                }
              `,
            }));
          },
        },
      ],
    });
    const { runClaude } = await import(pathToFileURL(bundle).href);
    const result = await runClaude(
      input('/not-executed', dir, {
        provider: 'claude',
        readOnly: true,
        explanationOnly: true,
      }),
    );
    assert.deepEqual(result, { status: 'completed', text: 'Explanation' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('invalid protocol never becomes a successful run', async () =>
  fixture('invalid', async ({ dir, executable, runCodex }) => {
    await assert.rejects(runCodex(input(executable, dir)), /invalid JSON/);
  }));
test('cancel requests turn interruption and returns cancelled rather than completed', async () =>
  fixture('cancel', async ({ dir, executable, runCodex }) => {
    const controller = new AbortController();
    const result = await runCodex(
      input(executable, dir, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'replaceText') controller.abort();
        },
      }),
    );
    assert.equal(result.status, 'cancelled');
  }));

test('review snapshot refuses symlinks before starting the provider', async () =>
  fixture('approval', async ({ dir, executable, runCodex }) => {
    const { symlink } = await import('node:fs/promises');
    await symlink('/etc/hosts', path.join(dir, 'escape.txt'));
    await assert.rejects(runCodex(input(executable, dir, { readOnly: true })), /symlink/);
  }));

test('file change approval names the exact item paths and diff before accepting', async () =>
  fixture('file-details', async ({ dir, executable, runCodex }) => {
    let shown = false;
    await runCodex(
      input(executable, dir, {
        interact: async (request) => {
          assert.equal(request.kind, 'approval');
          assert.match(request.detail, /index\.html/);
          assert.match(request.detail, /-old title/);
          assert.match(request.detail, /\+new title/);
          shown = true;
          return { requestId: request.id, decision: 'allow' };
        },
      }),
    );
    assert.equal(shown, true);
    const { readFile } = await import('node:fs/promises');
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'answer.json'), 'utf8')), {
      decision: 'accept',
    });
  }));
test('file change approval fails closed when its item changes are unavailable', async () =>
  fixture('file-missing', async ({ dir, executable, runCodex }) => {
    let prompted = false;
    await assert.rejects(
      runCodex(
        input(executable, dir, {
          interact: async (request) => {
            prompted = true;
            return { requestId: request.id, decision: 'allow' };
          },
        }),
      ),
      /변경 내용을 확인할 수 없어/,
    );
    assert.equal(prompted, false);
  }));

const nativeId = '00000000-0000-4000-8000-000000000001';
test('Codex native resume uses stored identity and retains explanation capability limits', async () =>
  fixture('resume', async ({ dir, executable, runCodex }) => {
    await runCodex(
      input(executable, dir, {
        resumeSessionId: nativeId,
        model: 'runtime-selected-model',
        effort: 'ultra',
        readOnly: true,
        explanationOnly: true,
        interact: async (request) => ({ requestId: request.id, answers: { q1: ['Alpha'] } }),
      }),
    );
    const methods = await readFile(path.join(dir, 'methods.txt'), 'utf8');
    assert.match(methods, /thread\/resume/);
    assert.doesNotMatch(methods, /thread\/start/);
    const policy = JSON.parse(await readFile(path.join(dir, 'policy.json'), 'utf8'));
    assert.equal(policy.threadId, nativeId);
    assert.equal(policy.model, 'runtime-selected-model');
    assert.equal(policy.cwd, dir);
    assert.equal(policy.sandbox, 'read-only');
    assert.equal(policy.approvalPolicy, 'never');
    assert.equal(policy.ephemeral, undefined);
    assert.equal(policy.environments, undefined);
    const turn = JSON.parse(await readFile(path.join(dir, 'turn.json'), 'utf8'));
    assert.equal(turn.threadId, nativeId);
    assert.equal(turn.model, 'runtime-selected-model');
    assert.equal(turn.effort, 'ultra');
    assert.deepEqual(turn.environments, []);
  }));
test('Codex resume identity mismatch fails before starting a turn', async () =>
  fixture('resume-wrong', async ({ dir, executable, runCodex }) => {
    await assert.rejects(
      runCodex(input(executable, dir, { resumeSessionId: nativeId })),
      /identity|세션/,
    );
    assert.doesNotMatch(await readFile(path.join(dir, 'methods.txt'), 'utf8'), /turn\/start/);
  }));

test('Claude native resume preserves session identity and persistence without a silent fork', async (t) => {
  for (const mismatch of [false, true])
    await t.test(mismatch ? 'identity mismatch' : 'same native session', async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'brash-claude-resume-'));
      try {
        const bundle = path.join(dir, 'claude.mjs');
        await build({
          entryPoints: ['src/adapters/providers/claude.ts'],
          bundle: true,
          platform: 'node',
          format: 'esm',
          outfile: bundle,
          plugins: [
            {
              name: 'native-resume-sdk-fixture',
              setup(build) {
                build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
                  path: 'sdk',
                  namespace: 'fixture',
                }));
                build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
                  contents: `
            import assert from 'node:assert/strict';
            export function query({options}) {
              assert.equal(options.resume, '${nativeId}');
              assert.equal(options.model, 'runtime-selected-model');
              assert.equal(options.effort, 'max');
              assert.equal(options.persistSession, true);
              assert.equal(options.forkSession, false);
              assert.equal(options.cwd, ${JSON.stringify(dir)});
              return {
                async *[Symbol.asyncIterator]() {
                  const before = await options.canUseTool('Read', {}, {signal: new AbortController().signal});
                  assert.equal(before.behavior, 'deny');
                  yield {type:'system',subtype:'init',session_id:'${nativeId}'};
                  const write = await options.canUseTool('Write', {file_path:'fixture.txt'}, {signal: new AbortController().signal});
                  assert.equal(write.behavior, 'deny');
                  yield {type:'result',subtype:'success',session_id:'${mismatch ? 'wrong-id' : nativeId}',usage:{},result:'Native response'};
                }, close() {}, async interrupt() {},
              };
            }
          `,
                }));
              },
            },
          ],
        });
        const { runClaude } = await import(pathToFileURL(bundle).href);
        let asked = false;
        const run = runClaude(
          input('/not-executed', dir, {
            provider: 'claude',
            resumeSessionId: nativeId,
            model: 'runtime-selected-model',
            effort: 'max',
            interact: async (request) => {
              asked = true;
              assert.match(request.detail, /fixture.txt/);
              return { requestId: request.id, decision: 'deny' };
            },
          }),
        );
        if (mismatch) await assert.rejects(run, /identity mismatch/);
        else assert.deepEqual(await run, { status: 'completed', text: 'Native response' });
        assert.equal(asked, true);
        await assert.rejects(
          runClaude(input('/not-executed', dir, { provider: 'claude', effort: 'unsupported' })),
          /Unsupported Claude effort/,
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
});

async function recordingClaude(dir) {
  const bundle = path.join(dir, 'claude-recording.mjs');
  await build({
    entryPoints: ['src/adapters/providers/claude.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: bundle,
    plugins: [
      {
        name: 'recording-claude-sdk',
        setup(build) {
          build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
            path: 'sdk',
            namespace: 'fixture',
          }));
          build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `
              export function query({prompt, options}) {
                return {
                  async *[Symbol.asyncIterator]() {
                    const {value} = await prompt.next();
                    const bash = await options.canUseTool('Bash', {command: 'git commit'}, {signal: new AbortController().signal});
                    globalThis.claudeCalls.push({options, text: value.message.content[0].text, bash: bash.behavior});
                    yield {type: 'result', subtype: 'success', usage: {}, result: 'ok'};
                  },
                  close() {},
                  async interrupt() {},
                };
              }
            `,
          }));
        },
      },
    ],
  });
  return import(pathToFileURL(bundle).href);
}
test('Claude implementation runs follow CLI settings while reviews stay read-only', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'brash-claude-settings-'));
  const previous = process.env.CLAUDE_CONFIG_DIR;
  try {
    const { runClaude, claudePermissionDefault } = await recordingClaude(dir);
    const calls = (globalThis.claudeCalls = []);
    process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'user');
    const project = path.join(dir, 'project');
    await mkdir(path.join(project, '.claude'), { recursive: true });
    await mkdir(process.env.CLAUDE_CONFIG_DIR);
    const mode = async () => (await claudePermissionDefault(project)).mode;
    assert.equal(await mode(), 'default', 'no settings: CLI default');
    await writeFile(
      path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'),
      '{"permissions":{"defaultMode":"plan"}}',
    );
    assert.equal(await mode(), 'plan');
    await writeFile(
      path.join(project, '.claude', 'settings.json'),
      '{"permissions":{"defaultMode":"acceptEdits"}}',
    );
    assert.equal(await mode(), 'acceptEdits', 'project beats user');
    await writeFile(path.join(project, '.claude', 'settings.local.json'), '{broken');
    assert.equal(await mode(), 'acceptEdits', 'broken file sets nothing');

    const approvals = [];
    const base = input('/not-executed', project, {
      provider: 'claude',
      prompt: 'app context\nUSER: commit it',
      interact: async (request) => {
        approvals.push(request.detail);
        return { requestId: request.id, decision: 'allow' };
      },
    });
    delete base.permissionMode;
    await runClaude(base);
    await runClaude({ ...base, permissionMode: 'bypassPermissions' });
    await runClaude({ ...base, readOnly: true });
    const [implement, bypass, review] = calls;
    assert.deepEqual(implement.options.settingSources, ['user', 'project', 'local']);
    assert.equal(implement.options.permissionMode, 'acceptEdits');
    assert.deepEqual(implement.options.systemPrompt, {
      type: 'preset',
      preset: 'claude_code',
      snapshot: false,
    });
    assert.equal(implement.options.persistSession, true, 'a new conversation is a CLI session');
    assert.equal(review.options.persistSession, false);
    for (const key of [
      'tools',
      'disallowedTools',
      'strictMcpConfig',
      'mcpServers',
      'maxTurns',
      'settings',
      'extraArgs',
      'verbatimPrompts',
      'allowDangerouslySkipPermissions',
    ])
      assert.equal(implement.options[key], undefined, key);
    assert.equal(implement.text, 'app context\nUSER: commit it');
    assert.equal(implement.bash, 'allow');
    assert.equal(bypass.options.permissionMode, 'bypassPermissions');
    assert.equal(bypass.options.allowDangerouslySkipPermissions, true);
    assert.equal(approvals.length, 2);
    assert.equal(approvals[0], 'command: git commit\n전체 입력:\n{\n  "command": "git commit"\n}');
    assert.deepEqual(review.options.settingSources, []);
    assert.deepEqual(review.options.tools, ['Read', 'Glob', 'Grep']);
    assert.equal(review.options.permissionMode, 'default');
    assert.equal(review.bash, 'deny');

    // A repository file cannot turn on bypass; the user's own settings can.
    await writeFile(
      path.join(project, '.claude', 'settings.json'),
      '{"permissions":{"defaultMode":"bypassPermissions"}}',
    );
    assert.deepEqual(await claudePermissionDefault(project), { mode: 'default', repoBypass: true });
    await runClaude(base);
    assert.equal(calls[3].options.permissionMode, 'default');
    assert.equal(calls[3].options.allowDangerouslySkipPermissions, undefined);
    await rm(path.join(project, '.claude'), { recursive: true });
    await writeFile(
      path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'),
      '{"permissions":{"defaultMode":"bypassPermissions"}}',
    );
    assert.deepEqual(await claudePermissionDefault(project), {
      mode: 'bypassPermissions',
      repoBypass: false,
    });
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test('WebSocket client masks what it sends, answers pings and joins fragments', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'brash-websocket-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bundle = path.join(dir, 'websocket.mjs');
  await build({
    entryPoints: ['src/adapters/providers/websocket.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: bundle,
  });
  const { websocket } = await import(pathToFileURL(bundle).href);
  const { PassThrough } = await import('node:stream');
  const toServer = new PassThrough();
  const fromServer = new PassThrough();
  const written = [];
  toServer.on('data', (chunk) => written.push(chunk));
  const received = [];
  const closed = [];
  const socket = websocket(
    toServer,
    fromServer,
    (text) => received.push(text),
    (e) => closed.push(e),
  );
  socket.send('queued before the upgrade');
  const frame = (first, body) => Buffer.concat([Buffer.from([first, body.length]), body]);
  fromServer.write('HTTP/1.1 101 Switching Protocols\r\n\r\n');
  fromServer.write(frame(0x01, Buffer.from('{"a":')));
  fromServer.write(frame(0x89, Buffer.from('beat')));
  fromServer.write(frame(0x80, Buffer.from('1}')));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(received, ['{"a":1}']);
  assert.deepEqual(closed, []);
  const bytes = Buffer.concat(written);
  assert.match(bytes.toString('latin1'), /^GET \/ HTTP\/1\.1\r\n[^]*Upgrade: websocket/);
  // Decode the client's frames: every one is masked.
  const frames = [];
  for (let at = bytes.indexOf('\r\n\r\n') + 4; at < bytes.length;) {
    assert.ok(bytes[at + 1] & 0x80, 'masked');
    const length = bytes[at + 1] & 0x7f;
    const mask = bytes.subarray(at + 2, at + 6);
    const body = Buffer.from(
      bytes.subarray(at + 6, at + 6 + length).map((b, i) => b ^ mask[i % 4]),
    );
    frames.push([bytes[at] & 0x0f, body.toString()]);
    at += 6 + length;
  }
  assert.deepEqual(frames, [
    [1, 'queued before the upgrade'],
    [10, 'beat'],
  ]);
  const refused = [];
  const other = new PassThrough();
  websocket(
    new PassThrough(),
    other,
    () => {},
    (e) => refused.push(e.message),
  );
  other.write('HTTP/1.1 403 Forbidden\r\n\r\n');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(refused.join(), /refused/);
});
