import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  AUDIENCES,
  ComponentName,
  Ed25519PublicKey,
  EnrollmentPolicy,
  VERSION_SCHEMES,
} from '@visnyk/schemas';
import { AuditService } from '../audit/audit.service.js';
import { CONFIG, type Config } from '../config.js';
import { AuthGuard } from '../auth/auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  CurrentProduct,
  RequireElevation,
  RequireProduct,
  RequireServerAdmin,
  type AuthenticatedRequest,
} from '../auth/decorators.js';
import type { UserPrincipal } from '../auth/principal.js';
import { ProductGuard } from '../auth/product.guard.js';
import { zod } from '../common/zod.pipe.js';
import { ProductsService } from './products.service.js';

const ComponentBody = z.object({
  name: ComponentName,
  label: z.string().min(1).max(80).optional(),
  versioning: z.enum(VERSION_SCHEMES).default('semver'),
});

const CreateBody = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(2000).optional(),
  audience: z.enum(AUDIENCES).default('internal'),
  enrollmentPolicy: EnrollmentPolicy.optional(),
});

const UpdateBody = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(2000).optional(),
  audience: z.enum(AUDIENCES).optional(),
  enrollmentPolicy: z.unknown().optional(),
});

const AdminBody = z.object({ userId: z.uuid() });
const KeyBody = z.object({ publicKey: Ed25519PublicKey, label: z.string().max(120).optional() });
const PublisherBody = z.object({
  name: z.string().min(1).max(120),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});

