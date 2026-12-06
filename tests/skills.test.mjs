import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, chmod, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

async function fixture(context, sdk) {
  const directory = await mkdtemp(join(tmpdir(), 'brash-skills-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, 'entry.mjs');
  await build({
    entryPoints: [sdk ? 'src/adapters/providers/claude.ts' : 'src/adapters/skills.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: output,
    plugins: [
      {
        name: 'fixture-sdk',
        setup(build) {
          build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
            path: 'sdk',
            namespace: 'fixture',
          }));
          build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents:
              sdk ??
              `
        import assert from 'node:assert/strict';
        export function query({prompt,options}) {
          assert.deepEqual(options.settingSources,['user','project']);
          assert.equal(options.settings.disableAllHooks,true);
          assert.equal(options.managedSettings.disableSkillShellExecution,true);
          assert.equal(options.strictMcpConfig,true);
          assert.deepEqual(options.mcpServers,{});
          assert.equal(options.persistSession,false);
          return { async supportedCommands(){ return [{name:'clear',description:'builtin',builtin:true},{name:'local:fixture',description:'fixture description'}]; }, close(){} };
        }
      `,
          }));
        },
      },
    ],
  });
  return { dir: directory, module: await import(output) };
}

test('Claude discovery returns native custom skill metadata and binds opaque ids to provider and workspace', async (context) => {
  const {
    dir: directory,
    module: { createSkillCatalog },
  } = await fixture(context);
  const catalog = createSkillCatalog();
  const first = await catalog.list('claude', '/not-spawned', directory);
  assert.deepEqual(
    first.skills.map((skill) => skill.name),
    ['local:fixture'],
  );
  assert.deepEqual(catalog.resolve('claude', directory, first.skills[0].id), {
    name: 'local:fixture',
  });
  assert.throws(() => catalog.resolve('codex', directory, first.skills[0].id));
  assert.throws(() => catalog.resolve('claude', '/different', first.skills[0].id));
  assert.throws(() => catalog.resolve('claude', directory, '/arbitrary/SKILL.md'));
  assert.equal(
    (await catalog.list('claude', '/not-spawned', directory)).skills[0].id,
    first.skills[0].id,
  );
  await catalog.close();
  assert.throws(() => catalog.resolve('claude', directory, first.skills[0].id));
  await assert.rejects(catalog.list('claude', '/not-spawned', directory));
});

test('Codex discovery only requests skills metadata and removes disabled skills on refresh', async (context) => {
  const {
    dir: directory,
    module: { createSkillCatalog },
  } = await fixture(context);
  const executable = join(directory, 'codex');
  await writeFile(
    executable,
    `#!${process.execPath}
const fs=require('node:fs');const rl=require('node:readline');
rl.createInterface({input:process.stdin}).on('line',line=>{
const m=JSON.parse(line);fs.appendFileSync('methods.txt',m.method+'\\n');
if(m.method==='initialize')process.stdout.write(JSON.stringify({id:m.id,result:{}})+'\\n');
if(m.method==='skills/list')process.stdout.write(JSON.stringify({id:m.id,result:{data:[{cwd:process.cwd(),errors:[],skills:fs.existsSync('disabled')?[]:[{name:'fixture',path:process.cwd()+'/fixture/SKILL.md',description:'Synthetic skill',scope:'user',enabled:true},{name:'disabled',path:'/unused/SKILL.md',description:'Disabled',scope:'user',enabled:false}]}]}})+'\\n');
});`,
  );
  await chmod(executable, 0o700);
  const catalog = createSkillCatalog();
  context.after(() => catalog.close());
  const first = await catalog.list('codex', executable, directory);
  assert.equal(first.skills.length, 1);
  assert.deepEqual(catalog.resolve('codex', directory, first.skills[0].id), {
    name: 'fixture',
    path: (await realpath(directory)) + '/fixture/SKILL.md',
  });
  await writeFile(join(directory, 'disabled'), '');
  assert.deepEqual((await catalog.list('codex', executable, directory)).skills, []);
  assert.throws(() => catalog.resolve('codex', directory, first.skills[0].id));
  assert.deepEqual((await readFile(join(directory, 'methods.txt'), 'utf8')).trim().split('\n'), [
    'initialize',
    'initialized',
    'skills/list',
    'initialize',
    'initialized',
    'skills/list',
  ]);
});

