# The Visnyk client protocol

Everything a client needs, independent of language. Written for people implementing this
in C++/Qt, Python, C# or anything else where the TypeScript SDK is no use.

Three implementations exist to read alongside it:

- [clients/cpp](../clients/cpp) — the verification core in C++, no dependencies, crypto
  behind a two-method interface. Written for Qt applications.
- [clients/python](../clients/python) — ~230 lines, stdlib plus
  `cryptography`. The clearest thing to port from.
- [packages/client-sdk](../packages/client-sdk) — the TypeScript version, for Electron.

All three reject the same forgeries, and the C++ one does so with a different Ed25519
implementation again. If yours does not, it has a hole.

**Before you trust your port, run the [conformance vectors](./conformance/).** They are 29
prepared cases with known-correct answers, covering exactly the places where ports go
wrong. They are cheaper than reading this document carefully, and stricter.

---

## 1. What the client is defending against

A client trusts **the release signing key compiled into its own binary**, and nothing
else. In particular it does not trust the server it is talking to.

That gives three guarantees, and each costs one specific check:

| Threat                                                 | Check                                                   |
| ------------------------------------------------------ | ------------------------------------------------------- |
| Server serves a build nobody signed                    | Verify the release signature against the pinned key     |
| Server replays an old, vulnerable build it once signed | Reject a manifest serial below one already accepted     |
| Bytes altered in transit or at rest                    | Compare SHA-256 against the hash _inside_ the signature |

Skip any of them and the corresponding guarantee is gone. They are not optional layers.

---

## 2. Conventions

**base64url, unpadded.** Every key, signature and secret. Decoders that demand padding
must add `=` up to a multiple of four.

**Ed25519.** Public keys are 32 bytes (43 characters), signatures 64 bytes (86
characters).

**Key id.** `base64url(sha256(raw_public_key))[:16]` — 16 characters, used to pick the
right key without trying each one.

**Canonical JSON.** Signatures cover a canonical serialisation, not the bytes on the wire.
Both sides must derive identical bytes or every signature fails:

- object keys sorted by code point, ascending;
- no whitespace anywhere;
- an **absent** field contributes nothing; an **explicit `null`** is serialised as `null`.
  These are different, and conflating them breaks signatures. Do not "helpfully" strip
  nulls before hashing — vector `canonical-explicit-null` exists because one of the two
  reference implementations used to do exactly that;
- strings escaped as JSON requires, with non-ASCII left as literal UTF-8 — do **not**
  escape Cyrillic to `\uXXXX`;
- integers written plainly; the protocol never signs floats.

**Canonicalise the document you received, not a validated copy of it.** If you parse a
descriptor into a struct and re-serialise the struct, you hash only the fields your build
knows about — and the day the server adds an optional one, every signature you check
fails. Keep the parsed JSON and hash that. Vector `descriptor-unknown-field` is a
correctly signed descriptor carrying fields you have never heard of, and must be accepted;
`descriptor-unknown-field-tampered` is the same one edited in transit, and must not be.
See [ADR-0016](./adr/0016-a-signature-covers-the-document-as-sent.md).

In Python this is exactly:

```python
json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
```

In C++ with nlohmann/json, `json::dump()` on an `ordered_json` built with sorted keys and
no indent gives the same bytes; verify against a known-good vector before trusting it.

**Errors.** Every failure is `{"code": "...", "details": {...}, "requestId": "..."}` with
an HTTP status. Codes are stable identifiers; never parse the prose, there isn't any.
Show your own wording in your own language.

---

## 3. Enrolment

### 3.1 `GET /enroll/{slug}/policy`

Unauthenticated. Tells the client what to put on its sign-up form.

```json
{
  "productName": "Atlas Desktop",
  "collectFields": ["email"],
  "requiredFields": ["email"],
  "requiresPassword": false,
  "requiresApproval": true,
  "allowSelfEnrollment": true
}
```

Render exactly `collectFields`; mark `requiredFields`; show a password box only when
`requiresPassword`. Do not hard-code fields — an admin can change this without you
shipping a new build.

### 3.2 `POST /enroll/{slug}/register`

```json
{
  "identifier": "ada",
  "claimSecret": "<43 chars of base64url from a CSPRNG>",
  "fields": { "email": "ada@company.com" },
  "password": "optional"
}
```

→ `202 {"status": "pending" | "approved"}`

