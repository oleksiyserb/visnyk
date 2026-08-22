import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Principal, PrincipalKind, ProductAuthority } from './principal.js';

export const ALLOWED_PRINCIPALS = 'visnyk.allowedPrincipals';
export const REQUIRED_AUTHORITY = 'visnyk.requiredAuthority';
export const REQUIRES_SERVER_ADMIN = 'visnyk.requiresServerAdmin';
export const REQUIRES_ELEVATION = 'visnyk.requiresElevation';

/** Which kinds of caller may reach this route at all. Absent means none. */
export const AllowPrincipals = (...kinds: PrincipalKind[]) =>
  SetMetadata(ALLOWED_PRINCIPALS, kinds);

/** Requires a `:productSlug` route parameter, resolved and checked by ProductGuard. */
export const RequireProduct = (authority: ProductAuthority) =>
  SetMetadata(REQUIRED_AUTHORITY, authority);

export const RequireServerAdmin = () => SetMetadata(REQUIRES_SERVER_ADMIN, true);

/** Destructive actions re-authenticate even inside a live session — see ADR-0006. */
export const RequireElevation = () => SetMetadata(REQUIRES_ELEVATION, true);

export interface AuthenticatedRequest extends FastifyRequest {
  principal?: Principal;
  product?: { id: string; slug: string; name: string };
  authority?: ProductAuthority;
}

export const CurrentPrincipal = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Principal => {
    const principal = ctx.switchToHttp().getRequest<AuthenticatedRequest>().principal;
    if (!principal) throw new Error('CurrentPrincipal used on a route without AuthGuard');
    return principal;
  },
);

export const CurrentProduct = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): NonNullable<AuthenticatedRequest['product']> => {
    const product = ctx.switchToHttp().getRequest<AuthenticatedRequest>().product;
    if (!product) throw new Error('CurrentProduct used on a route without ProductGuard');
    return product;
  },
);
