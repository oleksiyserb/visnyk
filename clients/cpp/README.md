# Visnyk client for C++

The verification core of [the protocol](../../docs/protocol.md), for applications the
TypeScript SDK cannot reach — Qt/C++ being the one this was written for.

It passes the same [24 conformance vectors](../../docs/conformance/) as the TypeScript and
Python clients.

## What it does and does not do

**Does:** canonical JSON, base64url, semver precedence, and the verification chain — server
signature, expiry, rollback, per-release signatures, update selection.

**Does not:** HTTP, and it does not pick a crypto library for you.

Both omissions are deliberate.

Your Qt application already has a network stack; a library that dragged in a second one
would be a nuisance rather than a service. So this takes bytes you fetched and tells you
whether to believe them.

Likewise, you already link *something* that does Ed25519 — OpenSSL through Qt, libsodium,
mbedTLS on an embedded target. `visnyk::Crypto` is two virtual methods; wire it to what you
have. `src/openssl_crypto.cpp` is ready if OpenSSL is the answer.

What is left is exactly the part you cannot get from a library and that ports get wrong:
the canonical form and the order of the checks.

## Building

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
```

No dependencies. Add `-DVISNYK_WITH_OPENSSL=ON` for the OpenSSL adapter.

Run the vectors before trusting a change:

```bash
./build/visnyk-conformance ../../docs/conformance
```

The runner shells out to the `openssl` command for its crypto. That is absurd for an
application and deliberate here: it proves the library against an Ed25519 implementation
that is neither of the two the reference clients use, so what passes is the protocol code
rather than one particular curve library.

## Using it

```cpp
#include "visnyk/verify.hpp"
#include "visnyk/openssl_crypto.hpp"

visnyk::TrustAnchors anchors;
// Compiled into your binary. This is what lets the app distrust the server.
anchors.releaseKeys = {{"JzZlra4fh2d9Z4Rq", "Tgk3Le5kxgya7gW-pjRqYxxjmdDN1ReyjoUmNZeSBXM"}};
// A set, so the server's key can be rotated later without breaking this build.
anchors.serverKeys  = {{"ad6PqB9l6chHDPwq", "gyYl0iJseNYjNm7H_MYrJdLup3np2hDww8BqbbQ0cxw"}};
anchors.lastAcceptedSerial = loadSerialFromDisk();   // -1 the first time

visnyk::Json signedManifest;
if (!visnyk::Json::parse(responseBody, signedManifest)) { /* not JSON */ }

const visnyk::OpenSslCrypto crypto;
const auto result = visnyk::verifyManifest(signedManifest, anchors, crypto);
if (!result.ok) {
  // result.code is a protocol error code. Show your own wording for it.
  return;
}

// Persist this, or the rollback check does nothing after a restart.
saveSerialToDisk(result.manifest["serial"].asInt());

visnyk::UpdateQuery query{currentVersion(), "windows-x64", subscribedChannel()};
const visnyk::Json update = visnyk::pickUpdate(result.manifest, query);
if (update.isNull()) return;   // already current

const std::string url = update["downloads"]["windows-x64"]["url"].asString();
// Download it yourself, then check size and SHA-256 against the *descriptor* —
// the values inside the signature, never anything the server said separately.
```

## Three things that will bite

**Persist the serial.** The rollback check compares against the highest serial ever
accepted. Keep it in memory only and a compromised server can replay an old, vulnerable
release after every restart. There is no warning; it simply stops protecting you.

**Check the hash against the descriptor.** `update["descriptor"]["artifacts"]` holds the
size and SHA-256 that the signature covers. The library does not download for you, so this
is the one step it cannot do on your behalf — and it is the step that stops a swapped
binary.

**Do not reformat the JSON before verifying.** `Json::canonical()` produces the exact bytes
the signature was made over. Parsing into your own structures and re-serialising with a
different library will not match, and the failure looks like a server bug.

## Layout

```
include/visnyk/json.hpp     JSON value, parser, canonical writer
include/visnyk/crypto.hpp   the two primitives you supply
include/visnyk/semver.hpp   version precedence
include/visnyk/verify.hpp   the verification chain
conformance/                the vector runner
```

`json.hpp` is a small hand-written JSON rather than a third-party one on purpose: the
canonical writer must control integer formatting. A parser that stores `31457280` as a
double and writes it back as `3.145728e+07` breaks every signature — but only on large
artifacts, so it passes casual testing and fails in production.
