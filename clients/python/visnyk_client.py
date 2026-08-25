"""
Reference Visnyk client in Python — the protocol in about 200 readable lines.

Use it as-is from a Qt/Python application, or read it as executable documentation when
porting to C++, C#, Delphi or anything else. Everything it does is described in
docs/protocol.md.

Requires: cryptography (for Ed25519). Everything else is the standard library.
"""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

CLOCK_SKEW_SECONDS = 300

# The schema versions this build implements. A document naming anything else is refused
# rather than read with these rules -- see ADR-0011. Without this check a client built
# before Firmware became a Product reads a manifest holding several, takes them for
# of one thing, and offers ESP32 firmware to a desktop installer.
MANIFEST_SCHEMA = "visnyk.manifest/3"
RELEASE_DESCRIPTOR_SCHEMA = "visnyk.release/3"


def require_schema(document: dict[str, Any], expected: str) -> None:
    found = document.get("schema")
    if found != expected:
        raise VisnykError("schema.unsupported", {"expected": expected, "found": found})


class VisnykError(Exception):
    def __init__(self, code: str, details: Any = None) -> None:
        super().__init__(code)
        self.code = code
        self.details = details


# --- encoding helpers ------------------------------------------------------


def b64url_decode(value: str) -> bytes:
    """Visnyk uses unpadded base64url everywhere; Python needs the padding back."""
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def canonical(value: Any) -> bytes:
    """
    RFC 8785 canonical JSON, restricted to what Visnyk actually signs: objects, arrays,
    strings and integers. Keys sorted, no whitespace, non-ASCII left as literal UTF-8.
    An absent field is absent; an explicit null is serialised as null. Signer and verifier
    must derive identical bytes, so this function is the one place where formatting is
    load-bearing.
    """
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")


def verify_signature(payload: Any, signature_b64: str, public_key_b64: str) -> bool:
    try:
        key = Ed25519PublicKey.from_public_bytes(b64url_decode(public_key_b64))
        key.verify(b64url_decode(signature_b64), canonical(payload))
        return True
    except (InvalidSignature, ValueError):
        return False


def key_id_of(public_key_b64: str) -> str:
    digest = hashlib.sha256(b64url_decode(public_key_b64)).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")[:16]


def parse_version(version: str) -> tuple[tuple[int, int, int], list[str]]:
    """Splits a semantic version. Build metadata is ignored, per the spec."""
    core, _, rest = version.partition("-")
    prerelease = rest.partition("+")[0]
    major, minor, patch = (int(part) for part in core.partition("+")[0].split("."))
    parts = prerelease.split(".") if prerelease else []
    return (major, minor, patch), parts


def _prerelease_key(part: str) -> tuple[int, int, str]:
    """Numeric identifiers rank below alphanumeric ones, and never compare as strings."""
    return (0, int(part), "") if part.isdigit() else (1, 0, part)


def is_newer(candidate: str, current: str) -> bool:
    cand_core, cand_pre = parse_version(candidate)
    curr_core, curr_pre = parse_version(current)
    if cand_core != curr_core:
        return cand_core > curr_core

    # An absent prerelease outranks any prerelease of the same core version.
    if not cand_pre or not curr_pre:
        return bool(curr_pre) and not cand_pre
    return [_prerelease_key(p) for p in cand_pre] > [_prerelease_key(p) for p in curr_pre]



