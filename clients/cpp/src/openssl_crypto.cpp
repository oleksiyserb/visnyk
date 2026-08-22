#include "visnyk/openssl_crypto.hpp"

#ifdef VISNYK_WITH_OPENSSL

#include <openssl/evp.h>
#include <openssl/sha.h>

namespace visnyk {

bool OpenSslCrypto::verifyEd25519(const std::vector<std::uint8_t>& message,
                                  const std::vector<std::uint8_t>& signature,
                                  const std::vector<std::uint8_t>& publicKey) const {
  if (publicKey.size() != 32 || signature.size() != 64) return false;

  EVP_PKEY* key = EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, nullptr, publicKey.data(),
                                              publicKey.size());
  if (key == nullptr) return false;

  EVP_MD_CTX* ctx = EVP_MD_CTX_new();
  bool ok = false;
  if (ctx != nullptr && EVP_DigestVerifyInit(ctx, nullptr, nullptr, nullptr, key) == 1) {
    // Ed25519 is a one-shot verify: there is no streaming update step.
    ok = EVP_DigestVerify(ctx, signature.data(), signature.size(), message.data(),
                          message.size()) == 1;
  }

  if (ctx != nullptr) EVP_MD_CTX_free(ctx);
  EVP_PKEY_free(key);
  return ok;
}

std::vector<std::uint8_t> OpenSslCrypto::sha256(const std::vector<std::uint8_t>& data) const {
  std::vector<std::uint8_t> digest(SHA256_DIGEST_LENGTH);
  unsigned int length = 0;
  if (EVP_Digest(data.data(), data.size(), digest.data(), &length, EVP_sha256(), nullptr) != 1) {
    return {};
  }
  digest.resize(length);
  return digest;
}

}  // namespace visnyk

#endif  // VISNYK_WITH_OPENSSL
