import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { CONFIG, type Config } from '../config.js';
import { zod } from '../common/zod.pipe.js';
import { DATABASE, type Database } from '../db/client.js';
import { productAdmins, products } from '../db/schema/index.js';
import { AuthGuard } from './auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  type AuthenticatedRequest,
} from './decorators.js';
import { isElevated, type UserPrincipal } from './principal.js';
import { clearSessionCookie, setSessionCookie } from './session-cookie.js';
import { SessionService, type LoginOutcome } from './session.service.js';

const TotpCode = z.string().regex(/^\d{6}$/);

const LoginBody = z.object({
  identifier: z.string().min(1).max(254),
  password: z.string().min(1).max(1024),
});
const TotpBody = z.object({ challenge: z.string().min(1).max(512), code: TotpCode });
const SetupBody = z.object({ challenge: z.string().min(1).max(512) });
const ElevateBody = z.object({ password: z.string().min(1).max(1024), code: TotpCode });

@Controller('admin/auth')
export class AuthController {
  constructor(
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body(zod(LoginBody)) body: z.infer<typeof LoginBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<LoginOutcome> {
    try {
      const outcome = await this.sessions.login(body.identifier, body.password, request.ip);
      return outcome;
    } catch (error) {
      await this.audit.recordAnonymous({
        action: 'auth.login_failed',
        actorLabel: body.identifier,
        ip: request.ip,
        requestId: request.id,
      });
      throw error;
    }
  }

  @Post('totp')
  @HttpCode(200)
  async totp(
    @Body(zod(TotpBody)) body: z.infer<typeof TotpBody>,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ token: string; expiresAt: string }> {
    const session = await this.sessions.completeTotp(body.challenge, body.code, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
    setSessionCookie(reply, session.token, session.expiresAt, this.config.isProduction);
    return { token: session.token, expiresAt: session.expiresAt.toISOString() };
  }

  @Post('totp/setup')
  @HttpCode(200)
  async setupTotp(
    @Body(zod(SetupBody)) body: z.infer<typeof SetupBody>,
  ): Promise<{ secret: string; otpauthUrl: string }> {
    return this.sessions.beginTotpEnrolment(body.challenge);
  }

  @Post('totp/confirm')
  @HttpCode(200)
  async confirmTotp(
    @Body(zod(TotpBody)) body: z.infer<typeof TotpBody>,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ token: string; expiresAt: string }> {
    const session = await this.sessions.confirmTotpEnrolment(body.challenge, body.code, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
    await this.audit.recordAnonymous({
      action: 'auth.totp_enrolled',
      actorLabel: session.identifier,
      targetType: 'user',
      targetId: session.userId,
      ip: request.ip,
      requestId: request.id,
    });
    setSessionCookie(reply, session.token, session.expiresAt, this.config.isProduction);
    return { token: session.token, expiresAt: session.expiresAt.toISOString() };
  }

  @Post('elevate')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @AllowPrincipals('user')
  async elevate(
    @CurrentPrincipal() principal: UserPrincipal,
    @Body(zod(ElevateBody)) body: z.infer<typeof ElevateBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ elevatedUntil: string }> {
    const until = await this.sessions.elevate(principal, body.password, body.code);
    await this.audit.record(principal, {
      action: 'auth.elevated',
      ip: request.ip,
      requestId: request.id,
    });
    return { elevatedUntil: until.toISOString() };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  @AllowPrincipals('user')
  async logout(
    @CurrentPrincipal() principal: UserPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.sessions.logout(principal.sessionId);
    clearSessionCookie(reply, this.config.isProduction);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  @AllowPrincipals('user')
  async me(@CurrentPrincipal() principal: UserPrincipal): Promise<{
    userId: string;
    identifier: string;
    isServerAdmin: boolean;
    elevated: boolean;
    administers: { id: string; slug: string; name: string }[];
  }> {
    const administers = principal.isServerAdmin
      ? await this.db
          .select({ id: products.id, slug: products.slug, name: products.name })
          .from(products)
      : await this.db
          .select({ id: products.id, slug: products.slug, name: products.name })
          .from(productAdmins)
          .innerJoin(products, eq(products.id, productAdmins.productId))
          .where(eq(productAdmins.userId, principal.userId));

    return {
      userId: principal.userId,
      identifier: principal.identifier,
      isServerAdmin: principal.isServerAdmin,
      elevated: isElevated(principal),
      administers,
    };
  }
}
