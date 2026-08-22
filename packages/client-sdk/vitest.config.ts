import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@visnyk/schemas': fileURLToPath(new URL('../schemas/src/index.ts', import.meta.url)),
      '@visnyk/manifest': fileURLToPath(new URL('../manifest/src/index.ts', import.meta.url)),
    },
  },
});
