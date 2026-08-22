import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@visnyk/schemas': fileURLToPath(new URL('../../packages/schemas/src/index.ts', import.meta.url)),
      '@visnyk/manifest': fileURLToPath(new URL('../../packages/manifest/src/index.ts', import.meta.url)),
    },
  },
  test: {
    // Integration tests share one database and truncate between cases.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