**Generate `claimSecret` on the machine, from a cryptographically secure RNG, and store
it.** The server keeps only its hash. It is what proves later that this machine — not
merely somebody who knows the login — is entitled to the credential. Losing it means
registering again.

### 3.3 `POST /enroll/{slug}/activate`

```json
{
  "identifier": "ada",
  "claimSecret": "<the same secret>",
  "password": "only when requiresPassword",
  "label": "ada-laptop",
  "target": "windows-x64"
}
```

→ `200 {"token": "vsnk_i_…", "channel": "stable", "offlineGraceDays": 14}`

Call this on **every start** until it succeeds. It is cheap and idempotent, and it flips
from `403 enrollment.pending_approval` to `200` on its own once an admin decides — the
user re-types nothing.

Store `token` as securely as your platform allows; it is this machine's credential. Each
call issues a _new_ Installation, so call it once per machine, not once per launch after
you already hold a token.

Failure codes worth branching on: `enrollment.pending_approval` (wait),
`enrollment.suspended` / `enrollment.revoked` (tell the user), `enrollment.claim_invalid`
(this machine is not the one that registered).

---

## 3b. A board that fetches for itself

Firmware flashed by a desktop tool needs none of this: the tool is enrolled and the board
is written to over a wire. This section is for hardware that reaches Visnyk over the
network on its own — a camera, say — where there is nobody to type a login.

Such a board is a **Device**: provisioned instead of enrolled. See
[ADR-0017](./adr/0017-a-device-is-provisioned-not-enrolled.md).

### 3b.1 What is in the image, and what is not

Compiled in: the Product slug, the release signing key, and a **provisioning key**
(`vsnk_p_…`) shared by every unit of that Product. The provisioning key is not a
credential — it buys one thing once.

Not compiled in, and not written at manufacture: anything per-unit. The board identifies
itself with the id its part was born with — an ESP32 eFuse MAC, an STM32 96-bit UID.

### 3b.2 `POST /device/{slug}/provision`

Called on first boot, and only when no credential is stored.

```json
{
  "provisioningKey": "vsnk_p_…",
  "hardwareId": "aa:bb:cc:dd:ee:01",
  "target": "esp32",
  "label": "line 3, bay 7"
}
```

→ `201 {"token": "vsnk_d_…", "channel": "stable"}`

**Store the token in non-volatile storage before doing anything else with it.** It is this
board's credential, and there is no second copy — the server keeps only its hash.

| Failure                               | Means                                                             |
| ------------------------------------- | ----------------------------------------------------------------- |
| `401 device.provisioning_key_invalid` | wrong key, or one that has been retired                           |
| `409 device.already_provisioned`      | this hardware id has a credential; an admin must unlock the board |
| `403 device.revoked`                  | this board has been cut off, permanently                          |
| `429 auth.rate_limited`               | too many refused attempts from this address                       |

`409` is the normal answer to a board that provisions when it already has a credential, so
**do not call this on every boot.** Call it when storage is empty. A board that has
genuinely been reflashed is unlocked once by an administrator, in the console.

### 3b.3 Everything after that

Identical to a desktop client. `GET /d/{slug}/manifest.json` with
`Authorization: Bearer vsnk_d_…`, the same query parameters, the same verification
algorithm in section 4, the same download rules in section 5. A Device reports its
`version`, `target` and `serverKeys` exactly as an Installation does, and that is what
fills the fleet view.

Two things are worth saying out loud for hardware:

**A clock.** Section 4 rejects a manifest past its `expiresAt` and needs about 300 seconds
of skew. A part with no RTC must set its clock — NTP, or the `Date` header of a response —
before that check means anything. A board that cannot tell the time cannot tell a replayed
manifest from a current one.

**The serial.** The rollback check needs the highest accepted `serial` to survive a reboot,
so it belongs in the same non-volatile storage as the token. Skipping it is how a board
gets talked back onto a version that was withdrawn.

A `401` on any of these means the credential is gone — revoked, or suspended. It is not a
reason to provision again; a suspended board is restored with the credential it already
has, and the reprovision path is behind an administrator on purpose.

---

## 4. Fetching and verifying the manifest

### `GET /d/{slug}/manifest.json?target=…&version=…`

Header: `Authorization: Bearer <installation token>`.

Query parameters:

| Parameter    | Purpose                                    |
| ------------ | ------------------------------------------ |
| `target`     | which build variant this copy is           |
| `version`    | what is installed now                      |
| `serverKeys` | comma-separated key ids this build accepts |

