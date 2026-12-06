import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

async function fixture(mode, run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-provider-test-'));
  try {
    const bundle = path.join(directory, 'codex.mjs');
    await build({
      entryPoints: ['src/adapters/providers/codex.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundle,
    });
    const executable = path.join(directory, 'codex');
    await writeFile(
      executable,
      `#!${process.execPath}\n${mode === 'shared' ? `(${fakeWebSocketDaemon})()` : fakeServer(mode)}`,
    );
    await chmod(executable, 0o700);
    const { runCodex } = await import(pathToFileURL(bundle).href);
    await writeFile(path.join(directory, 'index.html'), '<h1>Review fixture</h1>');
    await run({ dir: directory, executable, runCodex });
  } finally {
    await rm(directory, { recursive: true, force: true });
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
function fakeWebSocketDaemon() {
  const fs = require('node:fs');
  if (process.argv[4] === 'version') {
    process.stdout.write(JSON.stringify({ status: 'running' }) + '\n');
    return;
  }
  fs.appendFileSync('connections.txt', 'x');
  const connection = fs.readFileSync('connections.txt', 'utf8').length;
  const frame = (opcode, body) =>
    Buffer.concat([
      body.length < 126
        ? Buffer.from([0x80 | opcode, body.length])
        : Buffer.from([0x80 | opcode, 126, body.length >> 8, body.length & 255]),
      body,
    ]);
  const send = (message) => process.stdout.write(frame(1, Buffer.from(JSON.stringify(message))));
  const receive = (incoming) => {
    fs.appendFileSync('methods.txt', `${incoming.method}\n`);
    const threadId = incoming.params?.threadId;
    if (incoming.method === 'initialize') send({ id: incoming.id, result: {} });
    if (incoming.method === 'thread/resume')
      send({
        id: incoming.id,
        result: {
          thread: { id: threadId, status: { type: connection === 1 ? 'active' : 'idle' } },
        },
      });
    if (incoming.method === 'thread/queue/add') {
      const clientId = incoming.params.clientUserMessageId;
      send({
        id: incoming.id,
        result: { queuedSubmission: { id: 'queued-1', clientUserMessageId: clientId } },
      });
      setTimeout(() => {
        send({
          method: 'item/agentMessage/delta',
          params: { threadId, turnId: 'terminal', itemId: 't', delta: 'terminal' },
        });
        send({
          method: 'turn/completed',
          params: { threadId, turn: { id: 'terminal', status: 'completed' } },
        });
        send({
          method: 'item/started',
          params: { threadId, turnId: 'brash', item: { type: 'userMessage', id: 'u', clientId } },
        });
        const approvalAnotherClientAnswersFirst = 7;
        send({
          id: approvalAnotherClientAnswersFirst,
          method: 'item/commandExecution/requestApproval',
          params: { threadId, turnId: 'brash', itemId: 'c', command: 'touch x' },
        });
        send({
          method: 'serverRequest/resolved',
          params: { threadId, requestId: approvalAnotherClientAnswersFirst },
        });
        process.stdout.write(frame(9, Buffer.from('beat')));
      }, 50);
    }
    if (incoming.method === 'thread/turns/list')
      send({
        id: incoming.id,
        result: {
          data: [
            {
              id: 'brash',
              status: 'completed',
              items: [{ type: 'agentMessage', id: 'a', text: 'after reconnect' }],
            },
          ],
        },
      });
  };
  let buffer = Buffer.alloc(0);
  let open = false;
  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!open) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      buffer = buffer.subarray(end + 4);
      open = true;
      process.stdout.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n');
    }
    while (buffer.length >= 4) {
      const long = (buffer[1] & 0x7f) === 126;
      const length = long ? buffer.readUInt16BE(2) : buffer[1] & 0x7f;
      const at = long ? 4 : 2;
      if (buffer.length < at + 4 + length) return;
      const mask = buffer.subarray(at, at + 4);
      const payload = Buffer.from(
        buffer.subarray(at + 4, at + 4 + length).map((byte, index) => byte ^ mask[index % 4]),
      );
      const opcode = buffer[0] & 0x0f;
      buffer = buffer.subarray(at + 4 + length);
      if (opcode === 10) {
        fs.writeFileSync('pong.txt', payload);
        process.exit(0);
      }
      if (opcode === 1) receive(JSON.parse(payload.toString()));
    }
  });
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
  fixture('approval', async ({ dir: directory, executable, runCodex }) => {
    const events = [];
    const result = await runCodex(
      input(executable, directory, { readOnly: true, onEvent: (event) => events.push(event) }),
    );
    const { readFile } = await import('node:fs/promises');
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'answer.json'), 'utf8')), {
      decision: 'decline',
    });
    const policy = JSON.parse(await readFile(path.join(directory, 'policy.json'), 'utf8'));
    assert.equal(policy.sandbox, 'read-only');
    assert.equal(policy.approvalPolicy, 'never');
    assert.deepEqual(policy.environments, []);
    const argv = JSON.parse(await readFile(path.join(directory, 'argv.json'), 'utf8'));
    assert.ok(argv.includes('features.hooks=false'));
    const turn = JSON.parse(await readFile(path.join(directory, 'turn.json'), 'utf8'));
    assert.ok(turn.input[0].text.includes('<h1>Review fixture</h1>'));
    assert.deepEqual(result, { status: 'completed', text: 'done' });
    assert.ok(events.some((event) => event.type === 'usage' && event.usage.inputTokens === 12));
  }));