test('Claude command runs load CLI settings and send every open ask to host approval', async (context) => {
  const sdk = `
import assert from 'node:assert/strict';
export function query({prompt,options}) {
 assert.deepEqual(options.settingSources,['user','project','local']);
 for (const key of ['tools','disallowedTools','skills','strictMcpConfig','mcpServers','maxTurns','settings','managedSettings','extraArgs','verbatimPrompts','allowDangerouslySkipPermissions'])
   assert.equal(options[key],undefined,key);
 assert.equal(options.permissionMode,'default');
 assert.equal(options.permissionPrompts,'host');
 assert.equal(options.systemPrompt.preset,'claude_code');
 assert.match(options.systemPrompt.append,/protected app context/);
 assert.equal(options.systemPrompt.snapshot,false);
 return {async supportedCommands(){return [{name:'fixture',builtin:false}]},async *[Symbol.asyncIterator](){
   const {value:message}=await prompt.next();
   assert.equal(message.message.content[0].text,'/fixture requested work');
   const permission={signal:new AbortController().signal};
   assert.equal((await options.canUseTool('Skill',{skill:'fixture'},permission)).behavior,'allow');
   assert.equal((await options.canUseTool('Bash',{command:'npm test'},{...permission,title:'Claude wants to run npm test'})).behavior,'allow');
   assert.equal((await options.canUseTool('Write',{file_path:'fixture.txt'},permission)).behavior,'deny');
   yield {type:'assistant',message:{content:[{type:'tool_use',id:'skill-call',name:'Skill',input:{skill:'fixture'}}]}};
   yield {type:'user',message:{content:[{type:'tool_result',tool_use_id:'skill-call',is_error:false,content:'Skill loaded'}]}};
   yield {type:'result',subtype:'success',usage:{},result:'done'};
 },close(){},async interrupt(){}};
}`;
  const {
    dir: directory,
    module: { runClaude },
  } = await fixture(context, sdk);
  const requests = [];
  const result = await runClaude({
    provider: 'claude',
    executable: '/not-spawned',
    cwd: directory,
    prompt: '/fixture requested work',
    instructions: 'protected app context',
    selectedSkill: { name: 'fixture', arguments: 'requested work' },
    permissionMode: 'default',
    attachments: [],
    readOnly: false,
    signal: new AbortController().signal,
    onEvent: () => {},
    interact: async (request) => {
      requests.push(request);
      return { requestId: request.id, decision: request.title.endsWith('Bash') ? 'allow' : 'deny' };
    },
  });
  assert.equal(result.status, 'completed');
  assert.deepEqual(
    requests.map((request) => request.title),
    ['Claude Code · Bash', 'Claude Code · Write'],
  );
  assert.match(requests[0].detail, /Claude wants to run npm test/);
  assert.match(requests[0].detail, /command: npm test/);
  assert.match(requests[1].detail, /file_path: fixture\.txt/);
});

test('Codex selected skill is a native typed turn input, with no arbitrary path supplied by the renderer', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'brash-codex-skill-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const executable = join(directory, 'codex');
  await writeFile(
    executable,
    `#!${process.execPath}
const fs=require('node:fs');if(process.argv[2]==='mcp'){console.log('[]');process.exit(0)}
const send=o=>process.stdout.write(JSON.stringify(o)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
if(m.method==='initialize')send({id:m.id,result:{}});
if(m.method==='thread/start')send({id:m.id,result:{thread:{id:'t'}}});
if(m.method==='turn/start'){fs.writeFileSync('turn.json',JSON.stringify(m.params));send({id:m.id,result:{turn:{id:'turn'}}});send({method:'turn/completed',params:{turn:{status:'completed'}}})}
});`,
  );
  await chmod(executable, 0o700);
  const output = join(directory, 'provider.mjs');
  await build({
    entryPoints: ['src/adapters/providers/codex.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: output,
  });
  const { runCodex } = await import(output);
  await runCodex({
    provider: 'codex',
    executable,
    cwd: directory,
    prompt: 'requested task',
    selectedSkill: { name: 'fixture', path: resolve(directory, 'fixture/SKILL.md') },
    attachments: [],
    readOnly: false,
    signal: new AbortController().signal,
    onEvent: () => {},
    interact: async () => {
      throw new Error('unexpected');
    },
  });
  const turn = JSON.parse(await readFile(join(directory, 'turn.json'), 'utf8'));
  assert.deepEqual(turn.input[1], {
    type: 'skill',
    name: 'fixture',
    path: resolve(directory, 'fixture/SKILL.md'),
  });
});

test('Claude rejects an unknown command before releasing its native prompt', async (context) => {
  const {
    dir: directory,
    module: { runClaude },
  } = await fixture(
    context,
    `export function query(){return {async supportedCommands(){return [{name:'other',builtin:true}]},async *[Symbol.asyncIterator](){throw new Error('must not submit prompt')},close(){},async interrupt(){}}}`,
  );
  await assert.rejects(
    runClaude({
      provider: 'claude',
      executable: '/not-spawned',
      cwd: directory,
      prompt: 'request',
      selectedSkill: { name: 'fixture' },
      permissionMode: 'default',
      attachments: [],
      readOnly: false,
      signal: new AbortController().signal,
      onEvent: () => {},
      interact: async () => {
        throw new Error('unexpected');
      },
    }),
    /현재 세션/,
  );
});

test('Claude native command execution errors remain failed runs', async (context) => {
  const {
    dir: directory,
    module: { runClaude },
  } = await fixture(
    context,
    `export function query(){return {async supportedCommands(){return [{name:'fixture'}]},async *[Symbol.asyncIterator](){yield {type:'result',subtype:'error_during_execution',usage:{},errors:['Native fixture failed']}},close(){},async interrupt(){}}}`,
  );
  await assert.rejects(
    runClaude({
      provider: 'claude',
      executable: '/not-spawned',
      cwd: directory,
      prompt: 'request',
      selectedSkill: { name: 'fixture' },
      permissionMode: 'default',
      attachments: [],
      readOnly: false,
      signal: new AbortController().signal,
      onEvent: () => {},
      interact: async () => {
        throw new Error('unexpected');
      },
    }),
    /Native fixture failed/,
  );
});

test('a failed approval request fails the Claude run instead of completing it', async (context) => {
  const {
    dir: directory,
    module: { runClaude },
  } = await fixture(
    context,
    `export function query({options}){return {async *[Symbol.asyncIterator](){
      await options.canUseTool('Bash',{command:'git push'},{signal:new AbortController().signal}).catch(()=>{});
      yield {type:'result',subtype:'success',usage:{},result:'done'};
    },close(){},async interrupt(){}}}`,
  );
  await assert.rejects(
    runClaude({
      provider: 'claude',
      executable: '/not-spawned',
      cwd: directory,
      prompt: 'request',
      permissionMode: 'default',
      attachments: [],
      readOnly: false,
      signal: new AbortController().signal,
      onEvent: () => {},
      interact: async () => {
        throw new Error('approval store failed');
      },
    }),
    /approval store failed/,
  );
});
