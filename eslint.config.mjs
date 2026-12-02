import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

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
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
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
    },
  },
);
