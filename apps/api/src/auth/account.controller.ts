import { Body, Controller, Get, HttpCode, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Phone } from '@visnyk/schemas';
import { AuditService } from '../audit/audit.service.js';
import { zod } from '../common/zod.pipe.js';
import { AccountService } from './account.service.js';
import { AuthGuard } from './auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  RequireElevation,
  type AuthenticatedRequest,
} from './decorators.js';
import type { UserPrincipal } from './principal.js';

/** Trimmed to null, so clearing a field and never setting one look the same in the table. */
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((value) => (value.trim() === '' ? null : value.trim()))
    .nullable()
    .optional();

/** Exported so the wire contract is testable without standing a controller up. */
export const UpdateBody = z.object({
  identifier: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[^\s]+$/, 'no spaces')
    .optional(),
  email: z
    .union([z.email().max(254), z.literal('')])
    .transform((v) => v || null)
    .optional(),
  fullName: optionalText(120),
  company: optionalText(120),
  // The same rule the form applies, so the two can never disagree about a number.
  phone: z
    .union([Phone, z.literal('')])
    .transform((value) => value || null)
    .nullable()
    .optional(),
});

const PasswordBody = z.object({
  current: z.string().min(1).max(1024),
  next: z.string().min(12).max(1024),
});

const TotpBody = z.object({ code: z.string().regex(/^\d{6}$/) });

/**
 * An administrator changing their own details. Separate from the user directory: nothing
 * here can reach another account, and a Product Admin may use it without being a Server
 * Admin, which the directory requires.
 */
@Controller('admin/account')
@UseGuards(AuthGuard)
@AllowPrincipals('user')
export class AccountController {
  constructor(
    private readonly service: AccountService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  details(@CurrentPrincipal() principal: UserPrincipal) {
    return this.service.details(principal.userId);
  }

  /**
   * Elevated, because the login and the address a recovery would reach are both here:
   * changing either from a borrowed screen would be enough on its own.
   */
  @Patch()
  @RequireElevation()
  async update(
    @CurrentPrincipal() principal: UserPrincipal,
    @Body(zod(UpdateBody)) body: z.infer<typeof UpdateBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const updated = await this.service.update(principal.userId, body);
    await this.record(principal, 'account.updated', request, {
      fields: Object.keys(body).sort(),
    });
    return updated;
  }

  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentPrincipal() principal: UserPrincipal,
    @Body(zod(PasswordBody)) body: z.infer<typeof PasswordBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.changePassword(
      principal.userId,
      principal.sessionId,
      body.current,
      body.next,
    );
    await this.record(principal, 'account.password_changed', request);
  }

  @Post('totp')
  @RequireElevation()
  beginTotpChange(@CurrentPrincipal() principal: UserPrincipal) {
    return this.service.beginTotpChange(principal.userId);
  }

  @Post('totp/confirm')
  @HttpCode(204)
  @RequireElevation()
  async confirmTotpChange(
    @CurrentPrincipal() principal: UserPrincipal,
    @Body(zod(TotpBody)) body: z.infer<typeof TotpBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.confirmTotpChange(principal.userId, body.code);
    await this.record(principal, 'account.totp_changed', request);
  }

  private record(
    principal: UserPrincipal,
    action: string,
    request: AuthenticatedRequest,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(principal, {
      action,
      targetType: 'user',
      targetId: principal.userId,
      ...(metadata ? { metadata } : {}),
      ip: request.ip,
      requestId: request.id,
    });
  }
}
