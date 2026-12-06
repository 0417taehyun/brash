import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm, mkdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
const output = await mkdtemp(resolve('dist/a2ui-test-'));
await build({
  entryPoints: ['src/contracts/a2ui.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(output, 'a2ui.mjs'),
});
const { parseA2uiText, resolveA2uiAction } = await import(join(output, 'a2ui.mjs'));
after(() => rm(output, { recursive: true, force: true }));
const catalog = 'urn:brash:a2ui:explanation:1';
const action = {
  event: { name: 'explain_node', context: { nodeId: 'adapter' }, userMessage: '어댑터를 설명해줘' },
};
const components = [
  { id: 'root', component: 'Column', children: ['heading', 'flow', 'choices'] },
  { id: 'heading', component: 'Text', text: '요청이 이동하는 경로' },
  {
    id: 'flow',
    component: 'FlowDiagram',
    title: '실행 흐름',
    nodes: [
      { id: 'ui', label: '화면', detail: '사용자의 요청' },
      { id: 'adapter', label: '연결 계층', detail: 'CLI의 차이를 처리', action },
    ],
    edges: [{ from: 'ui', to: 'adapter', label: '요청' }],
  },
  {
    id: 'choices',
    component: 'ChoiceCards',
    title: '검토할 방식',
    choices: [
      {
        id: 'separate',
        label: '분리',
        detail: '각 CLI를 독립적으로 연결',
        action: { event: { name: 'choose_design', context: { choiceId: 'separate' } } },
      },
    ],
  },
];
const create = { version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog } };
const update = { version: '1.0', updateComponents: { surfaceId: 's', components } };
const wire = (messages) =>
  '앞 설명\n```a2ui\n' + messages.map(JSON.stringify).join('\n') + '\n```\n뒤 설명';

test('streaming A2UI renders complete messages in prose order and canonical actions retain provenance', () => {
  const text = wire([create, update]);
  const split = text.indexOf('연결 계층');
  const partial = parseA2uiText(text.slice(0, split), false);
  assert.equal(partial.pending, true);
  assert.deepEqual(partial.errors, []);
  assert.equal(
    partial.blocks.some(
      (block) => block.kind === 'text' && block.text.includes('updateComponents'),
    ),
    false,
  );
  const result = parseA2uiText(text, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.pending, false);
  assert.deepEqual(
    result.blocks.map((block) => block.kind),
    ['text', 'surface', 'text'],
  );
  assert.equal(result.blocks[1].surface.components[2].nodes[1].label, '연결 계층');
  const event = resolveA2uiAction(
    text,
    { surfaceId: 's', componentId: 'flow', itemId: 'adapter' },
    '2026-12-01T20:00:00.000Z',
  );
  assert.deepEqual(event, {
    version: '1.0',
    action: {
      name: 'explain_node',
      surfaceId: 's',
      sourceComponentId: 'flow',
      timestamp: '2026-12-01T20:00:00.000Z',
      context: { nodeId: 'adapter' },
      userMessage: '어댑터를 설명해줘',
    },
  });
  assert.match(
    resolveA2uiAction(text, { surfaceId: 's', componentId: 'choices', itemId: 'separate' }).action
      .userMessage,
    /분리/,
  );
  assert.throws(() =>
    resolveA2uiAction(text, { surfaceId: 's', componentId: 'flow', itemId: 'unknown' }),
  );
});

