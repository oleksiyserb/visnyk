import { CanActivate, Injectable, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../common/api-exception.js';
import { ProductAccessService } from '../products/product-access.service.js';
import { REQUIRED_AUTHORITY, type AuthenticatedRequest } from './decorators.js';
import { satisfies, type ProductAuthority } from './principal.js';

/** Runs after AuthGuard: it needs a resolved principal to judge against. */
@Injectable()
export class ProductGuard implements CanActivate {
  constructor(
    private readonly access: ProductAccessService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<ProductAuthority | undefined>(
      REQUIRED_AUTHORITY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = request.principal;
    if (!principal) throw ApiException.forbidden();

    const slug = (request.params as Record<string, string | undefined>)['productSlug'];
    if (!slug) throw ApiException.notFound('product.not_found');

    const product = await this.access.findBySlug(slug);
    if (!product) throw ApiException.notFound('product.not_found');

    const authority = await this.access.authorityFor(principal, product.id);
    if (!satisfies(authority, required)) throw ApiException.forbidden();

    request.product = product;
    request.authority = authority;
    return true;
  }
}
