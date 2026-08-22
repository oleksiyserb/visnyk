#include "visnyk/crypto.hpp"

#include <string>
#include <vector>

namespace visnyk {
namespace {

constexpr char kAlphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

int indexOf(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '-') return 62;
  if (c == '_') return 63;
  return -1;
}

}  // namespace

bool base64UrlDecode(const std::string& text, std::vector<std::uint8_t>& out) {
  out.clear();
  out.reserve(text.size() * 3 / 4 + 2);

  std::uint32_t buffer = 0;
  int bits = 0;
  for (const char c : text) {
    if (c == '=') continue;  // tolerate padding, never produce it
    const int value = indexOf(c);
    if (value < 0) {
      out.clear();
      return false;
    }
    buffer = (buffer << 6) | static_cast<std::uint32_t>(value);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back(static_cast<std::uint8_t>((buffer >> bits) & 0xFF));
    }
  }
  return true;
}

std::string base64UrlEncode(const std::vector<std::uint8_t>& data) {
  std::string out;
  out.reserve((data.size() + 2) / 3 * 4);

  std::uint32_t buffer = 0;
  int bits = 0;
  for (const std::uint8_t byte : data) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out.push_back(kAlphabet[(buffer >> bits) & 0x3F]);
    }
  }
  if (bits > 0) out.push_back(kAlphabet[(buffer << (6 - bits)) & 0x3F]);
  return out;
}

std::string toHex(const std::vector<std::uint8_t>& data) {
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out;
  out.reserve(data.size() * 2);
  for (const std::uint8_t byte : data) {
    out.push_back(kHex[byte >> 4]);
    out.push_back(kHex[byte & 0x0F]);
  }
  return out;
}

std::string keyIdOf(const Crypto& crypto, const std::string& publicKeyBase64Url) {
  std::vector<std::uint8_t> raw;
  if (!base64UrlDecode(publicKeyBase64Url, raw) || raw.size() != 32) return {};
  const std::string encoded = base64UrlEncode(crypto.sha256(raw));
  return encoded.substr(0, 16);
}

}  // namespace visnyk
