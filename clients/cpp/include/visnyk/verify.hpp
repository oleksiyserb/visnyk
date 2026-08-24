#pragma once
//
// The verification chain, in the order docs/protocol.md specifies. Nothing here touches
// the network: give it the bytes you received and it tells you whether to believe them.
//
#include <cstdint>
#include <map>
#include <string>
#include <vector>

#include "visnyk/crypto.hpp"
#include "visnyk/json.hpp"

namespace visnyk {

/**
 * The schema versions this build implements. A document naming anything else is refused
 * rather than read with these rules: a client built before Components would take the
 * entries in a manifest for alternatives of one thing and offer firmware to a desktop
 * installer. See ADR-0011.
 */
inline constexpr const char* MANIFEST_SCHEMA = "visnyk.manifest/3";
inline constexpr const char* RELEASE_DESCRIPTOR_SCHEMA = "visnyk.release/3";

struct TrustAnchors {
  /** Release signing keys compiled into this binary, by key id. */
  std::map<std::string, std::string> releaseKeys;
  /** Server manifest keys, by key id. A set so the server's key can be rotated. */
  std::map<std::string, std::string> serverKeys;
  /** Highest serial ever accepted, persisted across restarts. -1 when there is none. */
  std::int64_t lastAcceptedSerial = -1;
  /** Unix seconds. 0 means "ask the system clock". */
  std::int64_t now = 0;
  std::int32_t clockSkewSeconds = 300;
};

struct ManifestResult {
  bool ok = false;
  /** An error code from docs/protocol.md when `ok` is false. */
  std::string code;
  /** The manifest with unverifiable releases removed. Only meaningful when `ok`. */
  Json manifest;
  /** Versions skipped because their key id is unknown — normal during a rotation. */
  std::vector<std::string> skipped;
};

/** Verifies one signed release descriptor. `code` receives the reason on failure. */
bool verifyDescriptor(const Json& signedDescriptor, const std::string& publicKeyBase64Url,
                      const Crypto& crypto, std::string* code = nullptr);

/**
 * The whole chain: server signature, expiry, rollback, then each release against a pinned
 * key. An unknown key id is skipped and reported; a known key with a bad signature rejects
 * the entire document, because that is tampering rather than rotation.
 */
ManifestResult verifyManifest(const Json& signedManifest, const TrustAnchors& anchors,
                              const Crypto& crypto);

struct UpdateQuery {
  /**
   * Which Product is being updated: this application, or a Firmware its manifest carries.
   * See ADR-0013.
   */
  std::string productSlug;
  std::string currentVersion;
  std::string target;
  /** "stable" or "beta". Beta is additive: a beta subscriber is offered stable too. */
  std::string subscribedChannel = "stable";
};

/** The newest entitled release with an artifact for this target, or a null Json. */
Json pickUpdate(const Json& manifest, const UpdateQuery& query);

/** Parses an RFC 3339 timestamp to Unix seconds. Returns false on anything malformed. */
bool parseTimestamp(const std::string& text, std::int64_t& out);

}  // namespace visnyk
