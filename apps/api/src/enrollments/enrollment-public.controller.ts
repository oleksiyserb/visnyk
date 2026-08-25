import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { CollectedFields, ProductSlug, Target } from '@visnyk/schemas';
import { AuditService } from '../audit/audit.service.js';
import { zod } from '../common/zod.pipe.js';
import type { AuthenticatedRequest } from '../auth/decorators.js';
import { OidcService } from '../auth/oidc/oidc.service.js';
import { EnrollmentPublicService } from './enrollment-public.service.js';

// Trimmed of surrounding whitespace, then held to visible characters only: this reaches
// notification email bodies and the audit log's actor label, where a newline or control
// character would be content injection into a line somebody else reads.
const Identifier = z
  .string()
  .min(1)
  .max(254)
  .trim()
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  .regex(/^[^\s\u0000-\u001f\u007f]+$/, 'no spaces or control characters');
/** Generated on the client and never reused; 32 random bytes as base64url. */
const ClaimSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Password = z.string().min(8).max(1024);

const RegisterBody = z.object({
  identifier: Identifier,
  claimSecret: ClaimSecret,
  password: Password.optional(),
  fields: CollectedFields.default({}),
});

const OidcBody = z.object({
  idToken: z.string().min(16).max(8192),
  nonce: z.string().min(8).max(256),
  claimSecret: ClaimSecret,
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
    private readonly oidc: OidcService,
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

  /**
   * Single sign-on. The client ran the flow itself and brings back the ID token; this
   * verifies it and applies the same enrollment policy to a verified address. ADR-0015.
   */
  @Post('oidc')
  @HttpCode(202)
  async oidcSignIn(
    @Param('productSlug', zod(ProductSlug)) slug: string,
    @Body(zod(OidcBody)) body: z.infer<typeof OidcBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const { productId, ...result } = await this.oidc.signIn(slug, body);
    await this.audit.recordAnonymous({
      action: 'enrollment.requested_via_oidc',
      actorLabel: result.identifier,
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
