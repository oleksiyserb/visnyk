# Integrating a Product with Visnyk

Step by step, for the developer wiring an application to Visnyk and for the admin setting
the Product up. Terms in bold are defined in [CONTEXT.md](../CONTEXT.md).

Every product's own values — its slug, its URLs, its registered key ids — are shown in the
admin UI under **Product → Integration**. This page explains what those values are for.

---

## Part 1 — Admin: set the Product up

### 1.1 Create the Product

Admin UI → **Products** → **New product**. Choose the **audience**:

- `internal` — your own staff
- `external` — your customers

Visnyk gives the Product a **slug** like `atlas-desktop-01c2e3e3f5`. It is deliberately
unguessable so Products cannot be enumerated, but it is _not_ a secret and grants nothing
on its own. Access always comes from a credential.

### 1.2 Decide how people get in

Under **Settings**, set the **Enrollment Policy**. These switches are independent:

| Setting                            | Effect                                                           |
| ---------------------------------- | ---------------------------------------------------------------- |
| `collectFields` / `requiredFields` | Which of email, full name, company, phone the app asks for       |
| `requiresPassword`                 | Off means the person types only a login; on means a password too |
| `requiresApproval`                 | On means an admin lets each person in by hand                    |
| `autoApproveEmailDomains`          | Anyone with an email at these domains is admitted automatically  |
| `defaultChannel`                   | `stable` for everyone; beta is granted per person afterwards     |
| `offlineGraceDays`                 | How long a machine may run without reaching Visnyk               |

Two typical shapes:

- **External customer app** — collect nothing but a login, `requiresApproval: true`. The
  person installs, types a name, and waits for you to let them in.
- **Internal tool** — collect `email`, `autoApproveEmailDomains: ["company.com"]`. Staff
  get in immediately; anyone else lands in the pending list for a decision.

### 1.3 Decide what the Product ships

Every Product is one of two kinds. An **Application** is installed by a person and has
Members. A **Firmware** is flashed onto a device, has no Members at all, and reaches people
through the Applications that carry it.

A firmware is therefore its own Product, with its own repository, its own CI job and its
own signing key — and an Application declares the firmware it ships under **Settings →
Firmware this ships**. Two Applications may carry the same Firmware.

Each Product declares how its versions are written, `semver` or build `date`, and it takes
nothing else. See [ADR-0013](./adr/0013-firmware-is-a-product-without-members.md).

If you ship one desktop application and no firmware, nothing else in this guide changes.

### 1.4 Register the release signing key

The key that signs releases **never touches Visnyk**. Generate it wherever you keep CI
secrets:

```bash
npx @visnyk/manifest keygen
```

It prints three values. Put `VISNYK_SIGNING_KEY` into your CI secret store and nowhere
else. Paste `PUBLIC_KEY` into **Product → Keys & CI → Add key**.

This is what makes a compromised Visnyk unable to ship a release: it holds only the public
half and can verify signatures, never produce them. See
[ADR-0002](./adr/0002-two-layer-release-signing.md).

### 1.5 Create a CI credential

**Product → Keys & CI → New credential**. The token is shown once and never again. It can
publish to this one Product and do nothing else — it cannot read the admin API, cannot
touch other Products, and can be revoked at any time.

---

## Part 2 — Developer: publish from CI

Copy [docs/examples/github-workflow.yml](./examples/github-workflow.yml) into your product
repository. For firmware, [firmware-workflow.yml](./examples/firmware-workflow.yml) does
the same with MCU targets.

### 2.1 Set the secrets

| Kind     | Name                  | Value                              |
| -------- | --------------------- | ---------------------------------- |
| Secret   | `VISNYK_SIGNING_KEY`  | from `keygen`, step 1.4            |
| Secret   | `VISNYK_CI_TOKEN`     | from step 1.5                      |
| Variable | `VISNYK_SERVER`       | e.g. `https://updates.example.com` |
| Variable | `VISNYK_PRODUCT_SLUG` | the Product's slug                 |

