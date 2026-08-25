/**
 * Sets an account's password from the terminal, for when the only Server Admin is locked
 * out. Bootstrap only fires on an empty instance and changing a password needs the old
 * one, so without this there is no way back in. Read from stdin, so it never reaches the
 * shell's history.
 *
 *   pnpm --filter @visnyk/api reset-password -- <identifier> [--clear-totp]
 *   docker compose exec api node dist/ops/reset-password.js <identifier>
 */
import { createInterface } from 'node:readline/promises';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { MIN_PASSWORD_LENGTH, hashPassword } from '../auth/password.js';
import { loadConfig } from '../config.js';
import * as schema from '../db/schema/index.js';

const identifier = process.argv[2];
const clearTotp = process.argv.includes('--clear-totp');
if (!identifier) {
  console.error('usage: reset-password.ts <identifier> [--clear-totp]');
  process.exit(2);
}

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const db = drizzle(pool, { schema, casing: 'snake_case' });

const [account] = await db
  .select({ id: schema.users.id, totp: schema.users.totpSecret })
  .from(schema.users)
  .where(eq(schema.users.identifier, identifier))
  .limit(1);

if (!account) {
  console.error(`no account named "${identifier}"`);
  await pool.end();
  process.exit(1);
}

/** Typed at a terminal it is asked for twice and never echoed; piped in, it is one line. */
async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8').split('\n')[0]?.trimEnd() ?? '';
  }

  const prompt = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  // readline echoes what it reads, and a password is the one thing that must not appear.
  (prompt as unknown as { _writeToOutput(text: string): void })._writeToOutput = (text) => {
    if (text.endsWith(': ')) process.stderr.write(text);
  };

  const first = await prompt.question(
    `new password for "${identifier}" (min ${MIN_PASSWORD_LENGTH}): `,
  );
  process.stderr.write('\n');
  const second = await prompt.question('again: ');
  process.stderr.write('\n');
  prompt.close();

  if (first !== second) {
    console.error('the two entries differ; nothing changed');
    await pool.end();
    process.exit(1);
  }
  return first;
}

const next = await readPassword();

if (next.length < MIN_PASSWORD_LENGTH) {
  console.error(`at least ${MIN_PASSWORD_LENGTH} characters; nothing changed`);
  await pool.end();
  process.exit(1);
}

await db.transaction(async (tx) => {
  await tx
    .update(schema.users)
    .set({
      passwordHash: await hashPassword(next),
      ...(clearTotp ? { totpSecret: null, totpConfirmedAt: null } : {}),
      updatedAt: sql`now()`,
    })
    .where(eq(schema.users.id, account.id));

  // Whoever held a session before this does not hold one after it.
  await tx.delete(schema.sessions).where(eq(schema.sessions.userId, account.id));
});

console.log(`password set for "${identifier}"; existing sessions were dropped`);
if (account.totp && !clearTotp) {
  console.log('TOTP is still enrolled -- the code from your authenticator is still required');
}
if (clearTotp) console.log('TOTP was cleared -- you will be asked to enrol again at first login');

await pool.end();
