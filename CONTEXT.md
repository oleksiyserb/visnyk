# Visnyk

Visnyk ("Вісник" — herald) is a self-hosted distribution server for a single company's
software and firmware. It stores every build the company ships — desktop installers,
OTA packages, raw MCU binaries — and serves each requester a signed manifest describing
only what that requester is allowed to install.

## Language

### Distribution

**Product**:
A distributable thing the company ships, with its own versions, access rules and audience.
_Avoid_: Project, App, Application

**Audience**:
Whether a Product is distributed to company staff (`internal`) or to outside customers
(`external`). A property of the Product, not of the server.
_Avoid_: Visibility, Scope

**Component**:
A separately versioned thing inside a Product — the desktop application, the ESP32
firmware, the STM32 firmware. Each Component has its own version line and its own
Releases, so one can be fixed without moving the others. A Product with a single
Component behaves as if Components did not exist.
_Avoid_: Module, Package, Sub-product, Part

**Version Scheme**:
How one Component's versions are written and ordered — `semver` for
`1.4.2`, or `date` for a build date such as `2026.08.23`, counted within the day as
`2026.08.23.2`. Declared on the Component; Releases of different Components are never
compared, so the schemes never meet.
_Avoid_: Versioning strategy, Format

**Target**:
A platform, architecture or part number one Component is built for, such as `windows-x64`,
`macos-arm64`, `linux-x64`, `esp32-s3`. Which *build* of a Component, never which
Component — those are separate axes.
_Avoid_: Platform, Arch, OS

**Channel**:
A named stream of Releases within a Component, such as `stable` or `beta`. A Release
belongs to exactly one Channel.
_Avoid_: Track, Ring, Branch, Stage

**Release**:
One version of one Component on one Channel, identified by a version written in that
Component's Version Scheme.
_Avoid_: Version, Build, Update

**Artifact**:
One downloadable file belonging to one Release and one Target, together with its size
and content hash.
_Avoid_: Binary, File, Asset, Build

**Release Descriptor**:
The canonical document listing a Release's Component, version, channel and Artifact
hashes. It is
signed at build time and is the root of trust — Visnyk stores it but cannot author it.
_Avoid_: Metadata, Release JSON

**Manifest**:
The signed document Visnyk serves to one requester, describing the newest Release of
every Component available to that requester right now. Derived per request; never
stored.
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
One running copy of a Product — a desktop install, a gateway, or a microcontroller —
reporting the version it currently runs of each Component it manages. A Member may have
several.
_Avoid_: Device, Machine, Client, Node, Seat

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
