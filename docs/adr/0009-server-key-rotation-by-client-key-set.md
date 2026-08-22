# Server keys rotate through the client's pinned set, not through dual signatures

A client pins the server's manifest key. Replacing that key on the server invalidates
every manifest for every client that has not yet learned the new one, so rotation needs an
overlap where both keys are acceptable.

The overlap lives on the **client**: it pins a set of server keys, keyed by key id, and
verifies against whichever one the envelope names. This is exactly how release keys
already work, so the two halves of the trust model now have one shape instead of two.

Rotation is then:

1. Ship a client build pinning `{old, new}`. Nothing changes server-side; everything keeps
   working.
2. Wait until installations report they trust the new key. They report which key ids they
   accept, so this is a fact to read rather than a version number to reason about.
3. Switch `VISNYK_MANIFEST_KEY` to the new key.
4. Ship a later build pinning `{new}` alone.

## Considered options

**Signing each manifest with both keys** was the first instinct, and is what the issue
asked for. It is genuinely more robust: the order of the client and server changes stops
mattering, and there is no moment when a stale client is broken.

It was rejected because it changes the wire format. `signature` and `keyId` on the
envelope would become a list, which every client implementation must handle — including
the C++ one that does not exist yet — and it invalidates the published conformance
vectors. That is a large, permanent cost paid for a window that is minutes long and fully
observable.

The deciding argument is that a manifest is short-lived and re-fetched constantly. A
premature switch is not a corruption; it is an outage that ends the moment the environment
variable is put back. Set against a format change carried by every future client, the
recoverable failure is the better trade.

## Consequences

Step 3 must not be taken on a guess. Installations report the key ids they trust so the
admin console can answer "is it safe yet" exactly, and the procedure in
[operations.md](../operations.md) says to check it rather than to count days.

Clients written before this ADR pinned a single key and report nothing. They appear as
unknown in the readiness view, which is the correct answer — nobody can tell what they
trust — and they must be updated before any rotation.
