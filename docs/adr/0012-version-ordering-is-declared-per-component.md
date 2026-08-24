# Each Component declares how its versions are ordered

> **Reframed by [ADR-0013](0013-firmware-is-a-product-without-members.md).** The Version
> Scheme is declared on the Product, and the date scheme now spells prereleases the way
> semver does (`2026.08.23-beta.1`) rather than counting builds within a day.

Versions were SemVer, always. Firmware is often numbered by build date instead —
`2026.08.23`, and `2026.08.23.2` for the second build that day. That is not SemVer and
cannot be made into it: `08` is a leading zero, which SemVer forbids.

A **Component declares its version scheme**, `semver` or `date`, and every Release of that
Component is validated and ordered by it. Components never compare against each other, so
two schemes never meet.

## The date scheme

```
YYYY<sep>MM<sep>DD[<sep>N]     sep is "." or "-", the same one throughout
```

- `MM` and `DD` are zero-padded and must form a real calendar date. `2026.02.30` is refused.
- `N` is the build counter within the day. It starts at **2**: the first build carries no
  counter, so `2026.08.23.1` is refused as a second spelling of `2026.08.23`.
- Ordering compares `(year, month, day, N ?? 1)` numerically. Never the string.

## Both separators are accepted, and neither is canonical

`2026.08.23` and `2026-08-23` are one build written two ways. Normalising would be the
obvious fix and is not available: the version sits inside the bytes CI signed, so the
server cannot rewrite it without destroying the signature.

So the ambiguity is removed where it does damage rather than where it shows. Uniqueness
and ordering are decided on the parsed tuple, which makes publishing `2026-08-23` when
`2026.08.23` exists a duplicate-version conflict, not a second release. What remains is
cosmetic: a list that mixes both spellings looks untidy. A build pipeline emits one form.

## The scheme travels in the signed descriptor

The descriptor carries `versioning` beside `component` and `version`, and the Component
stores the scheme it expects. Publishing rejects a descriptor whose scheme disagrees.

The duplication is deliberate. A descriptor is verifiable on its own, straight out of CI
and before any server has seen it, and a document that cannot say how to read its own
version field is not self-describing. Deriving the scheme from the string instead is not
possible: `2026.8.23` is a valid SemVer and a plausible date.

## Considered options

**An opaque version string plus a monotonic `sequence` integer** was the recommendation,
and it is the more durable design: one comparison rule for every scheme that will ever
exist, no parsing in any client, and nothing to add when a component starts numbering
builds some third way. It was not chosen, and the cost it avoids is real — every
publisher must now supply a number that only ever increases, which is a thing CI can get
wrong silently, and which has no meaning to a person reading a release list.

**Writing dates as SemVer** — `2026.8.23` — needs no protocol change at all and sorts
correctly today. It is a convention rather than a rule: nothing stops someone publishing
`20260823`, and the ordering breaks with no error.

**Ordering by `releasedAt`**, already in the descriptor, removes version parsing
entirely. A republished old build, or a build agent with a wrong clock, then offers every
installation a downgrade.
