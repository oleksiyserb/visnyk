"""
A flashing tool runs on one kind of hardware and writes another. It asks for the boards'
firmware by naming the Product *and the board's target*, which is the case ADR-0013 exists
for -- and which this client could not do: the target was fixed to the tool's own, so a
flasher asking about an esp32 build found nothing at all.

    python clients/python/test_carried_firmware.py
"""

from __future__ import annotations

import base64
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from visnyk_client import VisnykClient, canonical

FLASHER = "atlas-flasher-01c2e3e3f5"
SENSOR = "sensor-firmware-91b2c4"


def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def key_pair() -> tuple[Ed25519PrivateKey, str]:
    private = Ed25519PrivateKey.generate()
    return private, b64url(private.public_key().public_bytes_raw())


def sign(private: Ed25519PrivateKey, payload: Any) -> str:
    return b64url(private.sign(canonical(payload)))


def descriptor(slug: str, version: str, target: str, versioning: str) -> dict[str, Any]:
    return {
        "schema": "visnyk.release/3",
        "productSlug": slug,
        "versioning": versioning,
        "channel": "stable",
        "version": version,
        "releasedAt": "2026-08-01T00:00:00.000Z",
        "artifacts": [
            {"target": target, "filename": f"{target}.bin", "sizeBytes": 2048, "sha256": "a" * 64}
        ],
    }


def build_manifest(release_key: Ed25519PrivateKey, server_key: Ed25519PrivateKey) -> dict[str, Any]:
    """One manifest carrying the flasher's own build and a firmware for another board."""
    entries = []
    for slug, version, target, versioning in (
        (FLASHER, "1.4.2", "windows-x64", "semver"),
        (SENSOR, "2026.08.20", "esp32", "date"),
    ):
        document = descriptor(slug, version, target, versioning)
        entries.append(
            {
                "descriptor": document,
                "signature": sign(release_key, document),
                "keyId": key_id(release_key),
                "downloads": {target: {"url": f"https://example/{target}", "expiresAt": "z"}},
            }
        )

    manifest = {
        "schema": "visnyk.manifest/3",
        "productSlug": FLASHER,
        "productName": "Atlas Flasher",
        "serial": 7,
        "issuedAt": "2026-08-25T00:00:00.000Z",
        "expiresAt": "2099-01-01T00:00:00.000Z",
        "entitledChannels": ["stable"],
        "carries": [SENSOR],
        "releases": entries,
    }
    return {"manifest": manifest, "signature": sign(server_key, manifest), "keyId": key_id(server_key)}


def key_id(private: Ed25519PrivateKey) -> str:
    import hashlib

    return b64url(hashlib.sha256(private.public_key().public_bytes_raw()).digest())[:16]


class Offline(VisnykClient):
    """The protocol without a server: the manifest is handed straight to the verifier."""

    signed: dict[str, Any] = {}

    def _call(self, method: str, path: str, body: Any = None, token: str = "") -> Any:
        return self.signed


def main() -> int:
    release, release_public = key_pair()
    server, server_public = key_pair()

    with TemporaryDirectory() as directory:
        client = Offline(
            server="http://unused",
            product_slug=FLASHER,
            release_keys={key_id(release): release_public},
            server_keys={key_id(server): server_public},
            target="windows-x64",
            current_version="1.0.0",
            state_path=Path(directory) / "state.json",
        )
        client.signed = build_manifest(release, server)
        client.state.installation_token = "vsnk_i_pretend"

        failures = []

        # The tool's own update: the target it defaults to is the right one.
        own = client.check_for_update()
        if own is None or own.version != "1.4.2":
            failures.append(f"own update: {own}")

        # The board's firmware, which is the whole point.
        firmware = client.check_for_update(
            product_slug=SENSOR, current_version="2026.07.01", target="esp32"
        )
        if firmware is None or firmware.version != "2026.08.20":
            failures.append(f"carried firmware: {firmware}")

        # Without the target it falls back to the tool's own and finds nothing, which is
        # exactly what a flasher used to get.
        blind = client.check_for_update(product_slug=SENSOR, current_version="2026.07.01")
        if blind is not None:
            failures.append(f"windows-x64 should not match an esp32 build: {blind}")

        # A firmware is not an older version of the application.
        confused = client.check_for_update(current_version="0.0.1", target="esp32")
        if confused is not None:
            failures.append(f"the flasher was offered a firmware: {confused}")

        for line in failures:
            print(f"FAIL {line}")
        print("ok" if not failures else f"{len(failures)} failed")
        return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