All three are how an admin sees the state of the fleet. `serverKeys` in particular is what
makes a key rotation a decision rather than a gamble: the console can show exactly which
installations would stop accepting manifests. A client that does not send it is counted as
unknown, never as ready.

```json
{
  "manifest": {
    "schema": "visnyk.manifest/3",
    "productSlug": "atlas-desktop-01c2e3e3f5",
    "productName": "Atlas Desktop",
    "serial": 42,
    "issuedAt": "2026-08-22T11:55:00.000Z",
    "expiresAt": "2026-08-22T23:55:00.000Z",
    "entitledChannels": ["stable"],
    "carries": ["sensor-firmware-91b2c4"],
    "releases": [
      {
        "descriptor": {
          "schema": "visnyk.release/3",
          "productSlug": "atlas-desktop-01c2e3e3f5",
          "versioning": "semver",
          "channel": "stable",
          "version": "1.4.2",
          "releasedAt": "2026-08-01T00:00:00.000Z",
          "artifacts": [
            {
              "target": "windows-x64",
              "filename": "Setup.exe",
              "sizeBytes": 31457280,
              "sha256": "c706…"
            }
          ]
        },
        "signature": "…86 chars…",
        "keyId": "JzZlra4fh2d9Z4Rq",
        "downloads": {
          "windows-x64": { "url": "https://…", "expiresAt": "…" }
        }
      },
      {
        "descriptor": {
          "schema": "visnyk.release/3",
          "productSlug": "sensor-firmware-91b2c4",
          "versioning": "date",
          "channel": "stable",
          "version": "2026.08.19",
          "releasedAt": "2026-08-19T00:00:00.000Z",
          "artifacts": [
            { "target": "esp32", "filename": "sensor.bin", "sizeBytes": 1048576, "sha256": "41ba…" }
          ]
        },
        "signature": "…86 chars…",
        "keyId": "Qk3mWc8tR1vNx7Ld",
        "downloads": {
          "esp32": { "url": "https://…", "expiresAt": "…" }
        }
      }
    ]
  },
  "signature": "…86 chars…",
  "keyId": "ad6PqB9l6chHDPwq"
}
```

`descriptor` is carried **verbatim** so you can re-derive the exact bytes that were
signed. `downloads` sits beside it because URLs are per-request and cannot be signed.

### The verification algorithm

Run these in order. Any failure means: do not install anything from this response.

1. **Schema.** If `manifest.schema` is not the version this build implements → reject
   (`schema.unsupported`). Do this before looking at the signature: a valid signature over
   a document written to other rules is still a document you cannot read. A client written
   before Firmware became a Product would take the entries in a manifest for alternatives
   of one thing and offer firmware to a desktop installer. Vector
   `descriptor-unsupported-schema` covers this with a correctly signed `visnyk.release/2`
   document.
2. **Server signature.** Look `keyId` up in your pinned **set** of server keys. Not
   present → reject (`release.unknown_signing_key`). Otherwise verify `signature` over
   `canonical(manifest)` → on failure reject (`release.signature_invalid`).

   Pin a set, not one key. It costs nothing while there is one entry, and it is the only
   thing that lets the server's key ever be replaced — see
   [ADR-0009](./adr/0009-server-key-rotation-by-client-key-set.md).

3. **Expiry.** If `expiresAt` + clock skew < now → reject (`auth.token_expired`). Allow
   about 300 s of skew.
4. **Rollback.** If `serial` < the highest serial you have ever accepted → reject. Persist
   that number across restarts, or this check does nothing. An equal serial is fine: a
   manifest is reissued on every request.
5. **Each release.**
   - `keyId` not among your pinned keys → **skip this entry and continue**. This is a key
     rotation your build has not seen; it must not be fatal.
   - `keyId` known but signature over `canonical(descriptor)` fails → **reject the whole
     manifest**. That is tampering, not rotation.
   - `descriptor.productSlug` is neither `manifest.productSlug` nor one of
     `manifest.carries` → reject. Someone spliced in a release from another product. A
     firmware entry is legitimate **only** when the manifest declares it, and `carries` is
     inside the server signature, so it cannot be added on the way through.
6. **Persist** the accepted serial.

### Firmware a build was made against

A Release of an application that carries Firmware names the Firmware versions it ships
with, inside its own signature:

```json
"firmware": [
  { "productSlug": "sensor-firmware-91b2c4", "version": "2026.08.20" }
]
```

