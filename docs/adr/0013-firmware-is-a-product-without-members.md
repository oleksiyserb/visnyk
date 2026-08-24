# Firmware is a Product without members

Supersedes [0011](0011-components-carry-their-own-version-line.md) and reframes
[0012](0012-version-ordering-is-declared-per-component.md).

A Component was a separately versioned thing **inside** one Product. It solved the version
problem and left two others standing:

- **A firmware cannot be shared.** Two applications that flash the same ESP32 board need
  two Components, in two Products, published twice from one repository.
- **A firmware has its own repository, its own CI and its own signing key**, and a
  Component has none of those. Nothing in the model matched the thing that actually
  produces the binary.

The second is the one that decides it. A firmware is built by a pipeline that pushes to
this server on its own schedule. That is precisely what a Product is.

## The model

**Product** keeps its meaning and gains a kind:

| | `application` | `firmware` |
| --- | --- | --- |
| Installer | yes | no |
| Members, Enrollments, Channels per person | yes | **no** |
| Own slug, signing keys, CI publishers, Releases, manifest | yes | yes |
| Reached by | its own manifest | the applications that carry it, and its own manifest |

An application **depends on** any number of firmware Products, and a firmware Product may
be depended on by any number of applications. The relationship is many-to-many and lives
in `product_dependencies`.

Components disappear. A firmware that was a Component becomes a Product.

## Access is derived, never held

A firmware Product has no Enrollments. Somebody entitled to an application is entitled to
every firmware that application carries, for exactly as long as they are entitled to the
application.

This is the whole reason the option ADR-0011 rejected now works. It was refused because
"a technician running one application would hold three Enrollments, three sets of
credentials and three manifests". That is true only if a firmware Product carries its own
access. Take the access away and the objection goes with it — and sharing, which
Components could never do, arrives for free.

## One request, and each part still proves who built it

`Manifest.releases` is already an array where every entry carries its own `descriptor`,
`signature` and `keyId`. A firmware entry differs only in that its `descriptor.productSlug`
names the firmware rather than the application.

So the application's manifest carries its own Release **and** the newest Release of every
firmware it depends on, verbatim, still signed by the key of the CI that built it. One
request, one server signature over the envelope, and per-entry proof underneath. The
two-layer model of [ADR-0002](0002-two-layer-release-signing.md) is unchanged; there are simply
more publishers under the second layer.

A client verifies a firmware entry against that firmware's public key, which it holds the
same way it holds the application's: pinned in the build. An application that flashes a
board it does not have the key for cannot verify that firmware, and must refuse it rather
than flash it.

Each firmware also keeps its own manifest URL, for a device or a build tool that fetches
it directly.

## One catalogue, two sections

Firmware does not get a page of its own. Administratively it is a Product and nothing
else: same slug, same signing keys, same CI publishers, same releases, same statistics. A
second page is a second copy of every screen, kept in step by hand.

It does get a **section**. The catalogue lists Applications and Firmware separately, and
where an Application shows how many Members it has, a Firmware shows which Applications
carry it -- that being how it reaches anybody at all.

Its Product page drops the two tabs that have nothing to show, Access and Installations,
and gains one: which Applications it is part of.

## Version schemes stay, per Product

ADR-0012 put the scheme on the Component. It moves to the Product, unchanged in every
other respect: `semver` or a build date, declared once, and a Release that does not fit
the declaration is refused. A firmware numbered by build date and an application numbered
by semver were never comparable, and now they are never in the same list.

## What this costs

`visnyk.release/2` → `/3` and `visnyk.manifest/2` → `/3`. The `component` field leaves the
descriptor. Three client implementations, the conformance vectors, and a migration that
turns every existing Component into either a Product or, for the `default` one, nothing at
all.

## Considered options

**Keeping Components and adding a link between Products** gives sharing without the
schema change, but leaves two mechanisms for one idea: a firmware would exist both as a
Component of the Product that owns it and as something other Products borrow. Two answers
to "where does this firmware live" is worse than one migration.

**A firmware Product with ordinary Enrollments** needs no derived access and no new
concept — it is what the model already supports. It also puts an approval queue in front
of a binary that no person ever asks for, and makes revoking somebody's application
access leave their firmware access behind.

**Letting the client fetch each firmware manifest itself** keeps the manifest document
untouched. It turns one request into N, and each one needs credentials the client would
have to be issued per firmware, which is the problem this ADR exists to remove.
