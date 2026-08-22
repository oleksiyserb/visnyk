#include "visnyk/semver.hpp"

#include <cstdlib>
#include <string>
#include <vector>

namespace visnyk {
namespace {

struct Version {
  long long core[3] = {0, 0, 0};
  std::vector<std::string> prerelease;
};

std::vector<std::string> split(const std::string& text, char separator) {
  std::vector<std::string> parts;
  std::string current;
  for (const char c : text) {
    if (c == separator) {
      parts.push_back(current);
      current.clear();
    } else {
      current.push_back(c);
    }
  }
  parts.push_back(current);
  return parts;
}

bool allDigits(const std::string& text) {
  if (text.empty()) return false;
  for (const char c : text) {
    if (c < '0' || c > '9') return false;
  }
  return true;
}

Version parse(const std::string& text) {
  Version out;
  const std::size_t dash = text.find('-');
  std::string core = dash == std::string::npos ? text : text.substr(0, dash);
  std::string pre = dash == std::string::npos ? std::string() : text.substr(dash + 1);

  const std::size_t plusInCore = core.find('+');
  if (plusInCore != std::string::npos) core = core.substr(0, plusInCore);
  const std::size_t plusInPre = pre.find('+');
  if (plusInPre != std::string::npos) pre = pre.substr(0, plusInPre);

  const std::vector<std::string> parts = split(core, '.');
  for (std::size_t i = 0; i < 3 && i < parts.size(); ++i) {
    out.core[i] = std::strtoll(parts[i].c_str(), nullptr, 10);
  }
  if (!pre.empty()) out.prerelease = split(pre, '.');
  return out;
}

/** -1, 0 or 1. Numeric identifiers rank below alphanumeric ones, never compared as text. */
int comparePart(const std::string& a, const std::string& b) {
  const bool numericA = allDigits(a);
  const bool numericB = allDigits(b);
  if (numericA && numericB) {
    const long long x = std::strtoll(a.c_str(), nullptr, 10);
    const long long y = std::strtoll(b.c_str(), nullptr, 10);
    return x == y ? 0 : (x < y ? -1 : 1);
  }
  if (numericA) return -1;
  if (numericB) return 1;
  return a == b ? 0 : (a < b ? -1 : 1);
}

int compare(const Version& a, const Version& b) {
  for (int i = 0; i < 3; ++i) {
    if (a.core[i] != b.core[i]) return a.core[i] < b.core[i] ? -1 : 1;
  }
  // An absent prerelease outranks any prerelease of the same core version.
  if (a.prerelease.empty() && b.prerelease.empty()) return 0;
  if (a.prerelease.empty()) return 1;
  if (b.prerelease.empty()) return -1;

  const std::size_t count = a.prerelease.size() < b.prerelease.size() ? a.prerelease.size()
                                                                     : b.prerelease.size();
  for (std::size_t i = 0; i < count; ++i) {
    const int result = comparePart(a.prerelease[i], b.prerelease[i]);
    if (result != 0) return result;
  }
  if (a.prerelease.size() == b.prerelease.size()) return 0;
  return a.prerelease.size() < b.prerelease.size() ? -1 : 1;
}

}  // namespace

bool isNewer(const std::string& candidate, const std::string& current) {
  return compare(parse(candidate), parse(current)) > 0;
}

}  // namespace visnyk
