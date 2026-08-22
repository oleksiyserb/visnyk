import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { CONFIG, loadConfig, type Config } from '../config.js';
import * as schema from './schema/index.js';

export type Database = NodePgDatabase<typeof schema>;

export const DATABASE = Symbol('visnyk.database');
export const PG_POOL = Symbol('visnyk.pgPool');

@Global()
@Module({
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    {
      provide: PG_POOL,
      inject: [CONFIG],
      useFactory: (config: Config) =>
        new pg.Pool({
          connectionString: config.DATABASE_URL,
          max: 20,
          idleTimeoutMillis: 30_000,
          // Every request costs one token lookup (ADR-0004), so a slow connect must fail fast.
          connectionTimeoutMillis: 5_000,
        }),
    },
    {
      provide: DATABASE,
      inject: [PG_POOL],
      useFactory: (pool: pg.Pool): Database => drizzle(pool, { schema, casing: 'snake_case' }),
    },
  ],
  exports: [CONFIG, DATABASE, PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
