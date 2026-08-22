#pragma once
//
// A Crypto backed by OpenSSL. Compiled only when VISNYK_WITH_OPENSSL is on, so an
// application that already has libsodium, mbedTLS or Qt's TLS stack is not made to link
// a second one.
//
#include "visnyk/crypto.hpp"

namespace visnyk {

class OpenSslCrypto final : public Crypto {
 public:
  bool verifyEd25519(const std::vector<std::uint8_t>& message,
                     const std::vector<std::uint8_t>& signature,
                     const std::vector<std::uint8_t>& publicKey) const override;

  std::vector<std::uint8_t> sha256(const std::vector<std::uint8_t>& data) const override;
};

}  // namespace visnyk
