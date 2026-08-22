# The admin UI authenticates with an httpOnly cookie, not a token it can read

A single-page admin console has to keep its session somewhere. `localStorage` is the
common answer and the wrong one here: any script that runs on the page can read it, so one
XSS is one stolen administrator session. Visnyk instead sets the session as an httpOnly
cookie scoped to `/admin`, which no script can read at all — `document.cookie` is empty
even while signed in.

`SameSite=Strict` does the CSRF work that would otherwise need a token: no cross-site
navigation or request carries this cookie, so there is nothing for an attacker's page to
ride on. That is why no CSRF token appears anywhere in the codebase — its absence is
deliberate, not an omission.

## Consequences

The API accepts either the cookie or an `Authorization: Bearer` header, because
Installations and Publishers are not browsers and have no cookie jar. Both paths resolve
through the same `AuthService`, so revocation rules cannot drift between them.

The dev server proxies `/admin` to the API rather than calling it cross-origin, so the
cookie behaves in development exactly as it does behind nginx. A future admin UI served
from a different origin would break this and would need a different design.
