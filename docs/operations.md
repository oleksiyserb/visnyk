# Running Visnyk

## The first deploy

One VPS, one hostname, and Docker. Nothing else has to be installed — the image carries
the built console, and the entrypoint applies the migrations.

### Before you start

Point an `A` record at the machine and let it resolve before going further. Let's Encrypt
checks the name from the outside; a certificate cannot be issued for a hostname that does
not yet point here. Open 80 and 443, and keep 5432 shut — Postgres never leaves the
compose network.

### The steps

```bash
git clone https://github.com/oleksiyserb/visnyk.git && cd visnyk
cp .env.example .env
```

Fill in `.env`. `VISNYK_HOST` and `VISNYK_PUBLIC_URL` are the hostname you just pointed
here; `POSTGRES_PASSWORD` is yours to invent; the two secrets are generated:

```bash
docker run --rm -it node:22-alpine sh -c 'node -e "console.log(require(\"crypto\").randomBytes(32).toString(\"base64url\"))"'
```

Run it twice — once for `VISNYK_MANIFEST_KEY`, once for `VISNYK_SECRET_KEY`. Back the
first one up somewhere else: restoring onto an instance with a different manifest key
makes every client reject every manifest, correctly. Set
`VISNYK_BOOTSTRAP_ADMIN_IDENTIFIER` and `VISNYK_BOOTSTRAP_ADMIN_PASSWORD` too; they create
the first Server Admin and are removed afterwards.

Then the certificate, once:

```bash
deploy/init-tls.sh you@example.com
```

nginx names the certificate file in its 443 block and will not start without it, and until
nginx is up nothing answers the ACME challenge on port 80. The script breaks that circle
with certbot's standalone listener, which brings its own. Rehearse it with `--staging`
first if you like: the real endpoint allows five failures per hostname per hour.

The compose `certbot` service renews from then on, every twelve hours, and needs no
attention.

Now bring it up:

```bash
docker compose build api
docker compose up -d
```

Open `https://<your host>/`, sign in as the bootstrap admin, and enrol TOTP — the first
login requires it. Then **remove both bootstrap variables from `.env`** and
`docker compose up -d` again. They only ever act on an empty instance, but leaving a
password in a file that nothing reads is how it ends up somewhere it should not be.

### Deploying a later version

```bash
git pull && docker compose build api && docker compose up -d
```

Migrations run inside the container before the server starts, and the console is
republished from the image on every boot, so this is the whole procedure. Take a backup
first — see below.

## Getting back in

The bootstrap variables create the first Server Admin on an *empty* instance and do
nothing afterwards, and changing a password requires the current one. A sole administrator
who forgets theirs has no way back in through the interface.

```bash
docker compose exec api node dist/ops/reset-password.js <identifier>
```

It asks for the new password twice, without echoing it, and drops every existing session
for that account. TOTP stays enrolled — add `--clear-totp` if the authenticator is gone
too, and the next login will ask to enrol again.

Run it on the host, as somebody who already has the machine. It is deliberately not an
endpoint: an unauthenticated way to replace an administrator's password is the thing this
server exists to not have.

## Deploying automatically

A version tag is the only thing that reaches the server. `.github/workflows/deploy.yml`
builds the image once, pushes it to `ghcr.io/<owner>/visnyk-api`, and the host pulls it —
so what runs in production is the artifact CI tested, not one the server built for itself.

### On the server, once

```bash
sudo mkdir -p /srv/visnyk && cd /srv/visnyk
```

Put `.env` there and obtain the certificate as in the first deploy above. The host needs
Docker, the compose file and `deploy/` — which the workflow keeps in step — and nothing
else: no clone, no Node, no pnpm.

Log in to the registry once, with a token that may only read packages:

```bash
docker login ghcr.io -u <your-github-user>
```

### In the repository

Secrets:

| | |
|---|---|
| `VPS_HOST` | address the workflow connects to |
| `VPS_USER` | the account it connects as |
| `VPS_SSH_KEY` | its private key, whose public half is in that account's `authorized_keys` |
| `VPS_HOST_KEY` | the server's public host key, one `known_hosts` line |

`VPS_HOST_KEY` is what keeps the deploy from trusting whatever answers on the day.
Read it off the server with `ssh-keyscan <host>`, once, and check it against
`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` there.

Variables, all optional: `VPS_PORT` (22), `VPS_PATH` (`/srv/visnyk`), and `VISNYK_HOST`,
which if set makes the workflow check the console answers afterwards.

### Deploying

```bash
git tag v1.0.1 && git push origin v1.0.1
```

Rolling back is the same pull with an older tag:

```bash
VISNYK_IMAGE_TAG=v1.0.0 deploy/remote-update.sh
```

Every version stays in the registry, so this is always available.

## Transferring the repository

Nothing in the code names the account that owns it — `apps/api/src/ops/owner-not-baked-in.test.ts`
fails if that changes. The deploy workflow reads the owner from the repository it runs in,
and the console reads it from configuration. What is left is:

- **`VISNYK_SOURCE_REPO` in `.env`** — the console quotes it when it tells a developer to
  use `uses: <owner>/visnyk@v1`. Unset it and the page explains the CLI instead.
- **`VISNYK_IMAGE` in `.env`** — only if you pull by hand; the workflow passes its own.
- **The registry**: packages move with the repository, but the first deploy under the new
  owner pushes to a new path, so `docker login` again on the host.
- **Prose**: `README.md`, this file and `docs/examples/` quote a concrete owner because a
  reader needs something to copy. They are wrong after a transfer and nothing enforces it.

Anything that already installed a client keeps working: a client pins keys and a server
URL, neither of which is a repository.

## Backups

Visnyk's state is in two places that must be restored together: artifact bytes on the
filesystem and their metadata in Postgres. Neither is useful alone.

### The order is not the obvious one

Publishing writes the artifact file first and inserts its database row second — see
`stageArtifacts` in [publish.service.ts](../apps/api/src/releases/publish.service.ts). A
file therefore always exists before anything points at it.

That single fact decides the backup order:

| Order | A release published mid-backup leaves | Restore is |
|---|---|---|
| **Database, then files** | a file nothing references | fine — the orphan is untidy, not broken |
| Files, then database | a row pointing at bytes never captured | **broken**, and it looks fine until somebody downloads |

The instinct is to copy the big slow thing first. That is the wrong order, and it fails
silently. [`deploy/backup.sh`](../deploy/backup.sh) does it correctly and says why in a
comment, so nobody "optimises" it later.

### Taking one

```bash
deploy/backup.sh /var/backups/visnyk
```

It writes three files: the database dump, the artifacts tarball, and a `manifest.txt`
recording row counts and sizes. The manifest is what lets you check a restore worked
instead of assuming it did.

`incoming/` — half-finished chunked uploads — is deliberately excluded. Anything in it was
being uploaded when the snapshot ran and will be re-uploaded by CI.

### Restoring

```bash
deploy/restore.sh /var/backups/visnyk/visnyk-20260823T101500Z
```

It stops the API first, because a restore that races a live publish produces exactly the
inconsistency the whole procedure exists to avoid. It ends by running the consistency
check below, so the restore reports its own success rather than leaving you to find out
later.

## Checking the two halves agree

```bash
pnpm --filter @visnyk/api verify:storage
pnpm --filter @visnyk/api verify:storage -- --deep
```

It walks the relationship in both directions:

- **Rows the store cannot satisfy** — a missing file, or one whose length does not match.
  Downloads of these fail. Exit code is non-zero, and the report names the product,
  version and target so you know what to restore or yank.
- **Files nothing references** — orphans. Expected after a publish that overlapped a
  backup. Safe to delete once no restore is in flight.
- **`--deep`** re-hashes every artifact against the SHA-256 in its signed descriptor. It
  reads the whole store, so it is a scheduled job rather than a routine one — but it is the
  only check that catches a file quietly corrupted in place, where the length still matches.

Run it after every restore, and on a schedule if the store lives on anything you do not
fully trust.

## Rehearsing a restore

An untested backup is not a backup. Rehearse on a throwaway stack, not production:

```bash
# 1. A second stack, isolated from the real one.
COMPOSE="docker compose -p visnyk-rehearsal -f compose.dev.yml"

# 2. Restore last night's snapshot into it.
COMPOSE="$COMPOSE" deploy/restore.sh /var/backups/visnyk/visnyk-20260823T101500Z

# 3. Compare against the manifest the snapshot recorded.
$COMPOSE exec -T postgres psql -U visnyk -d visnyk -tAc 'select count(*) from artifacts'

# 4. Prove a client can still be served, not just that rows exist.
curl -H "Authorization: Bearer $INSTALLATION_TOKEN" \
  "http://localhost:3000/d/$PRODUCT_SLUG/manifest.json?target=windows-x64&version=0.0.1"
```

Step 4 is the one people skip and the one that matters. Row counts prove the dump loaded;
only fetching a manifest and downloading an artifact proves the instance actually works.

Note what a restore does **not** bring back. Sessions are in the database and survive, but
both secrets live in `.env` and are in no snapshot:

- **`VISNYK_MANIFEST_KEY`** — restore onto an instance with a different one and every
  client rejects every manifest, correctly, as signed by someone else. This is the one
  that must be backed up separately and somewhere else.
- **`VISNYK_SECRET_KEY`** — losing it costs live download links and in-flight logins,
  both of which expire in about five minutes anyway. Generate a new one and move on.

## The two secrets

| | What it is | Replacing it |
|---|---|---|
| `VISNYK_MANIFEST_KEY` | Ed25519 seed signing every manifest. Clients pin its public half. | Needs the staged procedure below |
| `VISNYK_SECRET_KEY` | Symmetric secret for download links and login challenges. Nobody pins it. | Restart; costs about five minutes of stale links |