### 2.2 One publish per Product

An **Application** and the **Firmware** it flashes are separate Products, published
separately, so a firmware fix does not drag the application's version number along with it.

```bash
# The desktop application: one version, several platforms.
npx @visnyk/manifest sign   --product "$VISNYK_PRODUCT_SLUG"   --version 1.4.2 --channel stable   --artifact windows-x64=dist/Setup.exe   --artifact linux-x64=dist/app.AppImage   --out release.json

npx @visnyk/manifest publish   --server "$VISNYK_SERVER" --product "$VISNYK_PRODUCT_SLUG"   --release release.json   --artifact windows-x64=dist/Setup.exe   --artifact linux-x64=dist/app.AppImage
```

The firmware is its own Product, published from its own repository by its own job, with its
own slug and its own signing key:

```bash
npx @visnyk/manifest sign   --product "$VISNYK_FIRMWARE_SLUG"   --versioning date --version 2026.08.23 --channel stable   --artifact esp32-s3=build/firmware.bin   --out firmware.json
```

Nobody enrols in that Product. Link it once under the application's **Settings → Firmware
this ships**, and everyone entitled to the application receives it, for exactly as long as
they are entitled to the application.

**Product and Target are different axes.** The Product is _which thing_ is shipped and
carries the version; the Target is _which build_ of it. One desktop Product has three
targets; one firmware Product may have one, until a second board revision appears.

Targets are free-form lowercase strings. `windows-x64` and `esp32-s3` are as valid as
`stm32f411` — nothing in the schema needs changing to add a new one.

### 2.3 Versions numbered by build date

A Product declares how its versions are written: `semver` (`1.4.2`) or `date`
(`2026.08.23`). Firmware is often the latter, which cannot be expressed as SemVer at all —
`08` is a leading zero, which SemVer forbids.

Prereleases are spelled the way SemVer spells them: `2026.08.23-beta.1`, ordered below the
`2026.08.23` it precedes, with `rc.10` after `rc.9` because numeric identifiers compare as
numbers. There is exactly one way to write a build date, so publishing the same one twice
is a `release.version_exists` conflict rather than a new build.

A Product takes **only** the scheme it declared. A semver Product refuses `2026.08.23` and
a date Product refuses `1.4.2`, both with `release.versioning_mismatch`.

See [ADR-0013](./adr/0013-firmware-is-a-product-without-members.md).

Visnyk refuses the publish if any of these fail:

| Check                                                        | Error                         |
| ------------------------------------------------------------ | ----------------------------- |
| Signature made by a key registered on this Product           | `release.unknown_signing_key` |
| Signature actually verifies over the descriptor              | `release.signature_invalid`   |
| Every uploaded byte hashes to what the descriptor claims     | `artifact.hash_mismatch`      |
| Uploaded size matches the descriptor                         | `artifact.size_mismatch`      |
| This version does not already exist on this Product          | `release.version_exists`      |
| The version is written the way this Product numbers releases | `release.versioning_mismatch` |

A valid signature is not enough on its own: uploading different bytes than the ones you
signed is rejected.

---

## Part 3 — Developer: sign a user in from the app

The snippets below are TypeScript. The console's **Integration** tab shows the same steps
in **C++ / Qt** and **Python / Qt**, filled in with this Product's real slug and keys —
pick the language there and copy from it rather than adapting these by hand.

What each language actually gets:

|            | What ships                                                              | What you write        |
| ---------- | ----------------------------------------------------------------------- | --------------------- |
| TypeScript | `@visnyk/client-sdk`, the whole chain                                   | the three calls below |
| Python     | `docs/examples/visnyk_client.py`, the whole chain                       | the same three calls  |
| C++        | `clients/cpp`, verification only — no HTTP, no storage, no dependencies | the fetching, with Qt |