def verify_manifest(
    signed: dict[str, Any],
    release_keys: dict[str, str],
    server_keys: dict[str, str] | None = None,
    last_serial: int = -1,
    now: float | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """
    The whole trust chain, in order. Returns (manifest, skipped_versions) or raises.
    Kept free of client state so a conformance runner can call it directly.
    """
    manifest = signed["manifest"]

    # 0. the schema, before anything else. Reading a document with the wrong rules is
    #    worse than refusing it, and the signature says nothing about which rules apply.
    require_schema(manifest, MANIFEST_SCHEMA)

    # 1. the server's own signature over the envelope. A set, not one key, so the
    #    server's key can rotate through an overlap — see ADR-0009.
    if server_keys:
        public_key = server_keys.get(signed["keyId"])
        if public_key is None:
            raise VisnykError("release.unknown_signing_key")
        if not verify_signature(manifest, signed["signature"], public_key):
            raise VisnykError("release.signature_invalid")

    # 2. freshness
    moment = now if now is not None else datetime.now(timezone.utc).timestamp()
    expires = datetime.fromisoformat(manifest["expiresAt"]).timestamp()
    if expires + CLOCK_SKEW_SECONDS < moment:
        raise VisnykError("auth.token_expired")

    # 3. rollback: a serial below one already accepted means a replayed manifest
    if manifest["serial"] < last_serial:
        raise VisnykError("release.descriptor_mismatch")

    # 4. each release, against the keys pinned in this binary
    kept, skipped = [], []
    for item in manifest["releases"]:
        public_key = release_keys.get(item["keyId"])
        if public_key is None:
            skipped.append(item["descriptor"]["version"])
            continue  # a rotation this build has not seen yet
        require_schema(item["descriptor"], RELEASE_DESCRIPTOR_SCHEMA)
        if not verify_signature(item["descriptor"], item["signature"], public_key):
            raise VisnykError("release.signature_invalid")
        # This Product, or Firmware it declares it carries. A valid signature is not
        # enough on its own: an undeclared release does not belong here. See ADR-0013.
        carried = {manifest["productSlug"], *manifest.get("carries", [])}
        if item["descriptor"]["productSlug"] not in carried:
            raise VisnykError("release.descriptor_mismatch")
        kept.append(item)

    manifest["releases"] = kept
    return manifest, skipped


# --- state -----------------------------------------------------------------


@dataclass
class State:
    identifier: str = ""
    claim_secret: str = ""
    installation_token: str = ""
    channel: str = "stable"
    last_serial: int = -1

    @classmethod
    def load(cls, path: Path) -> "State":
        try:
            return cls(**json.loads(path.read_text("utf-8")))
        except (OSError, ValueError, TypeError):
            return cls()

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.__dict__, indent=2), "utf-8")


# --- client ----------------------------------------------------------------


@dataclass
class Update:
    version: str
    channel: str
    notes: str
    size_bytes: int
    sha256: str
    url: str


