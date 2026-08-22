#include "cli_crypto.hpp"

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace visnyk {
namespace {

std::atomic<unsigned long long> counter{0};

void writeFile(const std::string& path, const std::vector<std::uint8_t>& data) {
  std::ofstream out(path, std::ios::binary | std::ios::trunc);
  if (!data.empty()) out.write(reinterpret_cast<const char*>(data.data()),
                               static_cast<std::streamsize>(data.size()));
}

std::vector<std::uint8_t> readFile(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  return std::vector<std::uint8_t>((std::istreambuf_iterator<char>(in)),
                                   std::istreambuf_iterator<char>());
}

int run(const std::string& command) {
  // Quiet: a failed verification writes to stderr, and that is an expected outcome here.
#ifdef _WIN32
  return std::system(("(" + command + ") >nul 2>&1").c_str());
#else
  return std::system((command + " >/dev/null 2>&1").c_str());
#endif
}

/** Wraps a raw 32-byte Ed25519 public key in the fixed SPKI prefix OpenSSL expects. */
std::vector<std::uint8_t> toSpki(const std::vector<std::uint8_t>& raw) {
  static const std::uint8_t kPrefix[] = {0x30, 0x2a, 0x30, 0x05, 0x06, 0x03,
                                         0x2b, 0x65, 0x70, 0x03, 0x21, 0x00};
  std::vector<std::uint8_t> out(std::begin(kPrefix), std::end(kPrefix));
  out.insert(out.end(), raw.begin(), raw.end());
  return out;
}

}  // namespace

CliCrypto::CliCrypto(std::string workDirectory) : work_(std::move(workDirectory)) {}

std::string CliCrypto::path(const char* name) const {
  return work_ + "/" + std::to_string(counter.fetch_add(1)) + "-" + name;
}

bool CliCrypto::verifyEd25519(const std::vector<std::uint8_t>& message,
                              const std::vector<std::uint8_t>& signature,
                              const std::vector<std::uint8_t>& publicKey) const {
  if (publicKey.size() != 32 || signature.size() != 64) return false;

  const std::string der = path("pub.der");
  const std::string pem = path("pub.pem");
  const std::string msg = path("msg.bin");
  const std::string sig = path("sig.bin");

  writeFile(der, toSpki(publicKey));
  writeFile(msg, message);
  writeFile(sig, signature);

  bool ok = false;
  if (run("openssl pkey -pubin -inform DER -in \"" + der + "\" -pubout -out \"" + pem + "\"") == 0) {
    ok = run("openssl pkeyutl -verify -pubin -inkey \"" + pem + "\" -rawin -in \"" + msg +
             "\" -sigfile \"" + sig + "\"") == 0;
  }

  for (const std::string& file : {der, pem, msg, sig}) std::remove(file.c_str());
  return ok;
}

std::vector<std::uint8_t> CliCrypto::sha256(const std::vector<std::uint8_t>& data) const {
  const std::string in = path("in.bin");
  const std::string out = path("out.bin");
  writeFile(in, data);

  std::vector<std::uint8_t> digest;
  if (run("openssl dgst -sha256 -binary -out \"" + out + "\" \"" + in + "\"") == 0) {
    digest = readFile(out);
  }

  std::remove(in.c_str());
  std::remove(out.c_str());
  return digest;
}

}  // namespace visnyk