The C++ core is deliberately not a client: it takes a parsed manifest and pinned keys and
tells you whether to trust it. Networking stays yours, which is why it drops into a Qt
application without argument.

Use [@visnyk/client-sdk](../packages/client-sdk). It handles the credential dance, the
signature chain and the rollback checks.

**Not on Node?** The SDK is TypeScript, so it reaches Electron and little else.

- **C++/Qt** — use [clients/cpp](../clients/cpp). It does the verification chain and leaves
  HTTP and the choice of crypto library to you, which is what a Qt application wants.
- **Python/Qt** — [docs/examples/visnyk_client.py](./examples/visnyk_client.py) is a
  complete client in about 230 lines.
- **Anything else** — [the protocol](./protocol.md), then run the
  [conformance vectors](./conformance/) before you trust the port.

### 3.1 Create the client

Pin both key sets **inside your binary**. The release key is what lets the app distrust
the server. The server key set is what lets that key be replaced later without breaking
every installed client — pin it as a set even when it has one entry.

```ts
import { VisnykClient, fileStorage } from '@visnyk/client-sdk';

const client = new VisnykClient({
  server: 'https://updates.example.com',
  productSlug: 'atlas-desktop-01c2e3e3f5',
  releaseKeys: { JzZlra4fh2d9Z4Rq: 'Tgk3Le5kxgya…' }, // from Keys & CI
  serverKeys: { ad6PqB9l6chHDPwq: 'gyYl0iJseNYj…' }, // from Integration tab
  storage: fileStorage(`${app.getPath('userData')}/visnyk.json`),
  target: 'windows-x64',
  currentVersion: app.getVersion(),
});
```

### 3.2 Ask the server what to put on the sign-up form

Do not hard-code the fields. The admin can change the policy without shipping a new build:

```ts
const policy = await client.policy();
// → { productName, collectFields, requiredFields, requiresPassword, requiresApproval }
```

Render exactly `collectFields`, mark `requiredFields`, and show a password box only if
`requiresPassword`.

### 3.3 Register

```ts
const state = await client.register({
  identifier: 'ada',
  fields: { email: 'ada@company.com' },
});
```

The SDK generates a random **claim secret** locally and sends only its hash. That secret
never leaves the machine, so once an admin approves, only this machine can collect the
credential — knowing the login is not enough. See
[ADR-0007](./adr/0007-device-initiated-enrollment-claim.md).

`state.state` is one of:

| State               | What the app should show                                   |
| ------------------- | ---------------------------------------------------------- |
| `active`            | Signed in; carry on                                        |
| `awaiting_approval` | "Waiting for an administrator to approve you"              |
| `blocked`           | Access was suspended or revoked; `state.reason` says which |
| `not_registered`    | Show the sign-up form                                      |

### 3.4 On every start, try to activate

Cheap and idempotent. It returns `awaiting_approval` until an admin decides, then flips to
`active` on its own — no re-registration, nothing for the user to re-type:

```ts
const state = await client.activate('ada-laptop');
```

Each machine gets its own credential. Revoking a lost laptop in the admin UI does not lock
the person out of their other machines.

---

## Part 4 — Developer: keep the app updated

### 4.1 Check

```ts
const update = await client.checkForUpdate();
if (update) {
  // update.version, update.channel, update.notes, update.sizeBytes
}
```

Behind that one call, the SDK:

1. fetches the manifest with this machine's credential;
2. verifies the **server's** signature over the manifest;
3. rejects a manifest whose serial is lower than one already accepted — this is what stops
   a compromised server replaying an old, vulnerable release;
4. rejects an expired manifest;
5. verifies each release's **CI** signature against your pinned key;
6. picks the newest release **for this Product and target** that the person is entitled to.
   A flashing tool asks once and reads the entry for each firmware it manages: the manifest
   carries the newest release of the application and of every firmware it ships, in one
   response.

