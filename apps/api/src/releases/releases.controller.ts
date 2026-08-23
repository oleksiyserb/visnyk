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
import { ComponentName, SemVer } from '@visnyk/schemas';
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
import { ReleasesService } from './releases.service.js';

const ListQuery = z.object({ component: ComponentName.optional() });
const YankBody = z.object({ reason: z.string().min(1).max(500).optional() });

@Controller('admin/products/:productSlug/releases')
@UseGuards(AuthGuard, ProductGuard)
@AllowPrincipals('user')
@RequireProduct('admin')
export class ReleasesController {
  constructor(
    private readonly service: ReleasesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(
    @CurrentProduct() product: { id: string },
    @Query(zod(ListQuery)) query: z.infer<typeof ListQuery>,
  ) {
    return this.service.list(product.id, query.component);
  }

  @Get(':version')
  detail(
    @CurrentProduct() product: { id: string },
    @Param('version', zod(SemVer)) version: string,
  ) {
    return this.service.detail(product.id, version);
  }

  @Post(':version/yank')
  @HttpCode(204)
  @RequireElevation()
  async yank(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('version', zod(SemVer)) version: string,
    @Body(zod(YankBody)) body: z.infer<typeof YankBody>,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.yank(product.id, version, body.reason);
    await this.audit.record(principal, {
      action: 'release.yanked',
      productId: product.id,
      targetType: 'release',
      targetId: version,
      metadata: body.reason ? { reason: body.reason } : undefined,
      ip: request.ip,
      requestId: request.id,
    });
  }

  @Post(':version/unyank')
  @HttpCode(204)
  @RequireElevation()
  async unyank(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('version', zod(SemVer)) version: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.unyank(product.id, version);
    await this.audit.record(principal, {
      action: 'release.unyanked',
      productId: product.id,
      targetType: 'release',
      targetId: version,
      ip: request.ip,
      requestId: request.id,
    });
  }
}
