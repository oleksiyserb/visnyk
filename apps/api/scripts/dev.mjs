import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * tsx cannot run this server: esbuild does not implement `emitDecoratorMetadata`, so every
 * Nest constructor loses `design:paramtypes` and dependency injection resolves nothing.
 * tsc emits it, so the compiler watches and node restarts on what it writes.
 */
const api = dirname(dirname(fileURLToPath(import.meta.url)));
const entry = join(api, 'dist', 'main.js');
// The compiler is run as a script, not through a .cmd shim: Node refuses to spawn those.
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');

const children = [];
const stop = (code) => {
  for (const child of children) child.kill();
  process.exit(code);
};

const compiler = spawn(
  process.execPath,
  [tsc, '-p', 'tsconfig.json', '--watch', '--preserveWatchOutput'],
  { cwd: api, stdio: 'inherit' },
);
children.push(compiler);
compiler.on('exit', (code) => stop(code ?? 0));

// The first compile has to land before there is anything to run.
const waitForEntry = setInterval(() => {
  if (!existsSync(entry)) return;
  clearInterval(waitForEntry);

  const server = spawn(
    process.execPath,
    ['--env-file=../../.env', '--watch', '--watch-preserve-output', entry],
    { cwd: api, stdio: 'inherit' },
  );
  children.push(server);
  server.on('exit', (code) => stop(code ?? 0));
}, 300);

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));
