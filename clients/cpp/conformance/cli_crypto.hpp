#pragma once
//
// A Crypto backed by the `openssl` command-line tool.
//
// For the conformance harness only — it spawns a process per operation, which is fine for
// two dozen vectors and absurd in an application. Its purpose is to prove the library's
// protocol code with a crypto implementation that is neither of the two the reference
// clients use: if the vectors pass here too, what is being tested is the canonical form
// and the verification order, not one particular Ed25519.
//
// Ship src/openssl_crypto.cpp instead, or your own adapter.
//
#include <string>

#include "visnyk/crypto.hpp"

namespace visnyk {

class CliCrypto final : public Crypto {
 public:
  explicit CliCrypto(std::string workDirectory);

  bool verifyEd25519(const std::vector<std::uint8_t>& message,
                     const std::vector<std::uint8_t>& signature,
                     const std::vector<std::uint8_t>& publicKey) const override;

  std::vector<std::uint8_t> sha256(const std::vector<std::uint8_t>& data) const override;

 private:
  std::string path(const char* name) const;

  std::string work_;
};

}  // namespace visnyk
