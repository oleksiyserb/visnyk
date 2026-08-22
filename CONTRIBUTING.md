# Working on Visnyk

## Branches

Two branches are permanent:

| Branch | Holds |
|---|---|
| `master` | Released code. What runs in production. |
| `develop` | Integration and testing. Everything lands here first. |

Everything else is short-lived and named after the issue it closes:

```
feature/#12-signed-download-urls
hotfix/#31-manifest-expiry-off-by-one
epic/oauth
```

`#12` is the GitHub issue number. If there is no issue, open one first — the number
is how a commit six months from now still explains itself.

## The loop

1. Branch from `master`.
2. Push and open a PR against `develop`. Test there.
3. When it holds up, merge to `master` with `--no-ff` and tag if it is a release.

Merges use `--no-ff` so a feature stays visible as a unit in the history rather than
dissolving into a line of unrelated commits.

**Hotfixes** branch from `master`, are verified in `develop`, and go back to `master`
directly. Rebase `develop` on `master` afterwards so the fix is not reintroduced later.

**Epics** get an `epic/Name` branch; the features that make them up branch from the epic,
not from `master`. The epic merges to `master` once, when the whole thing is ready.

## Before opening a PR

```bash
pnpm -r typecheck
pnpm -r test
python docs/conformance/run.py
```

All three must pass. The conformance run matters even for changes that look unrelated to
the protocol: it is what catches the server quietly signing something different from what
[docs/protocol.md](./docs/protocol.md) promises.

If you changed what gets signed, regenerate the vectors and commit the diff:

```bash
pnpm conformance:generate
```

A non-empty diff there is not noise. It means every client implementation needs to hear
about the change, so say so in the PR.

## Decisions

Anything expensive to reverse gets an ADR in [docs/adr/](./docs/adr/) — one page, why the
alternative was rejected, what it costs. Add one when the answer to "why on earth is it
like this?" would otherwise be lost.

Domain terms live in [CONTEXT.md](./CONTEXT.md). If a PR introduces a new concept, name it
there first. Two words for one thing is how a codebase starts to rot.

## Comments

Comment the *why*, never the *what*. Two lines is the ceiling. Most code needs none; the
places that do are the ones where an obvious-looking change would break something
non-obvious — canonical JSON, the verification order, the correlated-subquery quoting in
`users.service.ts`.
