#pragma once
//
// The two primitives the protocol needs, behind an interface.
//
// Deliberately not an OpenSSL dependency. A Qt application already links a TLS stack, an
// embedded target may use mbedTLS, another shop standardises on libsodium — forcing a
// second one in would be worse than leaving this seam. src/openssl_crypto.cpp is a ready
// adapter if OpenSSL is what you have.
//
#include <cstdint>
#include <string>
#include <vector>

namespace visnyk {

class Crypto {
 public:
  virtual ~Crypto() = default;

  /**
   * Ed25519 verification. `publicKey` is the raw 32 bytes; `signature` the raw 64.
   * Must return false rather than throw on any malformed input.
   */
  virtual bool verifyEd25519(const std::vector<std::uint8_t>& message,
                             const std::vector<std::uint8_t>& signature,
                             const std::vector<std::uint8_t>& publicKey) const = 0;

  /** SHA-256 of `data`, as 32 raw bytes. */
  virtual std::vector<std::uint8_t> sha256(const std::vector<std::uint8_t>& data) const = 0;
};

/** Unpadded base64url, both directions. Returns false on any character outside the set. */
bool base64UrlDecode(const std::string& text, std::vector<std::uint8_t>& out);
std::string base64UrlEncode(const std::vector<std::uint8_t>& data);

std::string toHex(const std::vector<std::uint8_t>& data);

/** base64url(sha256(rawPublicKey)) truncated to 16 characters, as the protocol defines. */
std::string keyIdOf(const Crypto& crypto, const std::string& publicKeyBase64Url);

}  // namespace visnyk
