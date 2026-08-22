# The admin surface is internet-facing, and pays for it in controls

Visnyk runs on a public VPS, so `/admin/*` is reachable from the internet rather than
sitting behind a VPN. This is a deliberate trade of attack surface for operability: a
Product Admin can approve an Enrollment or cut a compromised Installation loose from
anywhere, without VPN enrolment being a prerequisite for administering the system.

## Consequences

The exposure is bought back explicitly, and none of these are optional:

- TOTP is mandatory for every Server Admin and Product Admin, enforced at first login.
- Destructive actions — revoking access, deleting a Release, rotating a signing key —
  require re-authentication even inside a live session.
- Admin authentication is rate limited with progressive lockout, and answers identically
  for unknown and known identifiers so accounts cannot be enumerated.
- An optional per-account IP allowlist exists for operators who want it.
- Every privileged action is written to an append-only audit log.

Route prefixes are kept rigidly separate (`/admin`, `/d`, `/enroll`, `/ci`) so that
moving the admin surface behind a VPN or an allowlist later is an nginx rule and not a
refactor. Nothing in application code may assume the two surfaces share an origin.
