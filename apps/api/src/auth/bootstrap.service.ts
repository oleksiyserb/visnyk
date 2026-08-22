import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { users } from '../db/schema/index.js';
import { MIN_PASSWORD_LENGTH, hashPassword } from './password.js';

/** Creates the first Server Admin on an empty instance, then never fires again. */
@Injectable()
export class BootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Bootstrap');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const identifier = this.config.VISNYK_BOOTSTRAP_ADMIN_IDENTIFIER;
    const password = this.config.VISNYK_BOOTSTRAP_ADMIN_PASSWORD;
    if (!identifier || !password) return;

    if (password.length < MIN_PASSWORD_LENGTH) {
      this.logger.error(`bootstrap password must be at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }

    const [existing] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.isServerAdmin, true))
      .limit(1);
    if (existing) {
      this.logger.warn('a Server Admin already exists; remove the bootstrap variables from .env');
      return;
    }

    await this.db.insert(users).values({
      identifier,
      passwordHash: await hashPassword(password),
      isServerAdmin: true,
      updatedAt: sql`now()`,
    });
    this.logger.log(`created Server Admin "${identifier}" — it must enrol TOTP at first login`);
  }
}
