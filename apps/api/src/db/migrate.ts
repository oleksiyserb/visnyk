/**
 * Applies migrations with drizzle-orm rather than drizzle-kit, which is a build tool and
 * is not in the runtime image. Run before the server starts; see the entrypoint.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const url = process.env['DATABASE_URL'];
if (!url) {
  process.stderr.write('DATABASE_URL is not set\n');
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });

try {
  await migrate(drizzle(pool), { migrationsFolder: process.argv[2] ?? 'drizzle' });
  process.stdout.write('migrations applied\n');
} catch (error) {
  process.stderr.write(`migrations failed: ${String(error)}\n`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
