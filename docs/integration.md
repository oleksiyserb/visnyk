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
unguessable so Products cannot be enumerated, but it is *not* a secret and grants nothing
on its own. Access always comes from a credential.

### 1.2 Decide how people get in

Under **Settings**, set the **Enrollment Policy**. These switches are independent:

| Setting | Effect |
|---|---|
| `collectFields` / `requiredFields` | Which of email, full name, company, phone the app asks for |
| `requiresPassword` | Off means the person types only a login; on means a password too |
| `requiresApproval` | On means an admin lets each person in by hand |
| `autoApproveEmailDomains` | Anyone with an email at these domains is admitted automatically |
| `defaultChannel` | `stable` for everyone; beta is granted per person afterwards |
| `offlineGraceDays` | How long a machine may run without reaching Visnyk |

Two typical shapes:

- **External customer app** — collect nothing but a login, `requiresApproval: true`. The
  person installs, types a name, and waits for you to let them in.
- **Internal tool** — collect `email`, `autoApproveEmailDomains: ["company.com"]`. Staff
  get in immediately; anyone else lands in the pending list for a decision.

### 1.3 Register the release signing key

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

### 1.4 Create a CI credential

**Product → Keys & CI → New credential**. The token is shown once and never again. It can
publish to this one Product and do nothing else — it cannot read the admin API, cannot
touch other Products, and can be revoked at any time.

---

## Part 2 — Developer: publish from CI

Copy [docs/examples/github-workflow.yml](./examples/github-workflow.yml) into your product
repository. For firmware, [firmware-workflow.yml](./examples/firmware-workflow.yml) does
the same with MCU targets.

Set in your repository:

| Kind | Name | Value |
|---|---|---|
| Secret | `VISNYK_SIGNING_KEY` | from `keygen`, step 1.3 |
| Secret | `VISNYK_CI_TOKEN` | from step 1.4 |
| Variable | `VISNYK_SERVER` | e.g. `https://updates.example.com` |
| Variable | `VISNYK_PRODUCT_SLUG` | the Product's slug |

The pipeline does two things:

```bash
# 1. Describe the build and sign that description. Runs where the key is.
npx @visnyk/manifest sign \
  --product "$VISNYK_PRODUCT_SLUG" --version 1.4.2 --channel stable \
  --artifact windows-x64=dist/Setup.exe \
  --artifact esp32=build/firmware.bin \
  --out release.json

# 2. Upload the bytes in resumable chunks, then publish.
npx @visnyk/manifest publish \
  --server "$VISNYK_SERVER" --product "$VISNYK_PRODUCT_SLUG" \
  --release release.json \
  --artifact windows-x64=dist/Setup.exe \
  --artifact esp32=build/firmware.bin
```

Targets are free-form lowercase strings. `windows-x64` and `esp32` are as valid as
`stm32f411` — nothing in the schema needs changing to add a new one.

Visnyk refuses the publish if any of these fail:

| Check | Error |
|---|---|
| Signature made by a key registered on this Product | `release.unknown_signing_key` |
| Signature actually verifies over the descriptor | `release.signature_invalid` |
| Every uploaded byte hashes to what the descriptor claims | `artifact.hash_mismatch` |
| Uploaded size matches the descriptor | `artifact.size_mismatch` |
| This version does not already exist | `release.version_exists` |

A valid signature is not enough on its own: uploading different bytes than the ones you
signed is rejected.

---

## Part 3 — Developer: sign a user in from the app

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
  releaseKeys: { 'JzZlra4fh2d9Z4Rq': 'Tgk3Le5kxgya…' }, // from Keys & CI
  serverKeys:  { 'ad6PqB9l6chHDPwq': 'gyYl0iJseNYj…' },  // from Integration tab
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

| State | What the app should show |
|---|---|
| `active` | Signed in; carry on |
| `awaiting_approval` | "Waiting for an administrator to approve you" |
| `blocked` | Access was suspended or revoked; `state.reason` says which |
| `not_registered` | Show the sign-up form |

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
6. picks the newest release for this target that the person is entitled to.

A release signed by a key the app does not know is skipped, not fatal — that is how key
rotation survives clients that have not updated yet. A release signed by a *known* key with
a bad signature rejects the whole manifest, because that is tampering.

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
access**. A beta subscriber is offered beta *and* stable, whichever is newer, so a quiet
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

| Code | Meaning |
|---|---|
| `enrollment.pending_approval` | Registered, waiting for an admin |
| `enrollment.suspended` / `enrollment.revoked` | Access withdrawn |
| `enrollment.claim_invalid` | This machine did not register, or the claim expired |
| `enrollment.identifier_taken` | That login belongs to somebody else |
| `enrollment.missing_required_fields` | `details.missing` names them |
| `enrollment.closed` | Self-registration is switched off for this Product |
| `auth.invalid_credentials` | Wrong password, or a credential that was revoked |
| `auth.token_expired` | The manifest or download link outlived its window |
| `artifact.hash_mismatch` | Downloaded bytes are not what was signed — do not install |
| `product.not_found` | Wrong slug |
