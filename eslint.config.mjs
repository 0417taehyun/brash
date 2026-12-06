import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

const svgElements = [
  'svg',
  'g',
  'rect',
  'text',
  'tspan',
  'path',
  'circle',
  'line',
  'title',
  'defs',
  'pattern',
  'marker',
];
const shortcutMessage =
  'Match letter and digit shortcuts with event.code, so they work under any input source.';
const wordingMessage = 'The screen says 대화, never 세션 (GLOSSARY.md).';

function rendererSyntax({ elements = [], wording = true } = {}) {
  const allowed = [...svgElements, ...elements].join('|');
  return [
    'error',
    {
      selector: `JSXOpeningElement[name.type="JSXIdentifier"][name.name=/^[a-z]/]:not([name.name=/^(${allowed})$/])`,
      message:
        'Use an Astryx component instead of a raw HTML element (AGENTS.md). SVG drawing elements are allowed.',
    },
    {
      selector: 'Literal[value=/^#[0-9a-fA-F]{3,8}$/]',
      message: 'Use a colour token such as var(--color-text-primary) instead of a raw hex colour.',
    },
    {
      selector:
        'JSXAttribute[name.name="style"] Property:not([key.name=/^(flex|flexGrow|flexShrink|opacity|zIndex|order|fontWeight|lineHeight)$/]) > Literal[value>0]',
      message: 'Use a spacing or size token instead of a raw pixel number in style.',
    },
    {
      selector: 'JSXAttribute[name.name="style"] Literal[value=/\\d(px|rem|em)\\b/]',
      message: 'Use a spacing or size token instead of a raw px, rem or em value in style.',
    },
    {
      selector:
        'MemberExpression[object.property.name="key"][property.name=/^to(Lower|Upper)Case$/]',
      message: shortcutMessage,
    },
    {
      selector: 'BinaryExpression[left.property.name="key"][right.value=/^[a-zA-Z0-9]$/]',
      message: shortcutMessage,
    },
    ...(wording
      ? [
          { selector: 'Literal[value=/세션/]', message: wordingMessage },
          { selector: 'TemplateElement[value.raw=/세션/]', message: wordingMessage },
          { selector: 'JSXText[value=/세션/]', message: wordingMessage },
        ]
      : []),
  ];
}