Generate them with `pnpm keygen` and `pnpm secret`.

They were one value until [ADR-0010](./adr/0010-separate-published-and-internal-secrets.md).
Keeping them apart is what lets a manifest rotation happen without disturbing anything
else.

## Rotating the server's manifest key

`VISNYK_MANIFEST_KEY` signs every manifest envelope, and clients pin its public half. A
client that has not learned a new key rejects everything signed with it — correctly, since
from its side that is an impostor.

Clients therefore pin a **set** of server keys and report which ids they accept, so this
is a fact to read rather than a date to guess at. See
[ADR-0009](./adr/0009-server-key-rotation-by-client-key-set.md) for why not dual
signatures.

### The procedure

1. **Generate the new key** and keep it beside the old one, unused for now:

   ```bash
   pnpm keygen
   ```

2. **Ship a client build that pins both.** The server still signs with the old key, so
   nothing changes for anyone:

   ```ts
   serverKeys: { 'oldKeyId': 'oldPublicKey', 'newKeyId': 'newPublicKey' }
   ```

3. **Wait, and watch.** Admin console → **Key rotation**. It reports three numbers:
   accept the current key, accept only an older one, and *too old to say*. The third is the
   one people get wrong: a client that reports nothing is not evidence of safety, it is a
   build from before reporting existed. Rotate only when both the second and third are
   zero.

4. **Switch** `VISNYK_MANIFEST_KEY` to the new key and restart. Manifests are re-fetched
   constantly and short-lived, so the change takes effect in minutes — and so does putting
   it back, which is the safety net if step 3 was misread.

5. **Later, drop the old key** from a subsequent client build. There is no hurry; an extra
   pinned key costs nothing.

### What else the switch disturbs

Nothing. That is deliberate, and it used to be otherwise.

`VISNYK_MANIFEST_KEY` once doubled as the root for download-link and login-challenge
signatures, so every rotation quietly broke both. Those now hang off `VISNYK_SECRET_KEY`
instead ([ADR-0010](./adr/0010-separate-published-and-internal-secrets.md)), and a manifest
rotation leaves live links and half-finished logins alone.

### If you rotate too early

Affected clients report `manifest.untrusted`. Put the old value back and restart; they
recover on their next poll. Nothing is corrupted — a manifest is derived per request and
never stored.

Note that an installation is *not* locked out by this: its credential is unaffected. Only
the manifest fails to verify.

## Access request notifications

An access request sits in a product's **Access** tab until somebody looks. On an external
product that is the difference between a customer waiting minutes and waiting days.

Set `VISNYK_SMTP_URL` to anything nodemailer accepts and the server emails the people who
can act on it. Leave it unset and nothing is sent; requests still queue, and somebody has
to check.

```bash
VISNYK_SMTP_URL=smtp://user:password@mail.company.com:587
VISNYK_MAIL_FROM=Visnyk <visnyk@company.com>
```

**Who gets told.** A product's own admins, by email. Only when a product has none does it
fall back to Server Admins, so a large instance does not funnel every request to the same
few people. An admin with no email address, or a suspended one, is skipped.

**One message per burst.** A sweep runs every minute and gathers everything still
unannounced, so ten registrations in the same minute produce one message naming ten people
rather than ten messages.

The record of what has been announced is a column in the database, not a timer. A restart
in the middle of a burst therefore loses nothing, and neither does a mail server that was
down — the request stays unannounced and the next sweep tries again. A request nobody was
told about is the one failure worth engineering against; a duplicate email is not.

**A product with a waiting request and no admin who has an email** is reported on the
**Server** page rather than silently dropped. Those requests stay unannounced until such
an admin exists.

**Checking it works** without waiting for a real request: **Server** → *Send a test
message*. It verifies the connection and then emails the address on your own account.

In development, `compose.dev.yml` runs a mail catcher — point `VISNYK_SMTP_URL` at
`smtp://localhost:1025` and read what was sent at <http://localhost:8025>.

## What to schedule

| Job | How often | Why |
|---|---|---|
| `deploy/backup.sh` | nightly | the whole point |
| `verify:storage` | daily | catches drift the day it appears, not at restore time |
| `verify:storage --deep` | weekly | silent corruption, where the length still matches |
| A rehearsal | quarterly, and after any change to either half | an untested backup is a guess |
| Check **Server** | before touching `VISNYK_MANIFEST_KEY` | the only way to know a rotation is safe |
| Send a test message | after any change to mail settings | silence is indistinguishable from working |

## Pruning

Nothing deletes artifacts automatically. Yanking a release stops it being served but keeps
the bytes, deliberately: yanking is often reversed, and the bytes are the evidence when a
release is being investigated.

To reclaim space, use the orphan list from `verify:storage` — those files are referenced by
nothing at all. Never delete by path guessed from a version number: a yanked release still
has a row, and removing its file turns a reversible decision into a permanent one.
