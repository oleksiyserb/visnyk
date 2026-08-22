import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@visnyk/schemas': fileURLToPath(new URL('../../packages/schemas/src/index.ts', import.meta.url)),
    },
  },
});