const abbreviations = new Map(
  Object.entries({
    acc: 'accumulator',
    arg: 'argument',
    args: 'arguments',
    arr: 'array',
    attr: 'attribute',
    attrs: 'attributes',
    btn: 'button',
    cb: 'callback',
    cfg: 'configuration',
    cnt: 'count',
    conf: 'configuration',
    config: 'configuration',
    ctx: 'context',
    cur: 'current',
    curr: 'current',
    db: 'database',
    dest: 'destination',
    dir: 'directory',
    dirs: 'directories',
    doc: 'document',
    docs: 'documents',
    dst: 'destination',
    el: 'element',
    elem: 'element',
    env: 'environment',
    err: 'error',
    ev: 'event',
    evt: 'event',
    ext: 'extension',
    fn: 'function',
    func: 'function',
    idx: 'index',
    img: 'image',
    len: 'length',
    lib: 'library',
    max: 'maximum',
    mgr: 'manager',
    min: 'minimum',
    mod: 'module',
    ms: 'milliseconds',
    msg: 'message',
    num: 'number',
    obj: 'object',
    opt: 'option',
    opts: 'options',
    param: 'parameter',
    params: 'parameters',
    pid: 'processId',
    pkg: 'package',
    pos: 'position',
    prev: 'previous',
    prop: 'property',
    props: 'properties',
    ref: 'reference',
    refs: 'references',
    req: 'request',
    res: 'response',
    ret: 'result',
    sep: 'separator',
    src: 'source',
    str: 'string',
    temp: 'temporary',
    tmp: 'temporary',
    util: 'utility',
    utils: 'utilities',
    val: 'value',
    vals: 'values',
    ver: 'version',
  }),
);
const coordinateNames = new Set(['x', 'y']);
const wordsOf = (name) => name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [];
function bindingIdentifiers(pattern) {
  if (!pattern) return [];
  if (pattern.type === 'Identifier') return [pattern];
  if (pattern.type === 'AssignmentPattern') return bindingIdentifiers(pattern.left);
  if (pattern.type === 'RestElement') return bindingIdentifiers(pattern.argument);
  if (pattern.type === 'ArrayPattern') return pattern.elements.flatMap(bindingIdentifiers);
  if (pattern.type === 'ObjectPattern')
    return pattern.properties.flatMap((property) =>
      bindingIdentifiers(property.type === 'RestElement' ? property : property.value),
    );
  if (pattern.type === 'TSParameterProperty') return bindingIdentifiers(pattern.parameter);
  return [];
}
const designPreviewFilesWhoseSampleTextMaySaySession = [
  'src/renderer/*-preview.tsx',
  'src/renderer/*-preview-*.ts',
  'src/renderer/preview-model.ts',
];
const viewerFilesThatIsolateAgentHtmlInFramesAndShowImagesUncropped = [
  'src/renderer/artifact-viewer.tsx',
];
const filesOtherSessionsAreEditingThatAwaitCommentAndNameCleanup = [
  'scripts/compat.mjs',
  'src/adapters/claude-history-evidence.ts',
  'src/adapters/cli-history.ts',
  'src/adapters/codex-history.ts',
  'src/adapters/compatibility.ts',
  'src/adapters/history-evidence.ts',
  'src/adapters/history-extraction.ts',
  'src/adapters/model-catalog.ts',
  'src/adapters/providers/claude.ts',
  'src/adapters/providers/codex.ts',
  'src/adapters/providers/index.ts',
  'src/adapters/skills.ts',
  'src/application/desktop-service.ts',
  'src/contracts/compatibility.ts',
  'src/contracts/desktop.ts',
  'src/contracts/history-evidence.ts',
  'src/renderer/cli-history.tsx',
  'src/renderer/desktop-app.tsx',
  'src/renderer/historical-workspace.tsx',
  'src/renderer/history-observability.tsx',
  'src/renderer/live-observation.tsx',
  'src/renderer/locale.ts',
  'src/renderer/request-breakdown.tsx',
  'src/renderer/request-model.ts',
  'src/renderer/swimlane-labels.ts',
  'src/renderer/swimlane-model.ts',
  'src/renderer/swimlane-parts.tsx',
  'tests/compatibility.test.mjs',
  'tests/history-evidence.test.mjs',
  'tests/history.test.mjs',
  'tests/swimlane.test.mjs',
];
const local = {
  rules: {
    'no-comments': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        for (const comment of context.sourceCode.getAllComments())
          if (comment.type !== 'Shebang')
            context.report({
              loc: comment.loc,
              message: 'No comments: name things so the code explains itself.',
            });
        return {};
      },
    },
    'no-abbreviations': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        const check = (identifier) => {
          if (!identifier || identifier.type !== 'Identifier') return;
          const name = identifier.name;
          if (/^[a-zA-Z]$/.test(name) && !coordinateNames.has(name))
            return context.report({
              node: identifier,
              message: `Name "${name}" with a full word, not a single letter.`,
            });
          for (const word of wordsOf(name)) {
            const full = abbreviations.get(word.toLowerCase());
            if (full)
              return context.report({
                node: identifier,
                message: `Write "${word}" in "${name}" in full: ${full}.`,
              });
          }
        };
        const checkParameters = (node) => node.params.flatMap(bindingIdentifiers).forEach(check);
        return {
          VariableDeclarator: (node) => bindingIdentifiers(node.id).forEach(check),
          FunctionDeclaration: (node) => {
            check(node.id);
            checkParameters(node);
          },
          FunctionExpression: checkParameters,
          ArrowFunctionExpression: checkParameters,
          CatchClause: (node) => bindingIdentifiers(node.param).forEach(check),
          ClassDeclaration: (node) => check(node.id),
          MethodDefinition: (node) => node.computed || check(node.key),
          PropertyDefinition: (node) => node.computed || check(node.key),
          TSTypeAliasDeclaration: (node) => check(node.id),
          TSInterfaceDeclaration: (node) => check(node.id),
          TSEnumDeclaration: (node) => check(node.id),
          ImportDefaultSpecifier: (node) => check(node.local),
          ImportNamespaceSpecifier: (node) => check(node.local),
          ImportSpecifier: (node) => node.imported.name === node.local.name || check(node.local),
        };
      },
    },
    'kebab-case-file': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        const name = context.filename.split(/[\\/]/).pop();
        if (!/^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+)+$/.test(name))
          context.report({
            loc: { line: 1, column: 0 },
            message: `Use a kebab-case file name: ${name}`,
          });
        return {};
      },
    },
  },
};

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', '**/astryx-themes.js', 'themes/**', 'src/themes/**'] },
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.mjs', 'scripts/**/*.mjs'],
    plugins: { local },
    rules: { 'local/kebab-case-file': 'error' },
  },
  {
    files: ['**/*.{ts,tsx,mjs,cjs,js}'],
    ignores: filesOtherSessionsAreEditingThatAwaitCommentAndNameCleanup,
    plugins: { local },
    rules: { 'local/no-comments': 'error', 'local/no-abbreviations': 'error' },
  },
  {
    files: ['**/*.mjs', '**/*.cjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { ...globals.browser },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': ['error', { fixToUnknown: true }],
      '@typescript-eslint/use-unknown-in-catch-callback-variable': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-expect-error': true, 'ts-ignore': true, 'ts-nocheck': true, 'ts-check': false },
      ],
      '@typescript-eslint/no-meaningless-void-operator': 'error',
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'default', format: ['camelCase'], leadingUnderscore: 'allow' },
        { selector: 'variable', format: ['camelCase', 'PascalCase', 'UPPER_CASE'] },
        { selector: 'function', format: ['camelCase', 'PascalCase'] },
        { selector: 'typeLike', format: ['PascalCase'] },
        {
          selector: ['objectLiteralProperty', 'typeProperty', 'objectLiteralMethod', 'import'],
          format: null,
        },
      ],
      'no-console': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-restricted-globals': [
        'error',
        {
          name: 'process',
          message: 'Renderer must use the narrow IPC contract, not Node process APIs.',
        },
        { name: 'require', message: 'Renderer cannot load runtime Node modules.' },
        { name: 'Buffer', message: 'Use browser data types in renderer.' },
        { name: '__dirname', message: 'Filesystem paths belong in main/adapters.' },
        { name: '__filename', message: 'Filesystem paths belong in main/adapters.' },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'globalThis',
          property: 'process',
          message: 'Renderer cannot access Node process APIs.',
        },
        { object: 'window', property: 'require', message: 'Renderer cannot load Node modules.' },
      ],
      'no-restricted-syntax': rendererSyntax(),
    },
  },
  {
    files: designPreviewFilesWhoseSampleTextMaySaySession,
    rules: { 'no-restricted-syntax': rendererSyntax({ wording: false }) },
  },
  {
    files: viewerFilesThatIsolateAgentHtmlInFramesAndShowImagesUncropped,
    rules: { 'no-restricted-syntax': rendererSyntax({ elements: ['iframe', 'img'] }) },
  },
);
