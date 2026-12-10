const js = require('@eslint/js')
const { defineConfig } = require('eslint/config')
const prettier = require('eslint-config-prettier')
const tseslint = require('typescript-eslint')

module.exports = defineConfig([
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { varsIgnorePattern: '^_', argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
    },
  },
  prettier,
  {
    ignores: ['**/lib/*', '**/dist/*', '**/*.js', 'apps/monitor/deploy/*'],
  },
])
