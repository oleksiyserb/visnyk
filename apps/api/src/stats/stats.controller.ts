import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import {
  AllowPrincipals,
  CurrentProduct,
  RequireProduct,
} from '../auth/decorators.js';
import { ProductGuard } from '../auth/product.guard.js';
import { StatsService } from './stats.service.js';

@Controller('admin/products/:productSlug')
@UseGuards(AuthGuard, ProductGuard)
@AllowPrincipals('user')
@RequireProduct('admin')
export class StatsController {
  constructor(private readonly service: StatsService) {}

  @Get('stats')
  stats(@CurrentProduct() product: { id: string }) {
    return this.service.forProduct(product.id);
  }
}