class VisnykClient:
    def __init__(
        self,
        server: str,
        product_slug: str,
        release_keys: dict[str, str],
        target: str,
        current_version: str,
        state_path: Path,
        server_keys: dict[str, str] | None = None,
    ) -> None:
        self.server = server.rstrip("/")
        self.product_slug = product_slug
        self.release_keys = release_keys
        self.server_keys = server_keys
        self.target = target
        self.current_version = current_version
        self.state_path = state_path
        self.state = State.load(state_path)

    # -- transport --

    def _call(self, method: str, path: str, body: Any = None, token: str = "") -> Any:
        request = urllib.request.Request(f"{self.server}{path}", method=method)
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        data = None
        if body is not None:
            request.add_header("Content-Type", "application/json")
            data = json.dumps(body).encode("utf-8")
        try:
            with urllib.request.urlopen(request, data) as response:
                raw = response.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as error:
            payload = {}
            try:
                payload = json.loads(error.read())
            except ValueError:
                pass
            raise VisnykError(
                payload.get("code", "internal.error"), payload.get("details")
            ) from error
        except urllib.error.URLError as error:
            raise VisnykError("network.unreachable") from error

    # -- enrolment --

    def policy(self) -> dict[str, Any]:
        return self._call("GET", f"/enroll/{self.product_slug}/policy")

    def register(self, identifier: str, fields: dict[str, str] | None = None,
                 password: str = "") -> str:
        """Generates the claim secret locally; only its hash reaches the server."""
        claim = secrets.token_urlsafe(32)
        body: dict[str, Any] = {
            "identifier": identifier,
            "claimSecret": claim,
            "fields": fields or {},
        }
        if password:
            body["password"] = password

        result = self._call("POST", f"/enroll/{self.product_slug}/register", body)
        self.state.identifier = identifier
        self.state.claim_secret = claim
        self.state.save(self.state_path)
        return result["status"]

    def activate(self, label: str = "", password: str = "") -> str:
        """Idempotent: call it on every start until it returns "active"."""
        if self.state.installation_token:
            return "active"
        if not self.state.identifier:
            return "not_registered"

        body: dict[str, Any] = {"identifier": self.state.identifier, "target": self.target}
        if self.state.claim_secret:
            body["claimSecret"] = self.state.claim_secret
        if password:
            body["password"] = password
        if label:
            body["label"] = label

        try:
            result = self._call("POST", f"/enroll/{self.product_slug}/activate", body)
        except VisnykError as error:
            if error.code == "enrollment.pending_approval":
                return "awaiting_approval"
            raise

        self.state.installation_token = result["token"]
        self.state.channel = result["channel"]
        self.state.save(self.state_path)
        return "active"

    # -- updates --

    def check_for_update(
        self,
        product_slug: str | None = None,
        current_version: str | None = None,
        target: str | None = None,
    ) -> Update | None:
        """
        Defaults to this Product; name a Firmware the manifest carries to ask about it.

        `target` defaults to this build's own, and has to be given for carried Firmware:
        a flashing tool runs on windows-x64 and the board it writes does not. One manifest
        carries firmware for several kinds of hardware and they are told apart by it.
        """
        if not self.state.installation_token:
            raise VisnykError("auth.invalid_credentials")

        wanted = product_slug or self.product_slug
        installed = current_version or self.current_version
        for_target = target or self.target

        params = {"target": self.target, "version": self.current_version}
        if self.server_keys:
            # Lets an admin see which builds already trust a new key.
            params["serverKeys"] = ",".join(self.server_keys)
        query = urllib.parse.urlencode(params)
        signed = self._call(
            "GET",
            f"/d/{self.product_slug}/manifest.json?{query}",
            token=self.state.installation_token,
        )
        manifest = self._verify_manifest(signed)

        allowed = {"stable", "beta"} if self.state.channel == "beta" else {"stable"}
        best: Update | None = None

        for entry in manifest["releases"]:
            descriptor = entry["descriptor"]
            # Carried Firmware is another thing, not an older version of this one.
            if descriptor["productSlug"] != wanted:
                continue
            if descriptor["channel"] not in allowed:
                continue
            if not is_newer(descriptor["version"], installed):
                continue
            download = entry.get("downloads", {}).get(for_target)
            artifact = next(
                (a for a in descriptor["artifacts"] if a["target"] == for_target), None
            )
            if not download or not artifact:
                continue
            if best and not is_newer(descriptor["version"], best.version):
                continue
            best = Update(
                version=descriptor["version"],
                channel=descriptor["channel"],
                notes=descriptor.get("notes", ""),
                size_bytes=artifact["sizeBytes"],
                sha256=artifact["sha256"],
                url=download["url"],
            )

        return best

    def _verify_manifest(self, signed: dict[str, Any]) -> dict[str, Any]:
        manifest, _skipped = verify_manifest(
            signed,
            self.release_keys,
            self.server_keys,
            self.state.last_serial,
        )
        self.state.last_serial = manifest["serial"]
        self.state.save(self.state_path)
        return manifest

    def download(self, update: Update) -> bytes:
        """Verifies the bytes against the hash inside the signed descriptor."""
        with urllib.request.urlopen(update.url) as response:
            data = response.read()

        if len(data) != update.size_bytes:
            raise VisnykError("artifact.size_mismatch")
        if hashlib.sha256(data).hexdigest() != update.sha256:
            raise VisnykError("artifact.hash_mismatch")
        return data
