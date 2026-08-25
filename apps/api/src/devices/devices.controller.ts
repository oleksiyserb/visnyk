import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { CHANNELS } from '@visnyk/schemas';
import { AuditService } from '../audit/audit.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  CurrentProduct,
  RequireElevation,
  RequireProduct,
  type AuthenticatedRequest,
} from '../auth/decorators.js';
import type { UserPrincipal } from '../auth/principal.js';
import { ProductGuard } from '../auth/product.guard.js';
import { zod } from '../common/zod.pipe.js';
import { DevicesService } from './devices.service.js';

const Id = z.uuid();
const ChannelBody = z.object({ channel: z.enum(CHANNELS) });
const KeyBody = z.object({ label: z.string().min(1).max(120) });

@Controller('admin/products/:productSlug')
@UseGuards(AuthGuard, ProductGuard)
@AllowPrincipals('user')
@RequireProduct('admin')
export class DevicesController {
  constructor(
    private readonly service: DevicesService,
    private readonly audit: AuditService,
  ) {}

  @Get('devices')
  list(@CurrentProduct() product: { id: string }) {
    return this.service.list(product.id);
  }

  @Post('devices/:deviceId/suspend')
  @HttpCode(204)
  async suspend(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('deviceId', zod(Id)) deviceId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const row = await this.service.setStatus(product.id, deviceId, 'suspended');
    await this.record(principal, product.id, 'device.suspended', row, request);
  }

  @Post('devices/:deviceId/restore')
  @HttpCode(204)
  async restore(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('deviceId', zod(Id)) deviceId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const row = await this.service.setStatus(product.id, deviceId, 'active');
    await this.record(principal, product.id, 'device.restored', row, request);
  }

  /** Permanent: the board can never provision again under this hardware id. */
  @Post('devices/:deviceId/revoke')
  @HttpCode(204)
  @RequireElevation()
  async revoke(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('deviceId', zod(Id)) deviceId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const row = await this.service.setStatus(product.id, deviceId, 'revoked');
    await this.record(principal, product.id, 'device.revoked', row, request);
  }

  /** For a board that was genuinely reflashed. See ADR-0017 on why it is not automatic. */
  @Post('devices/:deviceId/allow-reprovision')
  @HttpCode(204)
  async allowReprovision(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('deviceId', zod(Id)) deviceId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const row = await this.service.allowReprovision(product.id, deviceId);
    await this.record(principal, product.id, 'device.reprovision_allowed', row, request);
  }

  @Post('devices/:deviceId/channel')
  @HttpCode(204)
  async channel(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('deviceId', zod(Id)) deviceId: string,
    @Body(zod(ChannelBody)) body: z.infer<typeof ChannelBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const row = await this.service.setChannel(product.id, deviceId, body.channel);
    await this.record(principal, product.id, 'device.channel_changed', row, request, {
      channel: body.channel,
    });
  }

  @Get('provisioning-keys')
  keys(@CurrentProduct() product: { id: string }) {
    return this.service.listProvisioningKeys(product.id);
  }

  @Post('provisioning-keys')
  @HttpCode(201)
  @RequireElevation()
  async createKey(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Body(zod(KeyBody)) body: z.infer<typeof KeyBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const created = await this.service.createProvisioningKey(
      product.id,
      body.label,
      principal.userId,
    );
    await this.audit.record(principal, {
      action: 'device.provisioning_key_created',
      productId: product.id,
      targetType: 'provisioning_key',
      targetId: created.id,
      metadata: { label: body.label, prefix: created.prefix },
      ip: request.ip,
      requestId: request.id,
    });
    return created;
  }

  @Delete('provisioning-keys/:keyId')
  @HttpCode(204)
  @RequireElevation()
  async retireKey(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('keyId', zod(Id)) keyId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const row = await this.service.retireProvisioningKey(product.id, keyId);
    await this.audit.record(principal, {
      action: 'device.provisioning_key_retired',
      productId: product.id,
      targetType: 'provisioning_key',
      targetId: row.id,
      metadata: { label: row.label },
      ip: request.ip,
      requestId: request.id,
    });
  }

  private record(
    principal: UserPrincipal,
    productId: string,
    action: string,
    device: { id: string; hardwareId: string },
    request: AuthenticatedRequest,
    metadata: Record<string, unknown> = {},
  ) {
    return this.audit.record(principal, {
      action,
      productId,
      targetType: 'device',
      targetId: device.id,
      metadata: { hardwareId: device.hardwareId, ...metadata },
      ip: request.ip,
      requestId: request.id,
    });
  }
}
