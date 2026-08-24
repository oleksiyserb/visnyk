import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from '../db/schema/index.js';

export type TestDatabase = NodePgDatabase<typeof schema>;

const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgres://visnyk:visnyk@localhost:5432/visnyk_test';

const MIGRATIONS = fileURLToPath(new URL('../../drizzle', import.meta.url));

let pool: pg.Pool | undefined;
let db: TestDatabase | undefined;

export async function testDb(): Promise<TestDatabase> {
  if (db) return db;
  pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 4 });
  db = drizzle(pool, { schema, casing: 'snake_case' });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db;
}

export async function closeTestDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
  db = undefined;
}

/** Truncate every table between cases, so ordering never leaks state. */
export async function resetTestDb(): Promise<void> {
  const database = await testDb();
  await database.execute(sql`
    truncate table
      audit_log, login_attempts, upload_sessions, artifact_downloads_daily, artifacts, releases, installations, enrollments,
      publishers, product_signing_keys, product_admins, product_dependencies, products, sessions, users
    restart identity cascade
  `);
}