@Controller('admin/products')
@UseGuards(AuthGuard, ProductGuard)
@AllowPrincipals('user')
export class ProductsController {
  constructor(
    private readonly service: ProductsService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Post()
  @RequireServerAdmin()
  async create(
    @CurrentPrincipal() principal: UserPrincipal,
    @Body(zod(CreateBody)) body: z.infer<typeof CreateBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const product = await this.service.create(body);
    await this.audit.record(principal, {
      action: 'product.created',
      productId: product.id,
      metadata: { slug: product.slug, audience: product.audience },
      ip: request.ip,
      requestId: request.id,
    });
    return product;
  }

  @Get()
  list(@CurrentPrincipal() principal: UserPrincipal) {
    return principal.isServerAdmin
      ? this.service.listAll()
      : this.service.listAdministeredBy(principal.userId);
  }

  @Get(':productSlug')
  @RequireProduct('admin')
  detail(@CurrentProduct() product: { id: string }) {
    return this.service.findById(product.id);
  }

  @Patch(':productSlug')
  @RequireProduct('admin')
  async update(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Body(zod(UpdateBody)) body: z.infer<typeof UpdateBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const updated = await this.service.update(product.id, body);
    await this.audit.record(principal, {
      action: 'product.updated',
      productId: product.id,
      metadata: { fields: Object.keys(body) },
      ip: request.ip,
      requestId: request.id,
    });
    return updated;
  }

  @Post(':productSlug/archive')
  @HttpCode(204)
  @RequireServerAdmin()
  @RequireElevation()
  @RequireProduct('admin')
  async archive(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.archive(product.id);
    await this.audit.record(principal, {
      action: 'product.archived',
      productId: product.id,
      ip: request.ip,
      requestId: request.id,
    });
  }

  @Get(':productSlug/components')
  @RequireProduct('admin')
  components(@CurrentProduct() product: { id: string }) {
    return this.service.listComponents(product.id);
  }

  @Post(':productSlug/components')
  @RequireProduct('admin')
  async addComponent(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Body(zod(ComponentBody)) body: z.infer<typeof ComponentBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const created = await this.service.addComponent(product.id, {
      name: body.name,
      versioning: body.versioning,
      ...(body.label ? { label: body.label } : {}),
    });
    await this.audit.record(principal, {
      productId: product.id,
      action: 'product.component_added',
      targetType: 'component',
      targetId: created.id,
      metadata: { name: body.name, versioning: body.versioning },
      ip: request.ip,
      requestId: request.id,
    });
    return created;
  }

  @Get(':productSlug/admins')
  @RequireProduct('admin')
  admins(@CurrentProduct() product: { id: string }) {
    return this.service.listAdmins(product.id);
  }

  @Post(':productSlug/admins')
  @HttpCode(204)
  @RequireServerAdmin()
  @RequireProduct('admin')
  async addAdmin(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Body(zod(AdminBody)) body: z.infer<typeof AdminBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.addAdmin(product.id, body.userId, principal.userId);
    await this.audit.record(principal, {
      action: 'product.admin_granted',
      productId: product.id,
      targetType: 'user',
      targetId: body.userId,
      ip: request.ip,
      requestId: request.id,
    });
  }

  @Delete(':productSlug/admins/:userId')
  @HttpCode(204)
  @RequireServerAdmin()
  @RequireElevation()
  @RequireProduct('admin')
  async removeAdmin(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('userId') userId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.removeAdmin(product.id, userId);
    await this.audit.record(principal, {
      action: 'product.admin_revoked',
      productId: product.id,
      targetType: 'user',
      targetId: userId,
      ip: request.ip,
      requestId: request.id,
    });
  }

  @Get(':productSlug/integration')
  @RequireProduct('admin')
  integration(@CurrentProduct() product: { id: string; slug: string }) {
    return this.service.integrationFor(
      product.id,
      product.slug,
      this.config.VISNYK_PUBLIC_URL,
      this.config.VISNYK_MANIFEST_KEY,
    );
  }

  @Get(':productSlug/keys')
  @RequireProduct('admin')
  keys(@CurrentProduct() product: { id: string }) {
    return this.service.listSigningKeys(product.id);
  }

  @Post(':productSlug/keys')
  @RequireProduct('admin')
  async addKey(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Body(zod(KeyBody)) body: z.infer<typeof KeyBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = await this.service.addSigningKey(
      product.id,
      body.publicKey,
      body.label,
      principal.userId,
    );
    await this.audit.record(principal, {
      action: 'product.signing_key_added',
      productId: product.id,
      targetType: 'signing_key',
      targetId: key.keyId,
      ip: request.ip,
      requestId: request.id,
    });
    return key;
  }

  @Delete(':productSlug/keys/:keyId')
  @HttpCode(204)
  @RequireElevation()
  @RequireProduct('admin')
  async retireKey(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('keyId') keyId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.retireSigningKey(product.id, keyId);
    await this.audit.record(principal, {
      action: 'product.signing_key_retired',
      productId: product.id,
      targetType: 'signing_key',
      targetId: keyId,
      ip: request.ip,
      requestId: request.id,
    });
  }

  @Get(':productSlug/publishers')
  @RequireProduct('admin')
  publishers(@CurrentProduct() product: { id: string }) {
    return this.service.listPublishers(product.id);
  }

  @Post(':productSlug/publishers')
  @RequireProduct('admin')
  async createPublisher(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Body(zod(PublisherBody)) body: z.infer<typeof PublisherBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const created = await this.service.createPublisher(
      product.id,
      body.name,
      principal.userId,
      body.expiresAt ? new Date(body.expiresAt) : undefined,
    );
    await this.audit.record(principal, {
      action: 'product.publisher_created',
      productId: product.id,
      targetType: 'publisher',
      targetId: created.id,
      metadata: { name: created.name },
      ip: request.ip,
      requestId: request.id,
    });
    return created;
  }

  @Delete(':productSlug/publishers/:publisherId')
  @HttpCode(204)
  @RequireElevation()
  @RequireProduct('admin')
  async revokePublisher(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('publisherId') publisherId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.revokePublisher(product.id, publisherId);
    await this.audit.record(principal, {
      action: 'product.publisher_revoked',
      productId: product.id,
      targetType: 'publisher',
      targetId: publisherId,
      ip: request.ip,
      requestId: request.id,
    });
  }
}
