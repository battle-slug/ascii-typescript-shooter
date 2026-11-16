import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __DEV_TOOLS__: 'true',
    __BUILD_KIND__: JSON.stringify('dev'),
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/fixtures/**', 'node_modules/**'],
  },
});
