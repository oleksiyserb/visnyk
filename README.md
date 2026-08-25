# Visnyk

A self-hosted distribution server for one company's software and firmware — desktop
installers, OTA packages and raw MCU binaries — serving each requester a signed manifest
of only what they are allowed to install.

- [CONTEXT.md](./CONTEXT.md) — the domain vocabulary. Read this first.
- [docs/scope-v1.md](./docs/scope-v1.md) — stack, network topology, v1 scope.
- [docs/adr/](./docs/adr/) — decisions that are expensive to reverse, and why.
- [docs/integration.md](./docs/integration.md) — step by step for the developer wiring an
  application, and for the admin setting a Product up. Each Product also has its own
  filled-in version in the admin UI under **Product → Integration**.
- [docs/protocol.md](./docs/protocol.md) — the wire protocol, for clients written in
  C++/Qt, Python or anything else the TypeScript SDK does not reach. A working Python
  reference client sits in [docs/examples/](./docs/examples/visnyk_client.py).
- [docs/conformance/](./docs/conformance/) — 24 signed test vectors any implementation can
  run to prove it got the protocol right. Run them before trusting a new port.
- [docs/operations.md](./docs/operations.md) — backups, restores and the consistency check.
  Read the section on ordering before writing your own backup script; the obvious order is
  the broken one.

## Layout

```
apps/api           NestJS API and admin backend
apps/admin         React admin UI
packages/schemas   Zod schemas shared by server, UI, CI action and client SDK
packages/manifest  Ed25519 signing, canonical JSON, client verification chain
packages/client-sdk  Update client for Node and Electron applications
clients/cpp        Verification core for C++/Qt applications
deploy/nginx       Reverse proxy: TLS, rate limits, X-Accel-Redirect
```

## Development

```bash
pnpm install
```

Start the database and a mail catcher:

```bash
docker compose -f compose.dev.yml up -d
```

Mail sent by the server is readable at <http://localhost:8025> once `VISNYK_SMTP_URL` is
set to `smtp://localhost:1025`. Leave it unset and no mail is sent at all.

Copy `.env.example` to `.env`, then generate the server's two secrets:

```bash
pnpm --filter @visnyk/manifest build && pnpm keygen && pnpm secret
```

`VISNYK_MANIFEST_KEY` signs manifests and is pinned by clients; `VISNYK_SECRET_KEY` covers
download links and login challenges and is pinned by nobody. They are separate so that
rotating the first does not disturb the second — see
[ADR-0010](./docs/adr/0010-separate-published-and-internal-secrets.md).

Apply migrations and run:

```bash
pnpm db:migrate && pnpm dev
```

To fabricate a Product with a signed Release and an Installation credential:

```bash
pnpm db:seed
```

It prints a product slug, an installation token and the release public key. Fetch a
manifest with them:

```bash
curl -H "Authorization: Bearer $INSTALLATION_TOKEN" "http://localhost:3000/d/$PRODUCT_SLUG/manifest.json?target=windows-x64&version=1.4.0"
```

## Running it

Everything the server needs is in one image, built from this repository:

```bash
docker compose build api
```

```bash
docker compose up -d
```

The container applies migrations before it starts and publishes the console it was built
with, so a deploy is that and nothing else — the host needs Docker and nothing more. It
needs `.env` beside the compose file: `VISNYK_HOST`, `POSTGRES_PASSWORD`, and the two
secrets below.

