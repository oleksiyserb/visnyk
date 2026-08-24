# A signature covers the document as sent

A Release descriptor is signed in CI and verified in an application that may have been
compiled years earlier. Between those two moments the schema gains fields.

The TypeScript implementation validated first and hashed the result. Validation drops
fields it does not recognise, so it hashed a document with the new fields missing —
a different document, and therefore a different signature. Every addition, however
optional, would have rejected the entire manifest on every installed client. The C++ and
Python clients canonicalise what arrived and were unaffected; the same three vectors that
now cover this passed there unchanged.

**Verify, sign and store the document as received. Validate a copy beside it, and read
only the copy.** The two differ by exactly the fields this build is too old to know.

## What this makes safe, and what it does not

An unknown field is inside the signature, so it cannot be added, removed or edited in
transit — vector `descriptor-unknown-field-tampered` is that half of the rule. The risk is
not forgery; it is meaning.

A client ignores what it cannot read. So a field may be added to a signed document only
when ignoring it is **safe**, not merely possible:

- **Safe:** an optimisation the client may skip — a patch it could apply instead of a full
  download, a mirror it could prefer. Skipping costs bandwidth, not correctness.
- **Not safe:** anything that _narrows_ when a release applies — a minimum OS version, a
  required capability, a target restriction. An old client ignoring it installs something
  it should have refused.

The second kind needs the schema literal (`visnyk.release/3`) bumped, which old clients
reject outright rather than misread. That is what the literal is for, and it is checked
before the signature for the reason in ADR-0013.

## Costs

The document reaching storage is no longer bounded by a schema, so publishing bounds it
instead: 64 KB of canonical JSON, because every manifest response carries it back out.
Canonicalisation is also no longer bounded by a schema, so it refuses to descend past 64
levels.

Trusting a fresh CI to be sane about this is deliberate: it holds the Product's release
key, and anything it signs is already believed.

## Considered options

**Bump the schema literal for every addition.** Correct and useless: it converts each
optional field into a fleet-wide forced upgrade, which is what optional exists to avoid.

**Parse permissively, keeping unknown fields in the validated value.** One line in Zod,
and it infers an index signature — so a typo in any field name stops being a type error
everywhere descriptors are constructed. It also hands the application fields nothing
validated. Verifying against the received document costs one indirection and gives up
neither.
