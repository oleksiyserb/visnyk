# A device is provisioned, not enrolled

Firmware for STM32 and ESP32 is pulled by a desktop flashing tool and written to the board
locally, which is why v1 has no device identity (docs/scope-v1.md). A camera is different:
it is on the network, it updates itself, and there is no application in the middle to
authenticate on its behalf.

Enrolment does not fit it. A person types a login, an admin approves, and a claim secret
proves which machine applied (ADR-0007). A camera has nobody to type and nobody to
approve, and the whole flow is interactive by design.

**A Device is a principal of its own, provisioned rather than enrolled.** Once it holds a
credential it behaves exactly like an Installation: it fetches a manifest, reports its
version and target, and can be cut off one unit at a time.

## The identity is already burned at manufacture — by the chip vendor

The obvious design is a unique secret written into each unit on the production line. It is
the strongest option and it demands a production line that can write per-unit data, keep
the list, and never lose it.

Every part this runs on already ships with a unique identifier: an ESP32 has its eFuse
MAC, an STM32 a 96-bit UID. So a board identifies itself with something it already has,
and authenticates on first contact with a **provisioning key** shared by the firmware
image — one key per Product, rotatable, revocable, and never the credential it goes on
using.

First contact exchanges the shared key for a credential belonging to that board alone.
From then on the board is one row: revocable, visible in the fleet, individually
entitled to a channel.

**A hardware id identifies; it does not authenticate.** A MAC address is broadcast. What
authenticates the first contact is the provisioning key, and what authenticates everything
after it is the per-device credential.

### What a leaked provisioning key costs

It is in every image, so it is extractable from any board an attacker holds. It buys the
firmware for that Product — which is the firmware already on the board they took apart.
Visnyk sends no commands to devices and holds no data of theirs, so that is the whole
blast radius. It is rotatable for when it is not acceptable anyway.

The one thing it must not buy is the ability to disturb boards that are working, which is
why the second rule exists.

## First contact wins

Someone holding the key can claim any hardware id, including one already in service. If
that rotated the credential, a working camera would be knocked offline by the board it
sits next to.

So a hardware id provisions **once**. A second attempt on a claimed id is refused and
recorded, and an administrator can unlock that one device when a board is genuinely
reflashed or its storage is wiped.

The cost is real: a board whose credential is lost stays dark until somebody clicks. It
stays dark _visibly_, in a list, which is the trade — a silent rotation is how the DoS
would have worked.

## Firmware can now be reached without a carrier

ADR-0013 gave Firmware no members: it is reached through the applications that carry it,
and access is derived from theirs. A camera carries itself, and Devices are the second way
in — subjects of a Firmware Product directly, with no application anywhere.

Nothing about carrying changes. A Firmware Product may be carried, have Devices, or both,
and the two paths never see each other.

## Considered options

**A Device as a kind of Installation** is what this issue proposed as the cheaper answer.
An Installation hangs off an Enrollment, which hangs off a User, so every fleet would need
a fictional person to own it, and every query that means "who has this installed" would
have to learn to skip them. The credential lifecycle is also genuinely different: an
Installation's token is issued _after_ a human decision, a Device's is issued _instead_ of
one.

**One shared credential for the whole fleet**, with no per-device row, needs no
provisioning step at all. It also cannot revoke one board, cannot show a fleet, and cannot
give a single unit the beta channel — which is most of what an operator wants this for.

**Certificates, and a device that proves possession of a private key** are the right
answer for a fleet large enough to run a CA. That is a CA, a revocation list and an
expiry story on parts that may have no clock, in exchange for a threat this deployment
does not have.
