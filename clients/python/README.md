# The Python client

The reference implementation of [the protocol](../../docs/protocol.md): enrolment, manifest
verification, choosing an update, downloading and checking it. Stdlib plus `cryptography`,
in one readable file.

## Installing it into another project

Straight from this repository, no registry involved:

```bash
pip install "visnyk-client @ git+ssh://git@github.com/oleksiyserb/visnyk.git#subdirectory=clients/python"
```

Pin a tag rather than a branch, so an update to the protocol is something you take
deliberately:

```bash
pip install "visnyk-client @ git+ssh://git@github.com/oleksiyserb/visnyk.git@v1#subdirectory=clients/python"
```

## Using it

```python
from visnyk_client import VisnykClient, VisnykError

client = VisnykClient(
    server="https://updates.company.example",
    product_slug="atlas-desktop-01c2e3e3f5",
    release_keys={"JzZlra4fh2d9Z4Rq": "Tgk3Le5kxgya7gW-pjRqYxxjmdDN1ReyjoUmNZeSBXM"},
    server_keys={"ad6PqB9l6chHDPwq": "8brdfaFJOrfF7Cno0pM6ExYHmtqAIWeHAVQXM_ZuAr4"},
    state_path=Path.home() / ".atlas" / "visnyk.json",
)
```

Both key sets are **public halves**, compiled into your application. Nothing secret goes
into a client.

## Before you trust a port of it

```bash
python docs/conformance/run.py
```

29 prepared cases with known-correct answers, run from a checkout of this repository. This
implementation and the C++ and TypeScript ones all pass every one of them, which is what
keeps three implementations agreeing about the same bytes.