test('native question preserves ids and sends user-selected answers', async () =>
  fixture('question', async ({ dir: directory, executable, runCodex }) => {
    await runCodex(
      input(executable, directory, {
        interact: async (request) => {
          assert.equal(request.questions[0].id, 'q1');
          return { requestId: request.id, answers: { q1: ['Beta'] } };
        },
      }),
    );
    const { readFile } = await import('node:fs/promises');
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'answer.json'), 'utf8')), {
      answers: { q1: { answers: ['Beta'] } },
    });
  }));
test('Codex implementation runs leave sandbox, approvals, MCP and hooks to the user config', async () =>
  fixture('question', async ({ dir: directory, executable, runCodex }) => {
    await runCodex(
      input(executable, directory, {
        interact: async (request) => ({ requestId: request.id, answers: { q1: ['Alpha'] } }),
      }),
    );
    const policy = JSON.parse(await readFile(path.join(directory, 'policy.json'), 'utf8'));
    for (const key of ['sandbox', 'approvalPolicy', 'developerInstructions', 'config'])
      assert.equal(policy[key], undefined, key);
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'argv.json'), 'utf8')), [
      'app-server',
      '--stdio',
    ]);
  }));
for (const [mode, expected] of [
  ['permissions', { permissions: { network: { enabled: true } }, scope: 'turn' }],
  ['elicitation', { action: 'accept', content: {} }],
])
  test(`Codex ${mode} request reaches the host approval`, async () =>
    fixture(mode, async ({ dir: directory, executable, runCodex }) => {
      const details = [];
      await runCodex(
        input(executable, directory, {
          interact: async (request) => {
            details.push(request.detail);
            return { requestId: request.id, decision: 'allow' };
          },
        }),
      );
      assert.match(details.join(), /needs network|Allow docs search/);
      assert.deepEqual(
        JSON.parse(await readFile(path.join(directory, 'answer.json'), 'utf8')),
        expected,
      );
    }));
