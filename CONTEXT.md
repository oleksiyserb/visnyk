# Visnyk

Visnyk ("Вісник" — herald) is a self-hosted distribution server for a single company's
software and firmware. It stores every build the company ships — desktop installers,
OTA packages, raw MCU binaries — and serves each requester a signed manifest describing
only what that requester is allowed to install.

## Language

### Distribution

**Product**:
A distributable thing the company ships, with its own version line, signing keys, CI
credentials and manifest. Every Product is either an Application or a Firmware.
_Avoid_: Project, App

**Audience**:
Whether a Product is distributed to company staff (`internal`) or to outside customers
(`external`). A property of the Product, not of the server.
_Avoid_: Visibility, Scope

**Application**:
A Product a person installs. It has Members, Enrollments and per-person Channels, and it
may carry Firmware.
_Avoid_: App, Desktop app, Client

**Firmware**:
A Product a device is flashed with. It has its own repository, CI and signing keys like
any Product, and **no Members** — it reaches people only through the Applications that
carry it. One Firmware may be carried by several Applications.
_Avoid_: Component, Module, Sub-product, Blob

**Carries**:
The relationship between an Application and a Firmware it ships. Entitlement to the
Application is entitlement to everything it carries, for exactly as long.
_Avoid_: Depends on, Includes, Bundle

**Version Scheme**:
How one Product's versions are written and ordered — `semver` for `1.4.2`, or `date` for a
build date such as `2026.08.23`, with prereleases written as semver writes them
(`2026.08.23-beta.1`). Declared on the Product; Releases of different Products are never
compared, so the two schemes never meet.
_Avoid_: Versioning strategy, Format

**Target**:
A platform, architecture or part number one Product is built for, such as `windows-x64`,
`macos-arm64`, `linux-x64`, `esp32-s3`. Which *build* of a Product, never which Product —
those are separate axes.
_Avoid_: Platform, Arch, OS

**Channel**:
A named stream of Releases within a Product, such as `stable` or `beta`. A Release belongs
to exactly one Channel.
_Avoid_: Track, Ring, Branch, Stage

**Release**:
One version of one Product on one Channel, identified by a version written in that
Product's Version Scheme.
_Avoid_: Version, Build, Update

**Artifact**:
One downloadable file belonging to one Release and one Target, together with its size
and content hash.
_Avoid_: Binary, File, Asset, Build

**Release Descriptor**:
The canonical document listing a Release's Product, version, channel and Artifact
hashes. It is
signed at build time and is the root of trust — Visnyk stores it but cannot author it.
_Avoid_: Metadata, Release JSON

**Manifest**:
The signed document Visnyk serves to one requester: the newest Release of the Product
asked for, plus the newest Release of every Firmware it carries, each still signed by the
CI that built it. Derived per request; never stored.
_Avoid_: Appcast, Feed, Update JSON, Index

### Access

**Server Admin**:
A person who administers the Visnyk instance itself — creates Products, appoints Product
Admins, and can act on every Product.
_Avoid_: Superuser, Root, Owner

**Product Admin**:
A person who administers one Product — publishes Releases, approves Enrollments, and
manages that Product's access rules. Holds no authority outside it.
_Avoid_: Maintainer, Manager, Project Admin

**Member**:
A person insofar as they receive a Product through an Enrollment. The same person may
administer a different Product; the roles are per-Product, not per-account.
_Avoid_: User, Customer, Client, Account

**Enrollment**:
The relationship between one Member and one Product: its approval state, the Channel
that Member may receive, and the details collected from them. Access is granted,
suspended and revoked here, never on the Member.
_Avoid_: Membership, Subscription, Access, Grant, Seat

**Installation**:
One running copy of an Application — a desktop install, a gateway, or a flashing tool —
reporting the version it currently runs. A Member may have several. Always belongs to a
Member; hardware that answers to nobody is a Device.
_Avoid_: Machine, Client, Node, Seat

**Device**:
One board that reaches Visnyk over the network by itself, with no Application in the
middle and no Member behind it — a camera that updates itself. Identified by what its
part was born with, and holding a credential of its own, so one unit can be cut off
without touching the fleet. Firmware pulled by a flashing tool is *not* this: that tool
is an Installation.
_Avoid_: Node, Thing, Endpoint, Unit, Sensor

**Provisioning Key**:
The credential shared by every unit of one Product's firmware image, which a Device
exchanges once for a credential of its own. Not a credential itself: it cannot fetch a
Manifest and cannot stand in for a Device.
_Avoid_: Device token, Factory key, Bootstrap token, API key

**Publisher**:
A non-human identity permitted to publish Releases to exactly one Product. Used by CI.
_Avoid_: CI token, Bot, Service account, API key

**Enrollment Policy**:
A Product's rules for admitting Members: which details to collect, whether a password is
set, whether a human must approve, and which email domains self-approve.
_Avoid_: Settings, Config, Registration rules

**Offline Grace**:
How long an Installation may keep running on a cached Manifest before it must reach
Visnyk again to stay entitled.
_Avoid_: TTL, Expiry, Timeout
