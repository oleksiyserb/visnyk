# Release Descriptors are signed in CI, Manifests are signed by the server

A client must be able to detect a compromised Visnyk instance. So the Ed25519 key that
signs a Release Descriptor lives only in the build pipeline's secret store and never
touches the server; Visnyk stores the signature and serves it, but cannot author or alter
a Release. The client verifies it against a public key compiled into the application.

Signatures alone do not stop a rollback attack, where a compromised server replays an old
but genuinely signed Release to steer a client onto a vulnerable version. So Visnyk
additionally signs each Manifest with its own key, embedding `issued_at`, `expires_at`
and a per-Product monotonic serial. A client that sees a serial lower than one it has
already accepted, or a Manifest past its expiry, refuses the update.

## Considered options

Full TUF was rejected: its guarantees are stronger, but it requires five key roles and
periodic signing ceremonies, which a single maintainer will not sustain. Server-side-only
signing was rejected because it protects the transport and not the thing the brief
actually asked to protect against.

## Consequences

Publishing requires the pipeline to hold a signing key, so a Release cannot be created
by hand in the admin UI without one. Losing the signing key means shipping a client
update before any further Releases can be installed — key rotation must therefore be
designed before the first Product goes live.
