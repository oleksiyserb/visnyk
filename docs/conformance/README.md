# Conformance vectors

Prepared inputs with known-correct answers. Feed each one to your implementation and
compare — no guessing whether it works.

They exist because [the protocol](../protocol.md) has a few places where a reasonable
implementation is quietly wrong, and the symptom appears in production rather than in
testing: a signature that stops verifying the first time somebody writes release notes in
Ukrainian.

## Running them

Against the Python reference client:

```bash
python docs/conformance/run.py
```

Against the TypeScript implementation, as part of the normal suite:

```bash
pnpm --filter @visnyk/manifest test
```

Both must pass. They run the same 29 vectors, which is the point: a change on the server
that the published protocol did not follow shows up as a failure here rather than as
broken clients.

## Reading a vector

```json
{
  "name": "canonical-cyrillic",
  "kind": "canonical",
  "why": "Non-ASCII stays literal UTF-8. Libraries that escape to \\uXXXX by default break every signature over Ukrainian release notes.",
  "input": { "notes": "Виправлено помилку синхронізації" },
  "expect": { "bytes": "{\"notes\":\"Виправлено помилку синхронізації\"}" }
}
```

`why` says what the case guards against; the runner prints it on failure, so a red line
tells you what is actually broken rather than only that something is.

## The four kinds

| Kind | Input → expected |
|---|---|
| `canonical` | a value → the exact bytes that get signed. No crypto; run these first |
| `descriptor` | a signed release + a public key → accept, or reject with a code |
| `manifest` | a signed manifest + pinned keys + a clock + a stored serial → accept with a release list, or reject with a code |
| `semver` | version pairs → which is newer |

Start with `canonical`. Everything else fails for the same reason if those do, and only
those tell you *why*.

## What they cover

**Canonical JSON (7)** — key sorting, literal UTF-8, explicit null vs absent field,
escaping, nested sorting with array order preserved, plain integers.

**Descriptors (9)** — valid baselines including one with Cyrillic notes and one with the
optional field absent; tampered version; tampered artifact hash; wrong key; a forged
key id, which catches implementations that check the id and forget the signature; and a
descriptor carrying fields from a later revision of the schema, which must be accepted
whole and rejected when one of those fields is edited in transit.

**Manifests (10)** — valid; an unknown key id that must be *skipped* rather than fatal;
a tampered release under a known key that must reject the whole document; a release
spliced in from another product; a replayed lower serial; an equal serial, which is fine;
an expired manifest; an envelope signed by the wrong server key; and a client pinning
both the old and new server key, which is what makes rotation possible; and one carrying
a field added after the client was built.

**Semver (1)** — ten ordering pairs, including that `1.0.0` outranks `1.0.0-rc.1` and that
`rc.10` outranks `rc.9`.

## Regenerating

After any change to what gets signed:

```bash
pnpm --filter @visnyk/manifest build
node docs/conformance/generate.mjs
```

Keys and timestamps are fixed, so regenerating an unchanged protocol leaves `git diff`
empty. A non-empty diff means the signed shape moved, and every client implementation
needs to hear about it.