The server offers those versions rather than whatever was published most recently, so a
flasher is never handed firmware it was never built against. Nothing is asked of the
client: the entries in `releases` are already the right ones, and the field is there so
you can show a person which firmware goes with the update they are being offered.

A release published before this existed has no `firmware` and keeps the older answer —
the last few versions, with the client choosing. See
[ADR-0018](./adr/0018-a-release-pins-the-firmware-it-ships-with.md).

### Choosing an update

Decide **which Product** you are asking about first: the one you fetched the manifest for,
or one of the Firmware it carries. Entries for anything else are not older versions of
yours, and their versions may not even be comparable — a build date and a semver share no
ordering.

From the surviving releases for that Product, take the one that is:

- in a channel you are entitled to — `stable` subscribers get `stable` only; `beta`
  subscribers get **both**, whichever is newer;
- has an artifact for your `target`;
- strictly newer than `currentVersion` by semver precedence — including that `1.0.0`
  outranks `1.0.0-rc.1`, and that numeric prerelease parts compare numerically
  (`rc.10` > `rc.9`), never as strings.

If several qualify, take the highest.

### Offline

Cache the last manifest that verified. When the server is unreachable, re-verify the
cached copy and use it while it is still inside `expiresAt`. Fail soft, not shut. The
Product's `offlineGraceDays` bounds how far this can go.

---

## 5. Downloading

`GET` the `downloads[target].url` as-is. The URL is already signed, bound to your
Installation and short-lived; add no headers.

Then, before doing anything with the bytes:

1. length equals `sizeBytes` from the descriptor, else `artifact.size_mismatch`;
2. SHA-256 equals `sha256` from the descriptor, else `artifact.hash_mismatch`.

Compare against the descriptor — the thing inside the signature — never against anything
the server told you separately.

---

## 6. Publishing (CI side)

Only needed if you are not using `@visnyk/manifest` — which is **not published to a
registry yet**, so `npx @visnyk/manifest` does not resolve; run it from a checkout, or
implement the three calls below. Credential: `Authorization: Bearer vsnk_ci_…`.

1. `POST /ci/{slug}/uploads` with `{target, filename, sizeBytes, sha256}` → `{uploadId}`.
2. `PUT /ci/{slug}/uploads/{uploadId}?offset=N` with `Content-Type:
application/octet-stream` and the raw chunk. `offset` must equal the bytes already
   stored; the response returns `receivedBytes`, which is where the next chunk goes. A
   dropped connection is resumed by re-sending from `receivedBytes`.
3. `POST /ci/{slug}/releases` with `{release: <signed descriptor>, uploads: {target:
uploadId}}`.

If the Product carries Firmware, the descriptor must name a version for **every** one of
them, and each must already be published. `visnyk-sign` takes `--firmware
<slug>=<version>`, repeated. The publish is refused with `release.firmware_not_pinned`,
`release.firmware_not_carried` or `release.firmware_version_missing` — so publish the
firmware first, then the application that ships it.

The server refuses the publish unless the signature is by a key registered on that
Product, the signature verifies, every uploaded artifact hashes to exactly what the
descriptor claims, and the version does not already exist. A valid signature over
different bytes is not enough.

---

## 7. Implementation checklist

Port these and you are done. Miss one and you have a hole:

- [ ] base64url without padding, both directions
- [ ] canonical JSON — sorted keys, no whitespace, omitted nulls, non-ASCII unescaped
- [ ] signatures checked over the document **as received**, fields you do not know included
- [ ] Ed25519 verification
- [ ] release key(s) **compiled in**, never fetched
- [ ] server key(s) pinned as a **set**, looked up by the envelope's key id
- [ ] `serverKeys` reported on every manifest request
- [ ] server signature checked before anything else is believed
- [ ] `expiresAt` honoured with a bounded clock skew
- [ ] highest accepted `serial` persisted and enforced
- [ ] unknown key id → skip; known key with bad signature → reject everything
- [ ] `productSlug` inside the descriptor matches the manifest
- [ ] semver comparison including prerelease precedence
- [ ] size and SHA-256 checked against the descriptor before install
- [ ] `claimSecret` from a CSPRNG, stored, never sent in the clear beyond registration
- [ ] `activate` retried on each start while pending
- [ ] last good manifest cached for offline use, and re-verified when used

For a Device (section 3b), additionally:

- [ ] `provision` called only when no credential is stored, never on every boot
- [ ] the credential and the highest accepted serial both in non-volatile storage
- [ ] a clock set before `expiresAt` is checked, on parts without an RTC
