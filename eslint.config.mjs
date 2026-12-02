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

// The Astryx rules in AGENTS.md (components do layout, tokens do colour and size), plus shortcut and wording rules.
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

// File names are kebab-case; a tiny local rule instead of a new plugin.
const local = {
  rules: {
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
      // No `any`: not written, not received from a catch or promise rejection, not hidden by a ts comment.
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
      // Output may hold paths, prompts or tokens; logging needs a redaction policy first.
      'no-console': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      // A cast hides a wrong shape; narrow with a check instead. `as const` stays allowed.
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // Hooks in a fixed order, and effects that list every value they read (no stale closures).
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
    // Design previews are mock screens; their sample text may say 세션.
    files: [
      'src/renderer/*-preview.tsx',
      'src/renderer/*-preview-*.ts',
      'src/renderer/preview-model.ts',
    ],
    rules: { 'no-restricted-syntax': rendererSyntax({ wording: false }) },
  },
  {
    // Astryx has no sandboxed frame or plain image: the Viewer must isolate agent HTML and show images uncropped.
    files: ['src/renderer/artifact-viewer.tsx'],
    rules: { 'no-restricted-syntax': rendererSyntax({ elements: ['iframe', 'img'] }) },
  },
);
