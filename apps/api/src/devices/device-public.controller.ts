import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { ProductSlug, Target } from '@visnyk/schemas';
import { AuditService } from '../audit/audit.service.js';
import { zod } from '../common/zod.pipe.js';
import type { AuthenticatedRequest } from '../auth/decorators.js';
import { DevicesService } from './devices.service.js';

const ProvisionBody = z.object({
  provisioningKey: z.string().min(8).max(128),
  /**
   * What the part was born with -- an ESP32 eFuse MAC, an STM32 UID. It identifies a
   * board and does not authenticate it; the provisioning key does that. See ADR-0017.
   */
  hardwareId: z
    .string()
    .min(4)
    .max(128)
    .regex(/^[A-Za-z0-9:_-]+$/),
  target: Target.optional(),
  label: z.string().max(120).optional(),
});

/** Public by necessity: this is where a board that has nothing yet gets its credential. */
@Controller('device/:productSlug')
export class DevicePublicController {
  constructor(
    private readonly devices: DevicesService,
    private readonly audit: AuditService,
  ) {}

  @Post('provision')
  @HttpCode(201)
  async provision(
    @Param('productSlug', zod(ProductSlug)) slug: string,
    @Body(zod(ProvisionBody)) body: z.infer<typeof ProvisionBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const result = await this.devices.provision(slug, request.ip ?? null, body);

    await this.audit.recordAnonymous({
      action: result.replaced ? 'device.reprovisioned' : 'device.provisioned',
      actorLabel: body.hardwareId,
      productId: result.productId,
      targetType: 'device',
      targetId: result.deviceId,
      ip: request.ip,
      requestId: request.id,
    });

    return { token: result.token, channel: result.channel };
  }
}
