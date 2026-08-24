import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  RequireElevation,
  RequireServerAdmin,
  type AuthenticatedRequest,
} from '../auth/decorators.js';
import type { UserPrincipal } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { UsersService } from './users.service.js';

const ListQuery = z.object({
  q: z.string().max(120).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  serverAdmin: z.enum(['true']).optional(),
  role: z.enum(['any', 'server', 'product']).optional(),
  before: z.string().max(200).optional(),
});
const CreateBody = z.object({
  identifier: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[^\s]+$/, 'no spaces'),
  email: z.email().max(254).optional(),
  fullName: z.string().min(1).max(120).optional(),
});
const StatusBody = z.object({ status: z.enum(['active', 'suspended']) });
const ServerAdminBody = z.object({ isServerAdmin: z.boolean() });
const UserId = z.uuid();

/** Server Admin only: the user directory is not something a Product Admin needs to see. */
@Controller('admin/users')
@UseGuards(AuthGuard)
@AllowPrincipals('user')
@RequireServerAdmin()
export class UsersController {
  constructor(
    private readonly service: UsersService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Query(zod(ListQuery)) query: z.infer<typeof ListQuery>) {
    return this.service.list(query);
  }

  /** An admin may open an account directly, rather than waiting for somebody to ask. */
  @Post()
  @RequireElevation()
  async create(
    @CurrentPrincipal() principal: UserPrincipal,
    @Body(zod(CreateBody)) body: z.infer<typeof CreateBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const created = await this.service.create(body);
    await this.record(principal, 'user.created', created.id, request);
    return created;
  }

  @Post(':userId/status')
  @HttpCode(204)
  @RequireElevation()
  async setStatus(
    @CurrentPrincipal() principal: UserPrincipal,
    @Param('userId', zod(UserId)) userId: string,
    @Body(zod(StatusBody)) body: z.infer<typeof StatusBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.setStatus(principal.userId, userId, body.status);
    await this.record(
      principal,
      `user.${body.status === 'suspended' ? 'suspended' : 'reactivated'}`,
      userId,
      request,
    );
  }

  @Post(':userId/server-admin')
  @HttpCode(204)
  @RequireElevation()
  async setServerAdmin(
    @CurrentPrincipal() principal: UserPrincipal,
    @Param('userId', zod(UserId)) userId: string,
    @Body(zod(ServerAdminBody)) body: z.infer<typeof ServerAdminBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.setServerAdmin(principal.userId, userId, body.isServerAdmin);
    await this.record(
      principal,
      body.isServerAdmin ? 'user.server_admin_granted' : 'user.server_admin_revoked',
      userId,
      request,
    );
  }

  @Post(':userId/revoke-sessions')
  @HttpCode(204)
  async revokeSessions(
    @CurrentPrincipal() principal: UserPrincipal,
    @Param('userId', zod(UserId)) userId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.revokeSessions(userId);
    await this.record(principal, 'user.sessions_revoked', userId, request);
  }

  @Post(':userId/reset-totp')
  @HttpCode(204)
  @RequireElevation()
  async resetTotp(
    @CurrentPrincipal() principal: UserPrincipal,
    @Param('userId', zod(UserId)) userId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.resetTotp(userId);
    await this.record(principal, 'user.totp_reset', userId, request);
  }

  private record(
    principal: UserPrincipal,
    action: string,
    userId: string,
    request: AuthenticatedRequest,
  ): Promise<void> {
    return this.audit.record(principal, {
      action,
      targetType: 'user',
      targetId: userId,
      ip: request.ip,
      requestId: request.id,
    });
  }
}
