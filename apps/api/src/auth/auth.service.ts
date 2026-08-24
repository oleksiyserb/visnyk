import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../db/client.js';
import {
  devices,
  enrollments,
  installations,
  publishers,
  sessions,
  users,
} from '../db/schema/index.js';
import type { Principal } from './principal.js';
import { hashToken, isWellFormed, tokenKindOf } from './tokens.js';

/** Written back at most once a minute, so "last seen" costs no write amplification. */
const TOUCH_INTERVAL = sql`interval '1 minute'`;

@Injectable()
export class AuthService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Resolves a bearer credential to whoever is calling, or null. Every revocation path —
   * session, installation, enrollment, account — is checked here and nowhere else.
   */
  async resolve(token: string): Promise<Principal | null> {
    const kind = tokenKindOf(token);
    // A claim secret and a provisioning key are arguments to one endpoint each, never
    // bearer credentials -- resolving them here would make them one.
    if (kind === null || kind === 'claim' || kind === 'provisioning') return null;
    if (!isWellFormed(token, kind)) return null;

    const hash = hashToken(token);
    switch (kind) {
      case 'session':
        return this.resolveSession(hash);
      case 'installation':
        return this.resolveInstallation(hash);
      case 'publisher':
        return this.resolvePublisher(hash);
      case 'device':
        return this.resolveDevice(hash);
    }
  }

  private async resolveSession(hash: string): Promise<Principal | null> {
    const [row] = await this.db
      .select({
        sessionId: sessions.id,
        elevatedUntil: sessions.elevatedUntil,
        userId: users.id,
        identifier: users.identifier,
        isServerAdmin: users.isServerAdmin,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenHash, hash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, sql`now()`),
          eq(users.status, 'active'),
        ),
      )
      .limit(1);

    if (!row) return null;
    await this.touchSession(row.sessionId);
    return {
      kind: 'user',
      userId: row.userId,
      identifier: row.identifier,
      isServerAdmin: row.isServerAdmin,
      sessionId: row.sessionId,
      elevatedUntil: row.elevatedUntil,
    };
  }

  private async resolveInstallation(hash: string): Promise<Principal | null> {
    const [row] = await this.db
      .select({
        installationId: installations.id,
        enrollmentId: enrollments.id,
        productId: enrollments.productId,
        userId: enrollments.userId,
        channel: enrollments.channel,
      })
      .from(installations)
      .innerJoin(enrollments, eq(enrollments.id, installations.enrollmentId))
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(
        and(
          eq(installations.tokenHash, hash),
          eq(installations.status, 'active'),
          eq(enrollments.status, 'approved'),
          eq(users.status, 'active'),
        ),
      )
      .limit(1);

    if (!row) return null;
    await this.touchInstallation(row.installationId);
    return { kind: 'installation', ...row };
  }

  private async resolveDevice(hash: string): Promise<Principal | null> {
    const [row] = await this.db
      .select({
        deviceId: devices.id,
        productId: devices.productId,
        hardwareId: devices.hardwareId,
        channel: devices.channel,
      })
      .from(devices)
      .where(and(eq(devices.tokenHash, hash), eq(devices.status, 'active')))
      .limit(1);

    if (!row) return null;
    await this.touchDevice(row.deviceId);
    return { kind: 'device', ...row };
  }

  private async resolvePublisher(hash: string): Promise<Principal | null> {
    const [row] = await this.db
      .select({
        publisherId: publishers.id,
        productId: publishers.productId,
        name: publishers.name,
      })
      .from(publishers)
      .where(
        and(
          eq(publishers.tokenHash, hash),
          isNull(publishers.revokedAt),
          or(isNull(publishers.expiresAt), gt(publishers.expiresAt, sql`now()`)),
        ),
      )
      .limit(1);

    if (!row) return null;
    await this.touchPublisher(row.publisherId);
    return { kind: 'publisher', ...row };
  }

  private async touchSession(id: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ lastUsedAt: sql`now()` })
      .where(and(eq(sessions.id, id), lt(sessions.lastUsedAt, sql`now() - ${TOUCH_INTERVAL}`)));
  }

  private async touchInstallation(id: string): Promise<void> {
    await this.db
      .update(installations)
      .set({ lastSeenAt: sql`now()` })
      .where(
        and(
          eq(installations.id, id),
          or(
            isNull(installations.lastSeenAt),
            lt(installations.lastSeenAt, sql`now() - ${TOUCH_INTERVAL}`),
          ),
        ),
      );
  }

  private async touchDevice(id: string): Promise<void> {
    await this.db
      .update(devices)
      .set({ lastSeenAt: sql`now()` })
      .where(
        and(
          eq(devices.id, id),
          or(isNull(devices.lastSeenAt), lt(devices.lastSeenAt, sql`now() - ${TOUCH_INTERVAL}`)),
        ),
      );
  }

  private async touchPublisher(id: string): Promise<void> {
    await this.db
      .update(publishers)
      .set({ lastUsedAt: sql`now()` })
      .where(
        and(
          eq(publishers.id, id),
          or(
            isNull(publishers.lastUsedAt),
            lt(publishers.lastUsedAt, sql`now() - ${TOUCH_INTERVAL}`),
          ),
        ),
      );
  }
}
