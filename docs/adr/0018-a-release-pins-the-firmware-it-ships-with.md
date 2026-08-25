# A release pins the firmware it ships with

An Application declares the Firmware it carries, and the manifest offered whatever was
published most recently. So a flasher released in March was handed firmware built in
September and told to write it to a board — firmware nobody had ever run that version of
the flasher against.

The declaration was at the wrong level. Which Firmware a Product carries is a fact about
the Product; **which version of it a build was made against is a fact about the build.**

A Release therefore names the Firmware versions it ships with, inside its own signature,
and publishing is refused without them.

## Inside the signature, or it is worth nothing

The pin sits in the Release Descriptor, which CI signs and the server only stores
(ADR-0002). A server cannot pair an application with firmware it was never built against,
because it cannot produce the signature that would say so.

Putting it in the database beside the release instead would have been simpler and would
have left exactly the hole this exists to close.

## Every carried Firmware, or none

A build that carries firmware names a version for **all** of it. Naming some would leave
the rest silently on "whatever is newest", which is the behaviour being removed, hiding
inside a feature that looks like it fixed it.

A Product that carries no Firmware names nothing and is asked for nothing.

Publishing checks three things, in the order they can fail: that every carried Firmware is
named, that nothing is named which the Product does not carry, and that each named version
exists and is published. A withdrawn version is not a version — the check is against
`published`, so yanking firmware stops it being pinned by anything new.

## What happens to releases that predate this

They carry no pins, and they keep the old answer exactly: the last few versions, with the
client choosing. Not the newest-only, which would be a third behaviour nobody asked for.

One behaviour per release, decided by what that release says about itself. There is no
migration and no flag day: the moment CI starts naming versions, that build is pinned and
the ones before it are not.

## What this does not do

The manifest still offers the newest Application release, and the firmware it names. A
client that stays on an older Application is not served that older build's firmware —
it is being offered the update, and the flasher updates itself before it writes anything.
Serving each client the firmware pinned by the exact version it reports is a larger change
and, until somebody is pinned to an old flasher on purpose, a hypothetical one.

## Considered options

**A version range rather than an exact version** — "anything from 2026.08" — reads as
flexibility and is really a promise about builds that do not exist yet. The point of a pin
is that the pair was tested together, and a range says the opposite.

**Letting the Product carry a version instead of a slug** puts the fact back on the
Product, where it cannot differ between two builds of the same application. That is the
bug.
