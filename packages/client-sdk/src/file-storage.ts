import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ClientStorage, StoredState } from './types.js';

/**
 * Plain-file storage, good enough for a desktop app whose config directory is already
 * user-private. For anything stricter, back ClientStorage onto the OS keychain instead.
 */
export function fileStorage(path: string): ClientStorage {
  return {
    async read(): Promise<StoredState | null> {
      try {
        return JSON.parse(await readFile(path, 'utf8')) as StoredState;
      } catch {
        return null;
      }
    },
    async write(state: StoredState): Promise<void> {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    },
    async clear(): Promise<void> {
      await rm(path, { force: true });
    },
  };
}

/** For tests and for apps that keep credentials somewhere else entirely. */
export function memoryStorage(initial: StoredState | null = null): ClientStorage {
  let state = initial;
  return {
    read: async () => state,
    write: async (next) => {
      state = next;
    },
    clear: async () => {
      state = null;
    },
  };
}
