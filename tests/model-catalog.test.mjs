import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

async function fixture(run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'brash-models-'));
  try {
    const bundle = path.join(directory, 'catalog.mjs');
    const sdk = path.join(directory, 'sdk.mjs');
    await writeFile(
      sdk,
      `
export const state = {mode:'valid',yielded:false,closed:false};
export function query({prompt,options}) {
 state.options=options;
 const next = prompt[Symbol.asyncIterator]().next().then(value=>{state.yielded=!value.done;});
 return {
  async supportedModels() {
   if(state.mode==='waiting')return new Promise(()=>{});
   return [{value:'runtime-model',displayName:'Runtime model',description:'Discovered',supportedEffortLevels:state.mode==='invalid'?['invented']:['low','max'],supportsEffort:true}];
  },
  close(){state.closed=true;void next;}
 };
}
`,
    );
    await build({
      entryPoints: ['src/adapters/model-catalog.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundle,
      plugins: [
        {
          name: 'fake-sdk',
          setup(build) {
            build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
              path: sdk,
              external: true,
            }));
          },
        },
      ],
    });
    const { createModelCatalog } = await import(pathToFileURL(bundle));
    const { state } = await import(pathToFileURL(sdk));
    const executable = path.join(directory, 'codex');
    await writeFile(
      executable,
      `#!${process.execPath}
const fs=require('node:fs');const rl=require('node:readline');
fs.writeFileSync('pid.txt',String(process.pid));
rl.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);fs.appendFileSync('requests.jsonl',JSON.stringify(m)+'\\n');
 const send=result=>process.stdout.write(JSON.stringify({id:m.id,result})+'\\n');
 if(m.method==='initialize')send({});
 if(m.method==='model/list'){
  const mode=fs.existsSync('mode.txt')?fs.readFileSync('mode.txt','utf8'):'normal';
  if(mode==='waiting')return;
  if(mode==='invalid'){send({data:[{model:'bad'}]});return;}
  const second=Boolean(m.params.cursor);
  send({data:[{id:'catalog-row',model:second?'second-wire':'first-wire',displayName:'Discovered model',description:'From CLI',hidden:false,isDefault:!second,supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'ultra'}],defaultReasoningEffort:'low'}],nextCursor:mode==='repeat'?'same':second?null:'next'});
 }
});
`,
    );
    await chmod(executable, 0o700);
    await run({ dir: directory, executable, createModelCatalog, state });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('Claude model catalog initializes without a user turn or persistent session', async () =>
  fixture(async ({ dir: directory, createModelCatalog, state }) => {
    const catalog = createModelCatalog();
    try {
      assert.deepEqual(await catalog.list('claude', '/never-executed', directory), [
        {
          id: 'runtime-model',
          label: 'Runtime model',
          description: 'Discovered',
          efforts: ['low', 'max'],
          defaultEffort: null,
        },
      ]);
      assert.equal(state.options.persistSession, false);
      assert.deepEqual(state.options.tools, []);
      assert.equal(state.options.settings.disableAllHooks, true);
      assert.equal(state.yielded, false);
      assert.equal(state.closed, true);
      state.mode = 'invalid';
      await assert.rejects(catalog.list('claude', '/never-executed', directory), /지원하지 않는/);
    } finally {
      await catalog.close();
    }
  }));

test('Codex discovers all pages, uses wire model IDs and preserves runtime efforts', async () =>
  fixture(async ({ dir: directory, executable, createModelCatalog }) => {
    const catalog = createModelCatalog();
    try {
      const models = await catalog.list('codex', executable, directory);
      assert.deepEqual(
        models.map((model) => model.id),
        ['first-wire', 'second-wire'],
      );
      assert.deepEqual(models[0].efforts, ['low', 'ultra']);
      assert.equal(models[0].isDefault, true);
      const methods = (await readFile(path.join(directory, 'requests.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).method);
      assert.deepEqual(methods, ['initialize', 'initialized', 'model/list', 'model/list']);
      await writeFile(path.join(directory, 'mode.txt'), 'repeat');
      await assert.rejects(catalog.list('codex', executable, directory), /반복/);
      await writeFile(path.join(directory, 'mode.txt'), 'invalid');
      await assert.rejects(catalog.list('codex', executable, directory), /정보/);
    } finally {
      await catalog.close();
    }
  }));

test('closing catalog rejects in-flight requests and terminates its subprocess', async () =>
  fixture(async ({ dir: directory, executable, createModelCatalog, state }) => {
    const catalog = createModelCatalog();
    state.mode = 'waiting';
    const claude = assert.rejects(catalog.list('claude', '/never-executed', directory), /종료/);
    await writeFile(path.join(directory, 'mode.txt'), 'waiting');
    const codex = assert.rejects(catalog.list('codex', executable, directory), /종료/);
    let processId;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        processId = Number(await readFile(path.join(directory, 'pid.txt'), 'utf8'));
        break;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    assert.ok(processId);
    await catalog.close();
    await Promise.all([claude, codex]);
    assert.throws(() => process.kill(processId, 0), { code: 'ESRCH' });
    await assert.rejects(catalog.list('codex', executable, directory), /종료/);
  }));
