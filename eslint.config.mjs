import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', '**/astryx-themes.js', 'themes/**', 'src/themes/**'] },
  js.configs.recommended,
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
      // The Astryx rules in AGENTS.md: components do layout, tokens do colour and size.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'JSXOpeningElement[name.type="JSXIdentifier"][name.name=/^[a-z]/]:not([name.name=/^(svg|g|rect|text|tspan|path|circle|line|title|defs|pattern|marker)$/])',
          message:
            'Use an Astryx component instead of a raw HTML element (AGENTS.md). SVG drawing elements are allowed.',
        },
        {
          selector: 'Literal[value=/^#[0-9a-fA-F]{3,8}$/]',
          message:
            'Use a colour token such as var(--color-text-primary) instead of a raw hex colour.',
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
          message:
            'Match letter and digit shortcuts with event.code, so they work under any input source.',
        },
        {
          selector: 'BinaryExpression[left.property.name="key"][right.value=/^[a-zA-Z0-9]$/]',
          message:
            'Match letter and digit shortcuts with event.code, so they work under any input source.',
        },
      ],
    },
  },
);
