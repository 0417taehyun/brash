import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
const directory = await mkdtemp(resolve('dist/provider-observations-'));
after(() => rm(directory, { recursive: true, force: true }));
const base = (provider, events) => ({
  provider,
  executable: '/unused',
  cwd: directory,
  prompt: 'fixture',
  attachments: [],
  readOnly: false,
  permissionMode: 'default',
  signal: new AbortController().signal,
  interact: async () => {
    throw new Error('unexpected interaction');
  },
  onEvent: (event) => events.push(event),
});
async function claudeFixture(isError) {
  const target = join(directory, `claude-${isError}.mjs`);
  await build({
    entryPoints: ['src/adapters/providers/claude.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: target,
    plugins: [
      {
        name: 'isolated-sdk-events',
        setup(plugin) {
          plugin.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
            path: 'sdk',
            namespace: 'fixture',
          }));
          plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            loader: 'js',
            contents: `export function query(){return {close(){},async interrupt(){},async *[Symbol.asyncIterator](){
      yield {type:'assistant',uuid:'frame-1',session_id:'session-1',parent_tool_use_id:null,timestamp:'2026-12-01T00:00:01Z',message:{id:'message-1',content:[{type:'tool_use',id:'tool-1',name:'Read',input:{secret:'DO_NOT_RECORD_TOOL_INPUT'}}]}};
      yield {type:'user',parent_tool_use_id:null,timestamp:'2026-12-01T00:00:02Z',message:{content:[{type:'tool_result',tool_use_id:'tool-1',is_error:true,content:'DO_NOT_RECORD_TOOL_RESULT'}]}};
      yield {type:'result',subtype:'success',uuid:'result-1',is_error:${isError},usage:{input_tokens:0,output_tokens:2,SECRET_USAGE_KEY:123},result:'done'};
    }}}`,
          }));
        },
      },
    ],
  });
  return (await import(target)).runClaude;
}

test('Claude joins requested tool use to error result and preserves native ids/timestamps without raw payloads', async () => {
  const events = [];
  const runClaude = await claudeFixture(false);
  assert.equal((await runClaude(base('claude', events))).status, 'completed');
  const telemetry = events.filter((event) => event.type === 'observation');
  const tool = telemetry.filter((event) => event.nativeId === 'tool:tool-1');
  assert.deepEqual(
    tool.map((event) => event.phase),
    ['requested', 'failed'],
  );
  assert.deepEqual(
    tool.map((event) => event.nativeAt),
    ['2026-12-01T00:00:01Z', '2026-12-01T00:00:02Z'],
  );
  assert.equal(tool[0].parentNativeId, 'message:message-1');
  assert.ok(
    telemetry.some((event) => event.nativeId === 'result:result-1' && event.phase === 'completed'),
  );
  assert.equal(JSON.stringify(telemetry).includes('DO_NOT_RECORD'), false);
  const usage = events.find((event) => event.type === 'usage');
  assert.equal(usage.scope, 'turn');
  assert.deepEqual(usage.usage, { input_tokens: 0, output_tokens: 2 });
});

test('Claude success envelope with is_error remains a failed provider outcome', async () => {
  const events = [];
  const runClaude = await claudeFixture(true);
  await assert.rejects(
    () => runClaude(base('claude', events)),
    /Native result reported an API error/,
  );
  assert.ok(
    events.some((event) => event.nativeId === 'result:result-1' && event.phase === 'failed'),
  );
});

test('Codex item lifecycle preserves identity/nonzero exit failure and labels thread totals as cumulative session usage', async () => {
  const target = join(directory, 'codex.mjs');
  await build({
    entryPoints: ['src/adapters/providers/codex.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: target,
  });
  const executable = join(directory, 'codex-fixture.cjs');
  await writeFile(
    executable,
    `#!${process.execPath}
if(process.argv[2]==='mcp'){process.stdout.write('[]');process.exit(0)}
const send=value=>process.stdout.write(JSON.stringify(value)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const message=JSON.parse(line);
if(message.method==='initialize')send({id:message.id,result:{}});
if(message.method==='thread/start')send({id:message.id,result:{thread:{id:'thread-1'}}});
if(message.method==='turn/start'){
 send({id:message.id,result:{turn:{id:'turn-1'}}});
 const params={threadId:'thread-1',turnId:'turn-1'};
 send({method:'item/started',params:{...params,item:{id:'item-1',type:'commandExecution',status:'inProgress',command:'DO_NOT_RECORD_COMMAND'}}});
 send({method:'item/completed',params:{...params,item:{id:'item-1',type:'commandExecution',status:'completed',exitCode:1,aggregatedOutput:'DO_NOT_RECORD_OUTPUT'}}});
 send({method:'thread/tokenUsage/updated',params:{...params,tokenUsage:{total:{inputTokens:100,outputTokens:50,SECRET_USAGE_KEY:123},last:{inputTokens:3,outputTokens:4}}}});
 send({method:'turn/completed',params:{...params,turn:{id:'turn-1',status:'completed'}}});
}});
`,
  );
  await chmod(executable, 0o700);
  const { runCodex } = await import(target);
  const events = [];
  assert.equal((await runCodex({ ...base('codex', events), executable })).status, 'completed');
  const telemetry = events.filter((event) => event.type === 'observation');
  const tool = telemetry.filter((event) => event.nativeId === 'item:item-1');
  assert.deepEqual(
    tool.map((event) => event.phase),
    ['started', 'failed'],
  );
  assert.ok(
    tool.every((event) => event.parentNativeId === 'turn:turn-1' && event.nativeAt === null),
  );
  assert.equal(JSON.stringify(telemetry).includes('DO_NOT_RECORD'), false);
  assert.ok(
    telemetry.some((event) => event.nativeId === 'turn:turn-1' && event.phase === 'completed'),
  );
  const usage = events.find((event) => event.type === 'usage');
  assert.equal(usage.scope, 'session');
  assert.deepEqual(usage.usage, { inputTokens: 100, outputTokens: 50 });
});
