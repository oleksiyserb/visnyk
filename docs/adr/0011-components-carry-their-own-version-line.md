# A Product ships several Components, each with its own version line

> **Superseded by [ADR-0013](0013-firmware-is-a-product-without-members.md).** Components
> are gone: a Firmware is a Product without Members, and an Application carries it.

A Product was one version line. Its Release carried one artifact per Target, so a desktop
application and the ESP32 firmware it flashes travelled under the same version number and
shipped together. Fixing the firmware meant publishing a new version of the application
that had not changed.

A Product now contains **Components** — the desktop application, the ESP32 firmware, the
STM32 firmware — and a Release belongs to one Component. Each Component has its own
version line, its own Channels and its own Releases. A Product with one Component behaves
exactly as it did.

## Component and Target are different axes, and both stay

They look like the same idea and are not:

| | Component | Target |
| --- | --- | --- |
| Answers | *which* thing is being shipped | *which build* of that thing |
| Versioned | yes, independently | no |
| Example | `desktop`, `esp32` | `windows-x64`, `linux-x64`, `esp32-s3` |

For a single-target Component the two collapse into what looks like a duplicate —
component `esp32`, target `esp32`. That reads as redundancy right up until the day a
second board revision appears and needs its own binary at the same version.

## The manifest already had room

`Manifest.releases` was already an array carrying the newest Releases per entitled
Channel. Components need no new document: the array now carries the newest Release per
Component per Channel, and the client keeps the entries for the Components it manages. An
application that flashes two microcontrollers learns about all three of its parts in the
one request it already made.

## Both signed schemas bump

`visnyk.release/1` → `/2` and `visnyk.manifest/1` → `/2`.

Adding `component` as an optional field would have kept old documents valid, and that is
exactly the danger: a client built before Components would read a manifest containing
three of them, see three Releases it believes are alternatives, and offer ESP32 firmware
to a desktop installer. It cannot distinguish "artifact for another Target" from
"artifact for another Component" without the field it does not know about.

Bumping the schema makes an old client reject the document instead of misreading it.
Refusing to update is a bad afternoon; flashing the wrong binary is a dead board.

## Considered options

**A separate Product per firmware** works today with no code at all, and was offered.
Access is per-Product, so a technician running one application would hold three
Enrollments, three sets of credentials and three manifests, and an administrator would
approve every person three times. The relationship between the parts — that these three
things are one product — would exist only in the naming convention.

**Keeping one Release across all Targets and letting the client compare hashes** is
cheaper still, and nearly enough: the client already receives a `sha256` per Target and
can see that its own firmware changed. What it cannot do is receive a firmware fix without
the application's version number moving, which makes the changelog lie and forces a
desktop update through QA for a change that did not touch it.

**A version line per Target** collapses the two axes into one. It removes the redundancy
noted above, and with it the ability to ship one Release of the desktop application built
for three operating systems — which is the ordinary case.