A first deploy also needs its certificate before nginx will start. The whole procedure,
from a bare VPS, is in [docs/operations.md](./docs/operations.md#the-first-deploy).

There is no `npx visnyk`: the server keeps a database and a pile of artifacts, so it is a
container and a volume rather than a command.

## Using the client in another product

The verification core is consumed straight from this repository. There is nothing to
publish and nothing to copy, which matters more than convenience: a copied verification
core drifts, and a drifted one is a hole nobody is looking at.

**C++/Qt** — CMake takes the subdirectory directly:

```cmake
include(FetchContent)
FetchContent_Declare(visnyk
  GIT_REPOSITORY git@github.com:oleksiyserb/visnyk.git
  GIT_TAG v1
  SOURCE_SUBDIR clients/cpp
)
FetchContent_MakeAvailable(visnyk)
target_link_libraries(your_app PRIVATE visnyk_client)
```

**Python** — pip takes it the same way:

```bash
pip install "visnyk-client @ git+ssh://git@github.com/oleksiyserb/visnyk.git@v1#subdirectory=clients/python"
```

**Electron/TypeScript** — `packages/client-sdk`, the same repository, the same tag.

Pin a tag rather than a branch, so a protocol change is something a product takes
deliberately. Then run the vectors against whatever you built:

```bash
python docs/conformance/run.py
```

## Publishing from another repository

This repository _is_ the action. A product's pipeline says:

```yaml
- uses: oleksiyserb/visnyk@v1
  with:
    server: ${{ vars.VISNYK_SERVER }}
    product: ${{ vars.VISNYK_PRODUCT_SLUG }}
    version: ${{ github.ref_name }}
    artifacts: |
      windows-x64=dist/Setup.exe
    signing-key: ${{ secrets.VISNYK_SIGNING_KEY }}
    token: ${{ secrets.VISNYK_CI_TOKEN }}
```

Nothing is installed from a registry: the action runs a bundle committed at
`action/dist/visnyk.mjs`, which CI rebuilds and compares, so it cannot drift from the
sources it was built from. Signing happens in the caller's own runner and the key never
reaches the server.

While this repository is private, allow other repositories to use it under
**Settings → Actions → General → Access**, and tag a release the callers can pin:

```bash
git tag -f v1 && git push -f origin v1
```

`@visnyk/manifest` itself is not published to any registry, so `npx @visnyk/manifest` does
not resolve. Outside CI, run it from a checkout:

```bash
pnpm --filter @visnyk/manifest build && node packages/manifest/dist/cli.js keygen
```

## Signing a release from CI

The release signing key never reaches the server. Generate one, keep the private half in
your CI secret store, and register the public half on the Product:

```bash
node packages/manifest/dist/cli.js keygen
```

Then in the pipeline:

```bash
node packages/manifest/dist/cli.js sign --product my-product-slug --version 1.4.2 --channel stable --artifact windows-x64=dist/Setup.exe --artifact esp32=build/firmware.bin --out release.json
```

`release.json` carries the descriptor and its detached signature. Uploading it to Visnyk
publishes the Release; Visnyk stores the signature but cannot produce one.

## API surface

Routes are split by prefix so the admin surface can be taken private with one nginx rule
(see [ADR-0006](./docs/adr/0006-public-admin-surface.md)).

| Prefix                                    | Caller                       | Notes                                                             |
| ----------------------------------------- | ---------------------------- | ----------------------------------------------------------------- |
| `/admin/auth/*`                           | staff                        | password, then mandatory TOTP; `elevate` opens the re-auth window |
| `/admin/products/*`                       | Server Admin, Product Admin  | products, admins, signing keys, publishers                        |
| `/admin/products/:slug/releases/*`        | Product Admin                | list, inspect, yank, unyank                                       |
| `/admin/products/:slug/enrollments/*`     | Product Admin                | approve, suspend, revoke, set channel                             |
| `/admin/products/:slug/installations`     | Product Admin                | reported versions, revoke a machine                               |
| `/admin/products/:slug/devices`           | Product Admin                | the fleet; suspend, revoke, unlock a reflash                      |
| `/admin/products/:slug/provisioning-keys` | Product Admin                | the key compiled into a firmware image                            |
| `/enroll/:slug/*`                         | anyone with the link         | register, activate, sign in                                       |
| `/device/:slug/provision`                 | an unprovisioned board       | a shared key, exchanged once for its own                          |
| `/d/:slug/manifest.json`                  | Installation, Member, Device | signed manifest                                                   |
| `/d/:slug/artifact/:id`                   | signed URL only              | no bearer token; the URL is the credential                        |

Rate limiting lives in nginx, not in the application, and is keyed on the address nginx
saw rather than on a forwarded header anybody can write: 5 requests a minute to `/enroll/`
and `/device/`, 60 to `/admin/`, 600 to `/d/` — loose, because a whole factory of boards
can sit behind one address. On top of that the application counts failed sign-ins per
account and per address, and refused provisioning attempts per address.

Destructive routes — retiring a key, revoking a publisher or an enrollment, yanking a
release, archiving a product — additionally require an elevated session and answer
`auth.reauth_required` without one.

## Tests

```bash
pnpm test
```
