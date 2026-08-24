#include "visnyk/verify.hpp"

#include <cstddef>
#include <ctime>
#include <string>
#include <utility>
#include <vector>

#include "visnyk/semver.hpp"

namespace visnyk {
namespace {

std::vector<std::uint8_t> bytesOf(const std::string& text) {
  return std::vector<std::uint8_t>(text.begin(), text.end());
}

bool lookUp(const std::map<std::string, std::string>& keys, const std::string& keyId,
            std::string& out) {
  const auto found = keys.find(keyId);
  if (found == keys.end()) return false;
  out = found->second;
  return true;
}

/** Verifies a signature over the canonical form of `payload`. */
bool verifyOver(const Json& payload, const std::string& signatureBase64Url,
                const std::string& publicKeyBase64Url, const Crypto& crypto) {
  std::vector<std::uint8_t> signature;
  std::vector<std::uint8_t> publicKey;
  if (!base64UrlDecode(signatureBase64Url, signature) || signature.size() != 64) return false;
  if (!base64UrlDecode(publicKeyBase64Url, publicKey) || publicKey.size() != 32) return false;
  return crypto.verifyEd25519(bytesOf(payload.canonical()), signature, publicKey);
}

std::int64_t systemNow() { return static_cast<std::int64_t>(std::time(nullptr)); }

}  // namespace

namespace {

/** Reads exactly `digits` decimal characters. Hand-rolled: sscanf here trips MSVC's
 *  deprecation warning, and a fixed-shape timestamp does not need a format parser. */
bool readNumber(const std::string& text, std::size_t& pos, int digits, int& out) {
  if (pos + static_cast<std::size_t>(digits) > text.size()) return false;
  out = 0;
  for (int i = 0; i < digits; ++i) {
    const char c = text[pos++];
    if (c < '0' || c > '9') return false;
    out = out * 10 + (c - '0');
  }
  return true;
}

bool expect(const std::string& text, std::size_t& pos, char c) {
  if (pos >= text.size() || text[pos] != c) return false;
  pos += 1;
  return true;
}

}  // namespace

bool parseTimestamp(const std::string& text, std::int64_t& out) {
  std::size_t pos = 0;
  int year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;

  if (!readNumber(text, pos, 4, year) || !expect(text, pos, '-')) return false;
  if (!readNumber(text, pos, 2, month) || !expect(text, pos, '-')) return false;
  if (!readNumber(text, pos, 2, day) || !expect(text, pos, 'T')) return false;
  if (!readNumber(text, pos, 2, hour) || !expect(text, pos, ':')) return false;
  if (!readNumber(text, pos, 2, minute) || !expect(text, pos, ':')) return false;
  if (!readNumber(text, pos, 2, second)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  if (pos < text.size() && text[pos] == '.') {
    pos += 1;
    const std::size_t start = pos;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') pos += 1;
    if (pos == start) return false;
  }

  std::int64_t offsetSeconds = 0;
  if (pos < text.size()) {
    const char zone = text[pos];
    if (zone == 'Z' || zone == 'z') {
      pos += 1;
    } else if (zone == '+' || zone == '-') {
      pos += 1;
      int offsetHour = 0, offsetMinute = 0;
      if (!readNumber(text, pos, 2, offsetHour) || !expect(text, pos, ':')) return false;
      if (!readNumber(text, pos, 2, offsetMinute)) return false;
      offsetSeconds = (offsetHour * 3600LL + offsetMinute * 60LL) * (zone == '-' ? -1 : 1);
    } else {
      return false;
    }
  }
  if (pos != text.size()) return false;

  // Days from the civil calendar to the epoch, without touching the local timezone —
  // mktime would silently apply it and shift every comparison.
  std::int64_t y = year;
  const std::int64_t m = month;
  y -= m <= 2;
  const std::int64_t era = (y >= 0 ? y : y - 399) / 400;
  const std::int64_t yoe = y - era * 400;
  const std::int64_t doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + day - 1;
  const std::int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  const std::int64_t days = era * 146097 + doe - 719468;

  out = days * 86400 + hour * 3600LL + minute * 60LL + second - offsetSeconds;
  return true;
}

namespace {

// A document naming a schema this build does not implement is refused, never read with
// the rules of the one it does. Without this a client built before Firmware became a
// Product takes the entries in a manifest for alternatives of one thing and offers ESP32
// firmware to a desktop installer. See ADR-0013.
bool schemaMatches(const Json& document, const char* expected) {
  return document["schema"].asString() == expected;
}

/** Whether the manifest declares this Product as Firmware it carries. See ADR-0013. */
bool carries(const Json& manifest, const std::string& slug) {
  for (const Json& entry : manifest["carries"].asArray()) {
    if (entry.asString() == slug) return true;
  }
  return false;
}

}  // namespace

bool verifyDescriptor(const Json& signedDescriptor, const std::string& publicKeyBase64Url,
                      const Crypto& crypto, std::string* code) {
  const auto fail = [&](const char* reason) {
    if (code) *code = reason;
    return false;
  };

  if (!signedDescriptor.isObject()) return fail("validation.failed");
  const Json& descriptor = signedDescriptor["descriptor"];
  const std::string signature = signedDescriptor["signature"].asString();
  const std::string keyId = signedDescriptor["keyId"].asString();
  if (!descriptor.isObject() || signature.empty() || keyId.empty()) {
    return fail("validation.failed");
  }

  // Before the signature: a valid signature over a document written to other rules is
  // still a document this build cannot read.
  if (!schemaMatches(descriptor, RELEASE_DESCRIPTOR_SCHEMA)) return fail("schema.unsupported");

  // The key id alone proves nothing; it only selects which key to check against.
  if (keyIdOf(crypto, publicKeyBase64Url) != keyId) return fail("release.unknown_signing_key");
  if (!verifyOver(descriptor, signature, publicKeyBase64Url, crypto)) {
    return fail("release.signature_invalid");
  }
  if (code) code->clear();
  return true;
}

ManifestResult verifyManifest(const Json& signedManifest, const TrustAnchors& anchors,
                              const Crypto& crypto) {
  ManifestResult result;
  const auto reject = [&](const char* code) {
    result.ok = false;
    result.code = code;
    return result;
  };

  if (!signedManifest.isObject()) return reject("validation.failed");
  const Json& manifest = signedManifest["manifest"];
  if (!manifest.isObject()) return reject("validation.failed");

  // 0. the schema, before anything else
  if (!schemaMatches(manifest, MANIFEST_SCHEMA)) return reject("schema.unsupported");

  // 1. the server's own signature over the envelope
  if (!anchors.serverKeys.empty()) {
    std::string serverKey;
    if (!lookUp(anchors.serverKeys, signedManifest["keyId"].asString(), serverKey)) {
      return reject("release.unknown_signing_key");
    }
    if (!verifyOver(manifest, signedManifest["signature"].asString(), serverKey, crypto)) {
      return reject("release.signature_invalid");
    }
  }

  // 2. freshness
  const std::int64_t now = anchors.now != 0 ? anchors.now : systemNow();
  std::int64_t expiresAt = 0;
  if (!parseTimestamp(manifest["expiresAt"].asString(), expiresAt)) {
    return reject("validation.failed");
  }
  if (expiresAt + anchors.clockSkewSeconds < now) return reject("auth.token_expired");

  // 3. rollback
  if (anchors.lastAcceptedSerial >= 0 &&
      manifest["serial"].asInt() < anchors.lastAcceptedSerial) {
    return reject("release.descriptor_mismatch");
  }

  // 4. each release, against the keys pinned in this binary
  const std::string productSlug = manifest["productSlug"].asString();
  JsonArray kept;
  for (const Json& entry : manifest["releases"].asArray()) {
    const std::string keyId = entry["keyId"].asString();
    std::string releaseKey;
    if (!lookUp(anchors.releaseKeys, keyId, releaseKey)) {
      // A rotation this build has not seen. Skipped, never fatal.
      result.skipped.push_back(entry["descriptor"]["version"].asString());
      continue;
    }
    if (!schemaMatches(entry["descriptor"], RELEASE_DESCRIPTOR_SCHEMA)) {
      return reject("schema.unsupported");
    }
    if (!verifyOver(entry["descriptor"], entry["signature"].asString(), releaseKey, crypto)) {
      return reject("release.signature_invalid");
    }
    // This Product, or a Firmware it declares it carries. A valid signature is not enough
    // on its own: an undeclared release has no business in this document. See ADR-0013.
    const std::string entrySlug = entry["descriptor"]["productSlug"].asString();
    if (entrySlug != productSlug && !carries(manifest, entrySlug)) {
      return reject("release.descriptor_mismatch");
    }
    kept.push_back(entry);
  }

  JsonObject filtered = manifest.asObject();
  filtered["releases"] = Json(std::move(kept));
  result.manifest = Json(std::move(filtered));
  result.ok = true;
  return result;
}

Json pickUpdate(const Json& manifest, const UpdateQuery& query) {
  Json best;
  std::string bestVersion;

  for (const Json& entry : manifest["releases"].asArray()) {
    const Json& descriptor = entry["descriptor"];
    // Entries for other Components are not older versions of this one; they are other
    // things entirely, and comparing their versions would be meaningless.
    if (descriptor["productSlug"].asString() != query.productSlug) continue;
    const std::string channel = descriptor["channel"].asString();
    if (query.subscribedChannel != "beta" && channel != "stable") continue;
    if (!entry["downloads"].contains(query.target)) continue;
    if (!isNewer(descriptor["version"].asString(), query.currentVersion)) continue;
    if (!bestVersion.empty() && !isNewer(descriptor["version"].asString(), bestVersion)) continue;

    bestVersion = descriptor["version"].asString();
    best = entry;
  }
  return best;
}

}  // namespace visnyk
