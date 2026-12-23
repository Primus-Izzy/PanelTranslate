const { defineConfig, globalIgnores } = require('eslint/config');
const js = require('@eslint/js');
const globals = require('globals');
const prettier = require('eslint-config-prettier/flat');
const tseslint = require('typescript-eslint');

module.exports = defineConfig([
  globalIgnores(['dist/', 'dist-live/', 'coverage/', '**/*.js']),
  js.configs.recommended,
  tseslint.configs.recommended,
  // Prettier decides the format, so this turns off the rules that would argue with it.
  prettier,
  {
    languageOptions: {
      // With these names known, `status = 'done'` without a declaration is an error. TypeScript
      // accepts it, and the line would write to window.status.
      globals: { ...globals.browser, ...globals.node, ...globals.webextensions },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
]);
