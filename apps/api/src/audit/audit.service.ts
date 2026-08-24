import { Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE, type Database } from '../db/client.js';
import { auditLog } from '../db/schema/index.js';
import { principalLabel, type Principal } from '../auth/principal.js';

export interface AuditEntry {
  action: string;
  productId?: string | undefined;
  targetType?: string | undefined;
  targetId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  ip?: string | undefined;
  requestId?: string | undefined;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async record(principal: Principal | null, entry: AuditEntry): Promise<void> {
    await this.write({
      actorType: principal?.kind ?? 'system',
      actorId: this.actorIdOf(principal),
      actorLabel: principal ? principalLabel(principal) : 'system',
      ...entry,
    });
  }

  /** For events with no authenticated actor yet, such as a failed login. */
  async recordAnonymous(entry: AuditEntry & { actorLabel: string }): Promise<void> {
    await this.write({ actorType: 'system', actorId: null, ...entry });
  }

  private actorIdOf(principal: Principal | null): string | null {
    if (!principal) return null;
    switch (principal.kind) {
      case 'user':
        return principal.userId;
      case 'publisher':
        return principal.publisherId;
      case 'installation':
        return principal.installationId;
      case 'device':
        return principal.deviceId;
    }
  }

  private async write(values: typeof auditLog.$inferInsert): Promise<void> {
    try {
      await this.db.insert(auditLog).values(values);
    } catch (error) {
      // An audit write must never take down the action it was recording.
      this.logger.error(`failed to record "${values.action}": ${String(error)}`);
    }
  }
}
