import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Starts the built server and waits for it to answer. Nothing else does: every test
 * constructs the one service it is about, so a provider missing from a module -- the
 * commonest way to break this -- passes the whole suite and fails at startup.
 *
 * It cannot be a vitest case. Vitest compiles with esbuild, which does not emit decorator
 * metadata, so dependency injection resolves nothing there and every module looks broken.
 * The same reason `tsx` cannot run this server. See ADR-0014 and issue #63.
 */
const api = dirname(dirname(fileURLToPath(import.meta.url)));
const port = 3999;

const env = {
  ...process.env,
  PORT: String(port),
  NODE_ENV: 'development',
  DATABASE_URL:
    process.env.TEST_DATABASE_URL ?? 'postgres://visnyk:visnyk@localhost:5432/visnyk_test',
  VISNYK_PUBLIC_URL: `http://localhost:${port}`,
  VISNYK_SECRET_KEY: 'a'.repeat(32),
  VISNYK_MANIFEST_KEY: process.env.VISNYK_MANIFEST_KEY ?? 'b'.repeat(43),
  VISNYK_STORAGE_DIR: mkdtempSync(join(tmpdir(), 'visnyk-smoke-')),
};

// Deleted rather than blanked: these are optional, and an empty string is a value that
// fails validation rather than an absent one.
delete env.VISNYK_BOOTSTRAP_ADMIN_IDENTIFIER;
delete env.VISNYK_BOOTSTRAP_ADMIN_PASSWORD;

const server = spawn(process.execPath, [join(api, 'dist', 'main.js')], { cwd: api, env });
let output = '';
for (const stream of [server.stdout, server.stderr]) {
  stream.on('data', (chunk) => {
    output += chunk;
  });
}

const deadline = Date.now() + 60_000;
let alive = false;

while (!alive && Date.now() < deadline && server.exitCode === null) {
  try {
    const response = await fetch(`http://localhost:${port}/health/live`, {
      signal: AbortSignal.timeout(2000),
    });
    alive = response.ok;
    await response.body?.cancel().catch(() => undefined);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

server.kill();

if (alive) {
  process.stdout.write('the server starts and answers\n');
} else {
  process.stderr.write(`${output}\nthe server never answered on :${port}\n`);
  process.exitCode = 1;
}
