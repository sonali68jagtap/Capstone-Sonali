import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import playwright from 'eslint-plugin-playwright';

export default tseslint.config(
  { ignores: ['node_modules', 'playwright-report', 'test-results', 'allure-*', 'blob-report', 'all-blob-reports', '.claude'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ...playwright.configs['flat/recommended'],
    files: ['tests/**/*.ts'],
    rules: {
      ...playwright.configs['flat/recommended'].rules,
      // Skips are only used with a condition (missing credentials / opt-in write tests)
      'playwright/no-skipped-test': ['error', { allowConditional: true }],
      // Conditionals are used only to guard cleanup of created resources
      'playwright/no-conditional-in-test': 'off',
    },
  },
  {
    // Missing awaits in page objects and fixtures are as harmful as in tests.
    files: ['src/**/*.ts'],
    plugins: { playwright },
    rules: { 'playwright/missing-playwright-await': 'error' },
  },
  {
    // Type-aware checks: a promise that is never awaited makes steps run out of order.
    files: ['**/*.ts'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
