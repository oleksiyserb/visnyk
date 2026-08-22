#!/usr/bin/env node
/**
 * Checks that the database and the artifact store still agree.
 *
 *   pnpm --filter @visnyk/api verify:storage
 *   pnpm --filter @visnyk/api verify:storage -- --deep
 *
 * Exits non-zero when any row points at bytes that are not there, which is the
 * condition that makes a restore quietly broken.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { loadConfig } from '../config.js';
import * as schema from '../db/schema/index.js';
import { FilesystemStorage } from '../storage/storage.driver.js';
import { StorageCheckService, isRestorable } from './storage-check.service.js';

const config = loadConfig();
const deep = process.argv.includes('--deep');

const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const db = drizzle(pool, { schema, casing: 'snake_case' });
const report = await new StorageCheckService(db, new FilesystemStorage(config)).run(deep);

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

process.stdout.write(
  [
    `artifacts checked   ${report.checkedArtifacts}`,
    `referenced bytes    ${mb(report.referencedBytes)}`,
    `orphaned files      ${report.orphaned.length} (${mb(report.orphanedBytes)})`,
    `incoming files      ${report.incomingFiles}`,
    `hashes verified     ${report.deep ? 'yes' : 'no (pass --deep)'}`,
    '',
  ].join('\n'),
);

if (report.orphaned.length > 0) {
  process.stdout.write(
    'Files nothing references. Expected after a publish that overlapped a backup;\n' +
      'safe to delete once you know no restore in flight needs them:\n' +
      report.orphaned.map((o) => `  ${o.key}  ${mb(o.bytes)}`).join('\n') +
      '\n\n',
  );
}

if (!isRestorable(report)) {
  process.stderr.write(
    `${report.dangling.length} artifact(s) the database claims but the store does not have.\n` +
      'Downloads of these will fail. Restore the missing bytes or yank the release:\n' +
      report.dangling
        .map(
          (d) =>
            `  ${d.reason.padEnd(10)} ${d.product} ${d.version} ${d.target}\n` +
            `             ${d.storageKey}\n` +
            `             expected ${d.expectedBytes} bytes, found ${d.actualBytes ?? 'nothing'}`,
        )
        .join('\n') +
      '\n',
  );
  process.exitCode = 1;
} else {
  process.stdout.write('Database and artifact store agree.\n');
}

await pool.end();
