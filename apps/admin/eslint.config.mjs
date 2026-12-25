import { defineConfig } from '@vben/eslint-config';

export default defineConfig([
  {
    files: ['**/*.test.ts', '**/*.spec.ts'],
    rules: {
      'vue/one-component-per-file': 'off',
      'vue/require-default-prop': 'off',
    },
  },
]);
