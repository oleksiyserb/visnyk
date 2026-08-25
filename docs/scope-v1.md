# Visnyk — v1 scope and stack

Terminology in this document follows [CONTEXT.md](../CONTEXT.md).
Decisions with lasting consequences are recorded in [adr/](./adr/).

## Constraint

Every dependency must be free and open-source. No paid services, no paid fonts,
no commercial licences of any kind.

## Stack

| Layer | Choice | Licence |
|---|---|---|
| Runtime | Node.js 22 LTS, TypeScript | MIT |
| API | NestJS on Fastify | MIT |
| Database | PostgreSQL 17 | PostgreSQL |
| Data access | Drizzle ORM + drizzle-kit migrations | Apache-2.0 |
| Schemas | Zod, shared between API, admin UI and client SDK | MIT |
| Frontend | React 19, Vite, TanStack Router, TanStack Query | MIT |
| Styling | Tailwind CSS with semantic CSS custom properties | MIT |
| i18n | i18next + react-i18next, ICU plurals | MIT |
| Crypto | `node:crypto` Ed25519 — no third-party crypto library | — |
| Passwords | argon2id | MIT |
| Second factor | TOTP (RFC 6238) via otpauth | MIT |
| Edge | nginx + certbot / Let's Encrypt | BSD / Apache-2.0 |
| Tests | Vitest, Supertest, Playwright | MIT |
| Packaging | pnpm workspaces, Docker Compose | MIT |

Repository layout: `apps/api`, `apps/admin`, `packages/schemas`, `packages/client-sdk`,
`packages/manifest` (signing and verification, shared by server, CI action and SDK).

nginx is load-bearing, not incidental: `X-Accel-Redirect` is what lets the application
authorize a 4 GB download without streaming it
(see [ADR-0003](./adr/0003-filesystem-storage-with-driver-seam.md)). Caddy has no
equivalent, so auto-TLS is traded for certbot.

## Deployment and network topology

Development runs locally; production is a VPS on a public domain behind TLS. The whole
surface — admin included — is therefore reachable from the internet, which is the single
largest security cost in this design and is compensated for in
[ADR-0006](./adr/0006-public-admin-surface.md).

Routes are split by prefix from the first commit so the surface can be narrowed later
without touching application code:

| Prefix | Audience | Exposure |
|---|---|---|
| `/d/*` | Installations and Members | public, read-only |
| `/enroll/*` | prospective Members | public, rate limited |
| `/ci/*` | Publishers | public, `vsnk_ci_` credentials only, rate limited per Product |
| `/admin/*` | Server and Product Admins | public today, one nginx rule away from private |

## Access model

Authorization is a Bearer credential, never a secret embedded in a URL. A Product's slug
is unguessable so Products cannot be enumerated, but the slug alone grants nothing —
secrets in URLs leak into proxy logs and browser history, and cannot be revoked per
Member.

Roles: Server Admin, Product Admin, Member, Publisher. Installations authenticate with
their own credential, issued when a Member first activates a copy, so revoking one
machine does not lock the person out of the others.

## Enrollment Policy

Independent per-Product switches, no form builder (see [ADR-0005](./adr/0005-fixed-enrollment-fields.md)):

- `collectFields` / `requiredFields` from the fixed catalogue
- `requiresPassword` — off means login identifier only
- `requiresApproval` — a Product Admin admits each Member by hand
- `autoApproveEmailDomains` — self-approval for a corporate domain
- `defaultChannel` — `stable` for everyone; `beta` is granted per Enrollment
- `offlineGraceDays`

## Manifest

One format across desktop and firmware. Targets are open strings, so `esp32` and
`stm32f411` sit alongside `windows-x64` with no schema change. Each entry carries version,
channel, target, size, `sha256`, download URL, and the CI-produced Release Descriptor
signature. The envelope carries `issued_at`, `expires_at` and a monotonic serial
(see [ADR-0002](./adr/0002-two-layer-release-signing.md)).

A Member on `beta` is offered beta and stable Releases, whichever is newer. A Member on
`stable` never sees beta.

## Design

- **Typeface**: Rubik (SIL OFL) — squarish geometric sans with softened corners, variable,
  Latin + Cyrillic. Exposed as a single `--font-sans` token. Ruberoid, the originally
  requested face, is a commercial Pepper Type release and is excluded by the free-only
  constraint; if it is ever licensed, swapping it is one `@font-face` block.
- **Density**: the admin UI is a console for scanning long lists of versions, machines and
  access decisions, so it is deliberately dense — 14px body, 13px tables, compact rows,
  tabular figures on every numeric column.
- **Theming**: v1 ships light, dark and system, and no palette switcher. Tokens are still
  structured on two axes — `data-palette` and `data-mode` on the root element — with
  `neutral` as the only palette, because components must read semantic tokens either way.
  Adding the pink palette later is one stylesheet and one option in a select.
- **Localisation**: full i18n wiring from the first commit. `en`, `uk` and `sr-Latn` all
  ship, chosen from a switcher in the header and remembered per browser. The API returns
  machine-readable error codes, never prose, so clients localise their own messages.

## In v1

Products (applications and firmware, each with its own version line), Channels,
Releases, Artifacts ·
resumable chunked upload · signed Manifests with
rollback protection · Enrollment with approval and revocation · per-Enrollment beta access ·
Installations reporting versions · Server Admin and Product Admin roles · mandatory TOTP
for admins · Publisher credentials and a reusable GitHub Action · admin UI · audit log of
every privileged action · English, Ukrainian and Serbian (Latin).

## Deferred to v2

Pink palette · staged rollouts and percentage rings · delta updates.

Delivered in v2 since: OIDC/OAuth sign-in ([ADR-0015](./adr/0015-the-identity-provider-vouches-instead-of-the-applicant.md)),
the S3 storage driver ([ADR-0014](./adr/0014-object-storage-behind-a-staging-disk.md)) and
device identity ([ADR-0017](./adr/0017-a-device-is-provisioned-not-enrolled.md)).

## Firmware delivery path

Firmware for STM32 and ESP32 is fetched by an authenticated desktop tool or gateway that
flashes the microcontroller locally. The gateway authenticates as an Installation like any
desktop copy, and that is still how every board reached over a wire is updated.

**The assumption that this was the only path did not hold.** A camera is on the network and
updates itself, so v2 adds a `Device`: a principal provisioned rather than enrolled, which
fetches the same Manifest and is revoked one board at a time. It was an authentication
change and not a format change, exactly as recorded here — the Manifest already described
MCU targets. See [ADR-0017](./adr/0017-a-device-is-provisioned-not-enrolled.md).
