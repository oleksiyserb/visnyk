import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { CHANNELS, ENROLLMENT_STATUSES } from '@visnyk/schemas';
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
import { EnrollmentsService } from './enrollments.service.js';

/** Exported so the wire contract can be tested: zod drops a key it does not know, so a
 * misspelling here disables a filter without failing anything. */
export const ListQuery = z.object({
  status: z.enum(ENROLLMENT_STATUSES).optional(),
  access: z.enum(['granted', 'denied']).optional(),
  channel: z.enum(CHANNELS).optional(),
  target: z.string().max(64).optional(),
  q: z.string().max(200).optional(),
});
const ReasonBody = z.object({ reason: z.string().min(1).max(500).optional() });
const ChannelBody = z.object({ channel: z.enum(CHANNELS) });
const Id = z.uuid();

@Controller('admin/products/:productSlug')
@UseGuards(AuthGuard, ProductGuard)
@AllowPrincipals('user')
@RequireProduct('admin')
export class EnrollmentsController {
  constructor(
    private readonly service: EnrollmentsService,
    private readonly audit: AuditService,
  ) {}

  @Get('enrollments')
  list(
    @CurrentProduct() product: { id: string },
    @Query(zod(ListQuery)) query: z.infer<typeof ListQuery>,
  ) {
    return this.service.list(product.id, query);
  }

  @Get('enrollments/targets')
  targets(@CurrentProduct() product: { id: string }) {
    return this.service.targets(product.id);
  }

  @Post('enrollments/:enrollmentId/approve')
  @HttpCode(204)
  async approve(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('enrollmentId', zod(Id)) enrollmentId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.approve(product.id, enrollmentId, principal.userId);
    await this.record(principal, product.id, 'enrollment.approved', enrollmentId, request);
  }

  @Post('enrollments/:enrollmentId/suspend')
  @HttpCode(204)
  async suspend(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('enrollmentId', zod(Id)) enrollmentId: string,
    @Body(zod(ReasonBody)) body: z.infer<typeof ReasonBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.suspend(product.id, enrollmentId, principal.userId, body.reason);
    await this.record(
      principal,
      product.id,
      'enrollment.suspended',
      enrollmentId,
      request,
      body.reason,
    );
  }

  @Post('enrollments/:enrollmentId/revoke')
  @HttpCode(204)
  @RequireElevation()
  async revoke(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('enrollmentId', zod(Id)) enrollmentId: string,
    @Body(zod(ReasonBody)) body: z.infer<typeof ReasonBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.revoke(product.id, enrollmentId, principal.userId, body.reason);
    await this.record(
      principal,
      product.id,
      'enrollment.revoked',
      enrollmentId,
      request,
      body.reason,
    );
  }

  @Patch('enrollments/:enrollmentId')
  @HttpCode(204)
  async setChannel(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('enrollmentId', zod(Id)) enrollmentId: string,
    @Body(zod(ChannelBody)) body: z.infer<typeof ChannelBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.setChannel(product.id, enrollmentId, body.channel);
    await this.audit.record(principal, {
      action: 'enrollment.channel_changed',
      productId: product.id,
      targetType: 'enrollment',
      targetId: enrollmentId,
      metadata: { channel: body.channel },
      ip: request.ip,
      requestId: request.id,
    });
  }

  @Get('installations')
  installations(@CurrentProduct() product: { id: string }) {
    return this.service.listInstallations(product.id);
  }

  @Post('installations/:installationId/revoke')
  @HttpCode(204)
  async revokeInstallation(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('installationId', zod(Id)) installationId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.revokeInstallation(product.id, installationId);
    await this.audit.record(principal, {
      action: 'installation.revoked',
      productId: product.id,
      targetType: 'installation',
      targetId: installationId,
      ip: request.ip,
      requestId: request.id,
    });
  }

  private record(
    principal: UserPrincipal,
    productId: string,
    action: string,
    enrollmentId: string,
    request: AuthenticatedRequest,
    reason?: string,
  ): Promise<void> {
    return this.audit.record(principal, {
      action,
      productId,
      targetType: 'enrollment',
      targetId: enrollmentId,
      metadata: reason ? { reason } : undefined,
      ip: request.ip,
      requestId: request.id,
    });
  }
}
