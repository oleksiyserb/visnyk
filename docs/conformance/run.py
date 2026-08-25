"""
Runs the conformance vectors against the Python reference client.

    python docs/conformance/run.py

Port this loop to your own language: read each vector, feed `input` to your
implementation, compare against `expect`. A failure prints the vector's `why`, which says
what the case is guarding against.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / "clients" / "python"))

from visnyk_client import (  # noqa: E402
    VisnykError,
    canonical,
    is_newer,
    verify_manifest,
    verify_signature,
)

# ASCII markers on purpose: a Windows console in a legacy code page cannot print check marks.
PASS, FAIL = "  ok  ", " FAIL "


class Failure(Exception):
    pass


def expect(condition: bool, message: str) -> None:
    if not condition:
        raise Failure(message)


def run_canonical(vector: dict) -> None:
    produced = canonical(vector["input"]).decode("utf-8")
    expected = vector["expect"]["bytes"]
    expect(
        produced == expected,
        f"canonical bytes differ\n      expected: {expected}\n      produced: {produced}",
    )


def run_descriptor(vector: dict) -> None:
    signed = vector["input"]
    public_key = vector["publicKey"]
    wanted = vector["expect"]

    from visnyk_client import RELEASE_DESCRIPTOR_SCHEMA, key_id_of

    if signed["descriptor"].get("schema") != RELEASE_DESCRIPTOR_SCHEMA:
        outcome, code = "reject", "schema.unsupported"
    elif key_id_of(public_key) != signed["keyId"]:
        outcome, code = "reject", "release.unknown_signing_key"
    elif not verify_signature(signed["descriptor"], signed["signature"], public_key):
        outcome, code = "reject", "release.signature_invalid"
    else:
        outcome, code = "accept", None

    expect(outcome == wanted["result"], f"expected {wanted['result']}, got {outcome}")
    if wanted["result"] == "reject":
        expect(code == wanted["code"], f"expected {wanted['code']}, got {code}")


def run_manifest(vector: dict) -> None:
    wanted = vector["expect"]
    now = datetime.fromisoformat(vector["now"]).timestamp()
    last_serial = vector["lastAcceptedSerial"]

    try:
        manifest, skipped = verify_manifest(
            vector["input"],
            vector["releaseKeys"],
            vector["serverKeys"],
            -1 if last_serial is None else last_serial,
            now,
        )
    except VisnykError as error:
        expect(wanted["result"] == "reject", f"expected accept, got reject: {error.code}")
        expect(error.code == wanted["code"], f"expected {wanted['code']}, got {error.code}")
        return

    expect(wanted["result"] == "accept", f"expected reject {wanted.get('code')}, got accept")
    versions = [item["descriptor"]["version"] for item in manifest["releases"]]
    expect(versions == wanted["releases"], f"releases {versions} != {wanted['releases']}")
    expect(skipped == wanted["skipped"], f"skipped {skipped} != {wanted['skipped']}")


def run_semver(vector: dict) -> None:
    for case in vector["cases"]:
        produced = is_newer(case["candidate"], case["current"])
        expect(
            produced == case["newer"],
            f"is_newer({case['candidate']!r}, {case['current']!r}) "
            f"expected {case['newer']}, got {produced}",
        )


RUNNERS = {
    "canonical": run_canonical,
    "descriptor": run_descriptor,
    "manifest": run_manifest,
    "semver": run_semver,
}


def main() -> int:
    index = json.loads((HERE / "index.json").read_text("utf-8"))
    passed = failed = 0

    for item in index["vectors"]:
        vector = json.loads((HERE / "vectors" / item["file"]).read_text("utf-8"))
        try:
            RUNNERS[vector["kind"]](vector)
        except Failure as failure:
            failed += 1
            print(f"{FAIL} {vector['name']}")
            print(f"         {failure}")
            print(f"         why: {vector['why']}")
        else:
            passed += 1
            print(f"{PASS} {vector['name']}")

    print(f"\n{passed} passed, {failed} failed, {passed + failed} total")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
