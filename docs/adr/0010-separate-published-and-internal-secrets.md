# The manifest key and the server's internal secret are separate

Visnyk holds two kinds of secret, and they were the same value.

`VISNYK_MANIFEST_KEY` is a **published identity**: clients pin its public half, so
replacing it needs a staged rollout across the fleet ([ADR-0009](./0009-server-key-rotation-by-client-key-set.md)).

Download URLs and login challenges are signed for **nobody but this server**. Nothing
pins them, they live about five minutes, and replacing their key is a non-event.

Sharing one root meant the second inherited the first's lifecycle: every manifest key
rotation also broke every live download link and every half-finished login, for no reason
anyone could name from the call site. `VISNYK_SECRET_KEY` now covers the internal uses.

## What this is not

It is not a fix for a vulnerability. The derived keys were already domain-separated —
`HMAC(root, "visnyk/download-url")` and `HMAC(root, "visnyk/auth-challenge")` — so a
download signature could never have been replayed as a challenge. The problem was
coupling, not confusion.

## Considered options

Keeping one root and letting the HMAC users accept the previous secret during a window
was rejected: it puts rotation logic into three unrelated places to avoid adding one
environment variable.

## Consequences

Deployments carry two secrets instead of one, and both must be backed up — the manifest
key especially, because restoring onto an instance with a different one makes every client
reject every manifest, correctly.

The two now rotate on their own terms. Replacing `VISNYK_SECRET_KEY` costs a few minutes
of stale download links and is otherwise unremarkable; replacing `VISNYK_MANIFEST_KEY`
still needs the staged procedure, and now disturbs nothing else while it happens.