test('explanation-only action runs in an empty workspace without reading a snapshot and declines writes', async () =>
  fixture('approval', async ({ dir: directory, executable, runCodex }) => {
    const empty = path.join(directory, 'empty');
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
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-claude-explanation-'));
  try {
    const bundle = path.join(directory, 'claude.mjs');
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
      input('/not-executed', directory, {
        provider: 'claude',
        readOnly: true,
        explanationOnly: true,
      }),
    );
    assert.deepEqual(result, { status: 'completed', text: 'Explanation' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test('invalid protocol never becomes a successful run', async () =>
  fixture('invalid', async ({ dir: directory, executable, runCodex }) => {
    await assert.rejects(runCodex(input(executable, directory)), /invalid JSON/);
  }));
test('cancel requests turn interruption and returns cancelled rather than completed', async () =>
  fixture('cancel', async ({ dir: directory, executable, runCodex }) => {
    const controller = new AbortController();
    const result = await runCodex(
      input(executable, directory, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'replaceText') controller.abort();
        },
      }),
    );
    assert.equal(result.status, 'cancelled');
  }));

test('review snapshot refuses symlinks before starting the provider', async () =>
  fixture('approval', async ({ dir: directory, executable, runCodex }) => {
    const { symlink } = await import('node:fs/promises');
    await symlink('/etc/hosts', path.join(directory, 'escape.txt'));
    await assert.rejects(runCodex(input(executable, directory, { readOnly: true })), /symlink/);
  }));

test('file change approval names the exact item paths and diff before accepting', async () =>
  fixture('file-details', async ({ dir: directory, executable, runCodex }) => {
    let shown = false;
    await runCodex(
      input(executable, directory, {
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
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'answer.json'), 'utf8')), {
      decision: 'accept',
    });
  }));
test('file change approval fails closed when its item changes are unavailable', async () =>
  fixture('file-missing', async ({ dir: directory, executable, runCodex }) => {
    let prompted = false;
    await assert.rejects(
      runCodex(
        input(executable, directory, {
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
  fixture('resume', async ({ dir: directory, executable, runCodex }) => {
    await runCodex(
      input(executable, directory, {
        resumeSessionId: nativeId,
        model: 'runtime-selected-model',
        effort: 'ultra',
        readOnly: true,
        explanationOnly: true,
        interact: async (request) => ({ requestId: request.id, answers: { q1: ['Alpha'] } }),
      }),
    );
    const methods = await readFile(path.join(directory, 'methods.txt'), 'utf8');
    assert.match(methods, /thread\/resume/);
    assert.doesNotMatch(methods, /thread\/start/);
    const policy = JSON.parse(await readFile(path.join(directory, 'policy.json'), 'utf8'));
    assert.equal(policy.threadId, nativeId);
    assert.equal(policy.model, 'runtime-selected-model');
    assert.equal(policy.cwd, directory);
    assert.equal(policy.sandbox, 'read-only');
    assert.equal(policy.approvalPolicy, 'never');
    assert.equal(policy.ephemeral, undefined);
    assert.equal(policy.environments, undefined);
    const turn = JSON.parse(await readFile(path.join(directory, 'turn.json'), 'utf8'));
    assert.equal(turn.threadId, nativeId);
    assert.equal(turn.model, 'runtime-selected-model');
    assert.equal(turn.effort, 'ultra');
    assert.deepEqual(turn.environments, []);
  }));
test('Codex resume identity mismatch fails before starting a turn', async () =>
  fixture('resume-wrong', async ({ dir: directory, executable, runCodex }) => {
    await assert.rejects(
      runCodex(input(executable, directory, { resumeSessionId: nativeId })),
      /identity|세션/,
    );
    assert.doesNotMatch(await readFile(path.join(directory, 'methods.txt'), 'utf8'), /turn\/start/);
  }));

test('Claude native resume preserves session identity and persistence without a silent fork', async (context) => {
  for (const mismatch of [false, true])
    await context.test(mismatch ? 'identity mismatch' : 'same native session', async () => {
      const directory = await mkdtemp(path.join(tmpdir(), 'brash-claude-resume-'));
      try {
        const bundle = path.join(directory, 'claude.mjs');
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
              assert.equal(options.cwd, ${JSON.stringify(directory)});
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
          input('/not-executed', directory, {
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
          runClaude(
            input('/not-executed', directory, { provider: 'claude', effort: 'unsupported' }),
          ),
          /Unsupported Claude effort/,
        );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
});

test('a Claude turn ends at its own end while a background task runs, and the process takes the next turns', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-claude-background-'));
  try {
    const bundle = path.join(directory, 'claude-background.mjs');
    await build({
      entryPoints: ['src/adapters/providers/claude.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundle,
      plugins: [
        {
          name: 'background-claude-sdk',
          setup(build) {
            build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
              path: 'sdk',
              namespace: 'fixture',
            }));
            build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
              contents: `
                const turn = (result) => [
                  {type:'system',subtype:'session_state_changed',state:'running'},
                  {type:'system',subtype:'init',session_id:'${nativeId}',permissionMode:'default'},
                  {type:'result',subtype:'success',session_id:'${nativeId}',usage:{},result},
                  {type:'system',subtype:'session_state_changed',state:'idle'},
                ];
                export function query({prompt}) {
                  globalThis.background.processes++;
                  return {
                    async *[Symbol.asyncIterator]() {
                      await prompt.next();
                      yield {type:'system',subtype:'background_tasks_changed',tasks:[{task_id:'t1',task_type:'local_bash',description:'wait'}]};
                      yield {type:'assistant',parent_tool_use_id:null,message:{id:'m1',content:[{type:'tool_use',id:'agent-1',name:'Agent',input:{}}]}};
                      yield* turn('STARTED');
                      // The background agent works on after the turn that called it ended.
                      yield {type:'assistant',parent_tool_use_id:'agent-1',message:{id:'m2',content:[{type:'tool_use',id:'sub-read',name:'Read',input:{}}]}};
                      const second = await prompt.next();
                      globalThis.background.second = second.value.message.content[0].text;
                      yield* turn('SECOND');
                      yield {type:'system',subtype:'background_tasks_changed',tasks:[]};
                      yield* turn('DONE');
                      globalThis.background.inputClosed = (await prompt.next()).done;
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
    globalThis.background = { processes: 0 };
    const { runClaude } = await import(pathToFileURL(bundle).href);
    const runsClaudeStartedByItself = [];
    const followUp = (turn) =>
      runsClaudeStartedByItself.push(
        turn({
          signal: new AbortController().signal,
          onEvent: () => {},
          interact: input().interact,
        }),
      );
    const claude = { provider: 'claude', resumeSessionId: nativeId, followUp };
    const eventsOfTheRunThatCalledTheAgent = [];
    assert.deepEqual(
      await runClaude(
        input('/not-executed', directory, {
          ...claude,
          onEvent: (event) => eventsOfTheRunThatCalledTheAgent.push(event),
        }),
      ),
      {
        status: 'completed',
        text: 'STARTED',
      },
    );
    assert.deepEqual(
      await runClaude(input('/not-executed', directory, { ...claude, prompt: 'next' })),
      {
        status: 'completed',
        text: 'SECOND',
      },
    );
    assert.equal(globalThis.background.second, 'next');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(runsClaudeStartedByItself.length, 1);
    assert.deepEqual(await runsClaudeStartedByItself[0], { status: 'completed', text: 'DONE' });
    assert.equal(globalThis.background.inputClosed, true);
    assert.equal(globalThis.background.processes, 1);
    assert.ok(
      eventsOfTheRunThatCalledTheAgent.some(
        (event) => event.type === 'observation' && event.nativeId === 'tool:sub-read',
      ),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

async function recordingClaude(directory) {
  const bundle = path.join(directory, 'claude-recording.mjs');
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
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-claude-settings-'));
  const previous = process.env.CLAUDE_CONFIG_DIR;
  try {
    const { runClaude, claudePermissionDefault } = await recordingClaude(directory);
    const calls = (globalThis.claudeCalls = []);
    process.env.CLAUDE_CONFIG_DIR = path.join(directory, 'user');
    const project = path.join(directory, 'project');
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
    await rm(directory, { recursive: true, force: true });
  }
});

test('WebSocket client masks what it sends, answers pings and joins fragments', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-websocket-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const bundle = path.join(directory, 'websocket.mjs');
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
    (error) => closed.push(error),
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
  assert.equal(socket.answersPings(), false, 'silence means nothing until a pong arrives');
  fromServer.write(frame(0x8a, Buffer.alloc(0)));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(socket.answersPings(), true);
  const bytes = Buffer.concat(written);
  assert.match(bytes.toString('latin1'), /^GET \/ HTTP\/1\.1\r\n[^]*Upgrade: websocket/);
  const maskedClientFrames = [];
  for (let at = bytes.indexOf('\r\n\r\n') + 4; at < bytes.length;) {
    assert.ok(bytes[at + 1] & 0x80, 'masked');
    const length = bytes[at + 1] & 0x7f;
    const mask = bytes.subarray(at + 2, at + 6);
    const body = Buffer.from(
      bytes.subarray(at + 6, at + 6 + length).map((byte, index) => byte ^ mask[index % 4]),
    );
    maskedClientFrames.push([bytes[at] & 0x0f, body.toString()]);
    at += 6 + length;
  }
  assert.deepEqual(maskedClientFrames, [
    [1, 'queued before the upgrade'],
    [10, 'beat'],
  ]);
  const refused = [];
  const other = new PassThrough();
  websocket(
    new PassThrough(),
    other,
    () => {},
    (error) => refused.push(error.message),
  );
  other.write('HTTP/1.1 403 Forbidden\r\n\r\n');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(refused.join(), /refused/);
});

test('Codex shared server: a busy thread gets the message next, and a lost proxy reconnects', async () =>
  fixture('shared', async ({ dir: directory, executable, runCodex }) => {
    const previous = process.env.CODEX_HOME;
    process.env.CODEX_HOME = directory;
    try {
      const events = [];
      const withdrawn = [];
      const result = await runCodex(
        input(executable, directory, {
          resumeSessionId: nativeId,
          onEvent: (event) => events.push(event),
          interact: (request, signal) =>
            new Promise((_, reject) =>
              signal.addEventListener('abort', () => {
                withdrawn.push(request.detail);
                reject(new Error('withdrawn'));
              }),
            ),
        }),
      );
      assert.deepEqual(withdrawn, ['touch x'], 'answered elsewhere, and Brash sent no answer');
      assert.deepEqual(result, { status: 'completed', text: 'after reconnect' });
      assert.deepEqual(
        events.filter((event) => event.type === 'queued').map((event) => event.queued),
        [true, false],
      );
      assert.ok(events.some((event) => event.type === 'tool' && /다시 연결/.test(event.label)));
      assert.equal(await readFile(path.join(directory, 'pong.txt'), 'utf8'), 'beat');
      assert.equal(
        await readFile(path.join(directory, 'methods.txt'), 'utf8'),
        'initialize\ninitialized\nthread/resume\nthread/queue/add\ninitialize\ninitialized\nthread/resume\nthread/turns/list\n',
      );
    } finally {
      if (previous === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previous;
    }
  }));
