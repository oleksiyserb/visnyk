import { CanActivate, Injectable, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../common/api-exception.js';
import { AuthService } from './auth.service.js';
import {
  ALLOWED_PRINCIPALS,
  REQUIRES_ELEVATION,
  REQUIRES_SERVER_ADMIN,
  type AuthenticatedRequest,
} from './decorators.js';
import { isElevated, type PrincipalKind } from './principal.js';
import { SESSION_COOKIE } from './session-cookie.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowed = this.reflector.getAllAndOverride<PrincipalKind[] | undefined>(
      ALLOWED_PRINCIPALS,
      [context.getHandler(), context.getClass()],
    );
    // A route that never declared who may call it is closed, not open.
    if (!allowed || allowed.length === 0) throw ApiException.forbidden();

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const credential = this.credentialOf(request);
    if (!credential) throw ApiException.unauthorized('auth.invalid_credentials');

    const principal = await this.auth.resolve(credential);
    if (!principal) throw ApiException.unauthorized('auth.invalid_credentials');
    if (!allowed.includes(principal.kind)) throw ApiException.forbidden();

    if (
      this.reflector.getAllAndOverride<boolean>(REQUIRES_SERVER_ADMIN, [
        context.getHandler(),
        context.getClass(),
      ]) &&
      !(principal.kind === 'user' && principal.isServerAdmin)
    ) {
      throw ApiException.forbidden();
    }

    if (
      this.reflector.getAllAndOverride<boolean>(REQUIRES_ELEVATION, [
        context.getHandler(),
        context.getClass(),
      ]) &&
      !isElevated(principal)
    ) {
      throw ApiException.forbidden('auth.reauth_required');
    }

    request.principal = principal;
    return true;
  }

  /** Browsers send the httpOnly cookie; machines send a bearer header. */
  private credentialOf(request: AuthenticatedRequest): string | null {
    const header = request.headers.authorization;
    if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length).trim();
    return request.cookies?.[SESSION_COOKIE] ?? null;
  }
}
