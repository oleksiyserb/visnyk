import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Channel } from '@visnyk/schemas';
import { ApiException } from '../common/api-exception.js';
import { LockoutService } from '../common/lockout.js';
import { DATABASE, type Database } from '../db/client.js';
import { deviceProvisioningKeys, devices, products } from '../db/schema/index.js';
import { hashToken, isWellFormed, issueToken } from '../auth/tokens.js';

export interface ProvisionInput {
  provisioningKey: string;
  hardwareId: string;
  target?: string | undefined;
  label?: string | undefined;
}

export interface ProvisionResult {
  token: string;
  deviceId: string;
  productId: string;
  channel: Channel;
  /** True when this board had been provisioned before and an admin unlocked it. */
  replaced: boolean;
}

export type DeviceStatus = 'active' | 'suspended' | 'revoked';

/**
 * First contact turns a key shared by the whole firmware image into a credential
 * belonging to one board. Everything after that uses the credential. See ADR-0017.
 */
@Injectable()
export class DevicesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly lockout: LockoutService,
  ) {}

  async provision(
    slug: string,
    ip: string | null,
    input: ProvisionInput,
  ): Promise<ProvisionResult> {
    const attemptKey = `device-provision:${ip ?? 'unknown'}`;
    const wait = await this.lockout.retryAfter(attemptKey);
    if (wait > 0) throw new ApiException('auth.rate_limited', 429, { retryAfterMs: wait });

    const product = await this.product(slug);
    const key = isWellFormed(input.provisioningKey, 'provisioning')
      ? await this.activeKey(product.id, hashToken(input.provisioningKey))
      : undefined;

    if (!key) {
      await this.lockout.recordFailure(attemptKey);
      // The same answer whether the Product has no keys or the key is wrong: telling
      // them apart would let somebody map which Products accept devices at all.
      throw ApiException.unauthorized('device.provisioning_key_invalid');
    }
    await this.lockout.recordSuccess(attemptKey);

    const issued = issueToken('device');
    const [existing] = await this.db
      .select({
        id: devices.id,
        status: devices.status,
        channel: devices.channel,
        reprovisionAllowed: devices.reprovisionAllowed,
      })
      .from(devices)
      .where(and(eq(devices.productId, product.id), eq(devices.hardwareId, input.hardwareId)))
      .limit(1);

    if (existing) {
      if (existing.status !== 'active') throw ApiException.forbidden('device.revoked');
      if (!existing.reprovisionAllowed) {
        /**
         * A claimed board provisions once. Rotating its credential on demand would let
         * anyone holding the shared key knock a working camera offline by claiming its
         * hardware id, so the refusal is counted and an administrator unlocks it.
         */
        await this.db
          .update(devices)
          .set({ refusedProvisions: sql`${devices.refusedProvisions} + 1` })
          .where(eq(devices.id, existing.id));
        throw ApiException.conflict('device.already_provisioned');
      }

      await this.db
        .update(devices)
        .set({
          tokenHash: issued.hash,
          tokenPrefix: issued.prefix,
          reprovisionAllowed: false,
          provisionedAt: sql`now()`,
          ...(input.target ? { target: input.target } : {}),
          ...(input.label ? { label: input.label } : {}),
        })
        .where(eq(devices.id, existing.id));

      await this.markKeyUsed(key.id);
      return {
        token: issued.token,
        deviceId: existing.id,
        productId: product.id,
        channel: existing.channel,
        replaced: true,
      };
    }

    const [created] = await this.db
      .insert(devices)
      .values({
        productId: product.id,
        hardwareId: input.hardwareId,
        tokenHash: issued.hash,
        tokenPrefix: issued.prefix,
        channel: 'stable',
        ...(input.target ? { target: input.target } : {}),
        ...(input.label ? { label: input.label } : {}),
      })
      .returning({ id: devices.id, channel: devices.channel });

    await this.markKeyUsed(key.id);
    return {
      token: issued.token,
      deviceId: created!.id,
      productId: product.id,
      channel: created!.channel,
      replaced: false,
    };
  }

  async list(productId: string) {
    return this.db
      .select({
        id: devices.id,
        hardwareId: devices.hardwareId,
        label: devices.label,
        target: devices.target,
        currentVersion: devices.currentVersion,
        channel: devices.channel,
        status: devices.status,
        reprovisionAllowed: devices.reprovisionAllowed,
        refusedProvisions: devices.refusedProvisions,
        provisionedAt: devices.provisionedAt,
        lastSeenAt: devices.lastSeenAt,
      })
      .from(devices)
      .where(eq(devices.productId, productId))
      .orderBy(desc(devices.lastSeenAt))
      .limit(500);
  }

  async setStatus(productId: string, deviceId: string, status: DeviceStatus) {
    const [row] = await this.db
      .update(devices)
      .set({ status })
      .where(and(eq(devices.productId, productId), eq(devices.id, deviceId)))
      .returning({ id: devices.id, hardwareId: devices.hardwareId });
    if (!row) throw ApiException.notFound('device.not_found');
    return row;
  }

  /** Lets one board provision again, after a reflash or a wiped credential. */
  async allowReprovision(productId: string, deviceId: string) {
    const [row] = await this.db
      .update(devices)
      .set({ reprovisionAllowed: true, refusedProvisions: 0 })
      .where(
        and(
          eq(devices.productId, productId),
          eq(devices.id, deviceId),
          eq(devices.status, 'active'),
        ),
      )
      .returning({ id: devices.id, hardwareId: devices.hardwareId });
    if (!row) throw ApiException.notFound('device.not_found');
    return row;
  }

  async setChannel(productId: string, deviceId: string, channel: Channel) {
    const [row] = await this.db
      .update(devices)
      .set({ channel })
      .where(and(eq(devices.productId, productId), eq(devices.id, deviceId)))
      .returning({ id: devices.id, hardwareId: devices.hardwareId });
    if (!row) throw ApiException.notFound('device.not_found');
    return row;
  }

  async createProvisioningKey(productId: string, label: string, createdBy: string | null) {
    const issued = issueToken('provisioning');
    const [row] = await this.db
      .insert(deviceProvisioningKeys)
      .values({
        productId,
        keyHash: issued.hash,
        prefix: issued.prefix,
        label,
        ...(createdBy ? { createdBy } : {}),
      })
      .returning({ id: deviceProvisioningKeys.id });
    // Shown once: the server keeps the hash and cannot produce this again.
    return { id: row!.id, key: issued.token, prefix: issued.prefix };
  }

  async listProvisioningKeys(productId: string) {
    return this.db
      .select({
        id: deviceProvisioningKeys.id,
        prefix: deviceProvisioningKeys.prefix,
        label: deviceProvisioningKeys.label,
        lastUsedAt: deviceProvisioningKeys.lastUsedAt,
        retiredAt: deviceProvisioningKeys.retiredAt,
        createdAt: deviceProvisioningKeys.createdAt,
      })
      .from(deviceProvisioningKeys)
      .where(eq(deviceProvisioningKeys.productId, productId))
      .orderBy(desc(deviceProvisioningKeys.createdAt));
  }

  /**
   * Retiring a key stops new boards provisioning with it. Boards already provisioned are
   * untouched -- they stopped using it the moment they had a credential of their own.
   */
  async retireProvisioningKey(productId: string, keyId: string) {
    const [row] = await this.db
      .update(deviceProvisioningKeys)
      .set({ retiredAt: sql`now()` })
      .where(
        and(
          eq(deviceProvisioningKeys.productId, productId),
          eq(deviceProvisioningKeys.id, keyId),
          isNull(deviceProvisioningKeys.retiredAt),
        ),
      )
      .returning({ id: deviceProvisioningKeys.id, label: deviceProvisioningKeys.label });
    if (!row) throw ApiException.notFound('device.provisioning_key_not_found');
    return row;
  }

  private async activeKey(productId: string, keyHash: string) {
    const [row] = await this.db
      .select({ id: deviceProvisioningKeys.id })
      .from(deviceProvisioningKeys)
      .where(
        and(
          eq(deviceProvisioningKeys.productId, productId),
          eq(deviceProvisioningKeys.keyHash, keyHash),
          isNull(deviceProvisioningKeys.retiredAt),
        ),
      )
      .limit(1);
    return row;
  }

  private async markKeyUsed(id: string) {
    await this.db
      .update(deviceProvisioningKeys)
      .set({ lastUsedAt: sql`now()` })
      .where(eq(deviceProvisioningKeys.id, id));
  }

  private async product(slug: string) {
    const [row] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.slug, slug), isNull(products.archivedAt)))
      .limit(1);
    if (!row) throw ApiException.notFound('product.not_found');
    return row;
  }
}
