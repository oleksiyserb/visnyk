import type { FastifyReply } from 'fastify';

export const SESSION_COOKIE = 'visnyk_session';

/**
 * The browser session lives in an httpOnly cookie, so no script can read it even if the
 * admin UI is compromised by XSS. SameSite=Strict on a same-origin SPA removes the need
 * for a separate CSRF token: no cross-site request will ever carry this cookie.
 */
export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  expiresAt: Date,
  secure: boolean,
): void {
  void reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    path: '/admin',
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  void reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    path: '/admin',
  });
}
