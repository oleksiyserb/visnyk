import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard } from '../auth/auth.guard.js';
import { AllowPrincipals, CurrentPrincipal } from '../auth/decorators.js';
import type { UserPrincipal } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { AuditQueryService } from './audit-query.service.js';

const ListQuery = z.object({
  productId: z.uuid().optional(),
  action: z.string().max(120).optional(),
  actorId: z.uuid().optional(),
  before: z.iso.datetime({ offset: true }).optional(),
});

@Controller('admin/audit')
@UseGuards(AuthGuard)
@AllowPrincipals('user')
export class AuditController {
  constructor(private readonly service: AuditQueryService) {}

  @Get()
  list(
    @CurrentPrincipal() principal: UserPrincipal,
    @Query(zod(ListQuery)) query: z.infer<typeof ListQuery>,
  ) {
    return this.service.list(principal, query);
  }

  @Get('actions')
  actions(@CurrentPrincipal() principal: UserPrincipal) {
    return this.service.actions(principal);
  }
}
