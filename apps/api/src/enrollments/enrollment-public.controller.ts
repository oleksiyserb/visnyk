import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { CollectedFields, ProductSlug, Target } from '@visnyk/schemas';
import { AuditService } from '../audit/audit.service.js';
import { zod } from '../common/zod.pipe.js';
import type { AuthenticatedRequest } from '../auth/decorators.js';
import { EnrollmentPublicService } from './enrollment-public.service.js';

const Identifier = z.string().min(1).max(254).trim();
/** Generated on the client and never reused; 32 random bytes as base64url. */
const ClaimSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Password = z.string().min(8).max(1024);

const RegisterBody = z.object({
  identifier: Identifier,
  claimSecret: ClaimSecret,
  password: Password.optional(),
  fields: CollectedFields.default({}),
});

const ActivateBody = z.object({
  identifier: Identifier,
  claimSecret: ClaimSecret.optional(),
  password: Password.optional(),
  label: z.string().max(120).optional(),
  target: Target.optional(),
});

/** Public by necessity: this is where a client that has nothing yet gets its credential. */
@Controller('enroll/:productSlug')
export class EnrollmentPublicController {
  constructor(
    private readonly service: EnrollmentPublicService,
    private readonly audit: AuditService,
  ) {}

  @Get('policy')
  policy(@Param('productSlug', zod(ProductSlug)) slug: string) {
    return this.service.policyFor(slug);
  }

  @Post('register')
  @HttpCode(202)
  async register(
    @Param('productSlug', zod(ProductSlug)) slug: string,
    @Body(zod(RegisterBody)) body: z.infer<typeof RegisterBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const { productId, ...result } = await this.service.register(slug, body);
    await this.audit.recordAnonymous({
      action: 'enrollment.requested',
      actorLabel: body.identifier,
      // Scoped to the Product so its admins see it in their audit log.
      productId,
      metadata: { status: result.status },
      ip: request.ip,
      requestId: request.id,
    });
    return result;
  }

  @Post('activate')
  @HttpCode(200)
  async activate(
    @Param('productSlug', zod(ProductSlug)) slug: string,
    @Body(zod(ActivateBody)) body: z.infer<typeof ActivateBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    // productId is internal and never leaves the server.
    const { productId, ...result } = await this.service.activate(slug, body);
    await this.audit.recordAnonymous({
      action: 'installation.activated',
      actorLabel: body.identifier,
      productId,
      ip: request.ip,
      requestId: request.id,
    });
    return result;
  }
}