test('invalid records, references and executable/function-shaped payloads fail visibly', () => {
  const badComponent = (change) => ({
    version: '1.0',
    updateComponents: { surfaceId: 's', components: change(structuredClone(components)) },
  });
  for (const messages of [
    [{ ...create, version: 'v1.0' }, update],
    [
      {
        version: '1.0',
        createSurface: { surfaceId: 's', catalogId: 'https://untrusted.example/catalog' },
      },
      update,
    ],
    [
      create,
      badComponent((componentList) => {
        componentList[1].text = { '@path': '/text' };
        return componentList;
      }),
    ],
    [
      create,
      badComponent((componentList) => {
        componentList[0].children = ['root'];
        return componentList;
      }),
    ],
    [
      create,
      badComponent((componentList) => {
        componentList[0].children = ['missing'];
        return componentList;
      }),
    ],
    [
      create,
      badComponent((componentList) => {
        componentList[2].edges[0].to = 'missing';
        return componentList;
      }),
    ],
    [
      create,
      badComponent((componentList) => {
        componentList[2].nodes[1].action = {
          functionCall: { '@call': 'openUrl', args: { url: 'javascript:alert(1)' } },
        };
        return componentList;
      }),
    ],
    [
      create,
      badComponent((componentList) => {
        componentList[1].component = 'Html';
        componentList[1].html = '<script>alert(1)</script>';
        return componentList;
      }),
    ],
    [create, create, update],
    [
      create,
      { version: '1.0', updateDataModel: { surfaceId: 's', path: '/text', value: 'unsupported' } },
    ],
    [update],
  ]) {
    const text = wire(messages);
    assert.ok(parseA2uiText(text, true).errors.length > 0, text);
    assert.throws(() =>
      resolveA2uiAction(text, { surfaceId: 's', componentId: 'flow', itemId: 'adapter' }),
    );
  }
  assert.ok(parseA2uiText('```a2ui\n{broken}\n```', true).errors.length);
  assert.ok(parseA2uiText('```a2ui\n' + JSON.stringify(create), true).errors.length);
  assert.equal(parseA2uiText('본문\n```a2', false).pending, true);
});

test('updates replace components, deletion removes surfaces, and fenced ordinary code stays text', () => {
  const replacement = {
    version: '1.0',
    updateComponents: {
      surfaceId: 's',
      components: [{ id: 'heading', component: 'Text', text: '변경된 설명' }],
    },
  };
  const result = parseA2uiText(wire([create, update, replacement]), true);
  assert.deepEqual(result.errors, []);
  assert.equal(
    result.blocks[1].surface.components.find((component) => component.id === 'heading').text,
    '변경된 설명',
  );
  const unmounted = {
    version: '1.0',
    updateComponents: {
      surfaceId: 's',
      components: [{ id: 'root', component: 'Column', children: ['heading'] }],
    },
  };
  assert.throws(
    () =>
      resolveA2uiAction(wire([create, update, unmounted]), {
        surfaceId: 's',
        componentId: 'flow',
        itemId: 'adapter',
      }),
    /표시되지/,
  );
  const deleted = parseA2uiText(
    wire([create, update, { version: '1.0', deleteSurface: { surfaceId: 's' } }]),
    true,
  );
  assert.deepEqual(deleted.errors, []);
  assert.equal(
    deleted.blocks.some((block) => block.kind === 'surface'),
    false,
  );
  const literal = '````markdown\n```a2ui\nnot protocol\n```\n````';
  assert.deepEqual(parseA2uiText(literal, true), {
    blocks: [{ kind: 'text', text: literal }],
    errors: [],
    pending: false,
  });
});

test('catalog declares the implemented profile and finite graph bounds apply', async () => {
  const schema = JSON.parse(await readFile('docs/a2ui-catalog.json', 'utf8'));
  assert.equal(schema.protocolVersion, '1.0');
  assert.equal(schema.catalogId, catalog);
  assert.deepEqual(Object.keys(schema.components).sort(), [
    'ChoiceCards',
    'Column',
    'FlowDiagram',
    'Text',
  ]);
  const tooMany = structuredClone(components);
  tooMany[2].nodes = Array.from({ length: 33 }, (_, index) => ({
    id: `n${index}`,
    label: 'n',
    detail: 'd',
  }));
  assert.ok(
    parseA2uiText(
      wire([create, { version: '1.0', updateComponents: { surfaceId: 's', components: tooMany } }]),
      true,
    ).errors.length,
  );
});

test('shared acyclic component graphs cannot expand into excessive rendered instances', () => {
  const shared = [{ id: 'root', component: 'Column', children: ['level0a', 'level0b'] }];
  for (let level = 0; level < 10; level++) {
    for (const branch of ['a', 'b']) {
      shared.push({
        id: `level${level}${branch}`,
        component: 'Column',
        children: level === 9 ? ['leaf'] : [`level${level + 1}a`, `level${level + 1}b`],
      });
    }
  }
  shared.push({ id: 'leaf', component: 'Text', text: 'Repeated content' });
  const result = parseA2uiText(
    wire([create, { version: '1.0', updateComponents: { surfaceId: 's', components: shared } }]),
    true,
  );
  assert.ok(result.errors.some((error) => error.includes('표시 개수')));
  assert.equal(
    result.blocks.some((block) => block.kind === 'surface'),
    false,
  );
});