A release signed by a key the app does not know is skipped, not fatal — that is how key
rotation survives clients that have not updated yet. A release signed by a _known_ key with
a bad signature rejects the whole manifest, because that is tampering.

**Check `schema` before anything else, including the signature.** A client that skips this
and meets a document from a newer protocol reads it with the wrong rules: entries it takes
for alternatives of one thing are in fact separate Products, and it offers firmware to a
desktop installer. Refusing to update is a bad afternoon; flashing the wrong binary is a
dead board. Fail with `schema.unsupported`. Conformance vector
`descriptor-unsupported-schema` is a correctly signed document from the previous schema,
and exists to catch a client that does not.

### 4.1b Signing in through the company identity provider

If the Product collects email, it can offer single sign-on instead of a typed address. Ask
the policy:

```ts
const policy = await client.policy();
if (policy.oidc) {
  // show a "Sign in with <company>" button
}
```

Run the flow **yourself**, in the system browser: authorization code with PKCE, redirecting
to `http://127.0.0.1:<port>`, per RFC 8252. Visnyk holds no client secret and never sees
the authorization code. Then hand over what came back:

```ts
await client.signInWithOidc(idToken, nonce);
```

The nonce is the one you sent to the provider. It is what ties the token to this attempt,
and a token without it is refused — otherwise a token captured from an earlier sign-in
could be replayed into yours.

What Visnyk checks before it believes anything in the token: the signature against the
provider's published keys, the issuer, the audience, the expiry, the nonce, and that the
provider marked the address verified. Only then does the Product's enrollment policy run,
unchanged — the provider says who this is, the policy still says whether they may have it.

Somebody outside the domain still enrols by hand, and a Product may offer both.

See [ADR-0015](./adr/0015-the-identity-provider-vouches-instead-of-the-applicant.md).

### 4.2 Offline

If the server cannot be reached, the SDK falls back to the last manifest that verified and
keeps working until it expires. Length of that window is the Product's `offlineGraceDays`.
The app fails soft, not shut.

### 4.3 Download and install

```ts
const bytes = await client.download(update);
```

`download` compares the bytes against the SHA-256 **inside the signed descriptor** and
throws `artifact.hash_mismatch` if they differ. Only install what this call returns.

### 4.4 Beta access

Everyone is on `stable`. An admin grants beta per person in **Product → Access → Give beta
access**. A beta subscriber is offered beta _and_ stable, whichever is newer, so a quiet
beta line never strands anyone. The app needs no code for this — the entitlement arrives in
the manifest.

---

## Part 5 — Firmware without a Node client

An MCU that fetches for itself is not supported in v1. The supported shape is a PC tool or
gateway that authenticates as a normal **Installation**, downloads the firmware, verifies
the hash, and flashes the device locally. See
[docs/scope-v1.md](./scope-v1.md#firmware-delivery-path).

That tool is an ordinary client: everything in Parts 3 and 4 applies, with `target` set to
`esp32`, `stm32f411` or whatever your build produces.

---

## Error codes

The API answers with codes, never prose, so your app can show its own wording in its own
language.

| Code                                          | Meaning                                                   |
| --------------------------------------------- | --------------------------------------------------------- |
| `enrollment.pending_approval`                 | Registered, waiting for an admin                          |
| `enrollment.suspended` / `enrollment.revoked` | Access withdrawn                                          |
| `enrollment.claim_invalid`                    | This machine did not register, or the claim expired       |
| `enrollment.identifier_taken`                 | That login belongs to somebody else                       |
| `enrollment.missing_required_fields`          | `details.missing` names them                              |
| `enrollment.closed`                           | Self-registration is switched off for this Product        |
| `auth.invalid_credentials`                    | Wrong password, or a credential that was revoked          |
| `auth.token_expired`                          | The manifest or download link outlived its window         |
| `artifact.hash_mismatch`                      | Downloaded bytes are not what was signed — do not install |
| `product.not_found`                           | Wrong slug                                                |
