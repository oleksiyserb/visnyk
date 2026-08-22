//
// Runs docs/conformance against this library.
//
//   visnyk-conformance <path-to-docs/conformance>
//
// Same vectors, same expectations as the TypeScript and Python runners. Exits non-zero on
// any failure and prints the vector's `why`, which says what the case is guarding against.
//
#include <cstdio>
#include <exception>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

#include "cli_crypto.hpp"
#include "visnyk/json.hpp"
#include "visnyk/semver.hpp"
#include "visnyk/verify.hpp"

namespace {

using visnyk::Json;

std::string readFile(const std::string& path, bool& ok) {
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    ok = false;
    return {};
  }
  std::ostringstream buffer;
  buffer << in.rdbuf();
  ok = true;
  return buffer.str();
}

std::map<std::string, std::string> keyMap(const Json& value) {
  std::map<std::string, std::string> out;
  for (const auto& [id, key] : value.asObject()) out.emplace(id, key.asString());
  return out;
}

struct Failure {
  std::string message;
};

void require(bool condition, const std::string& message) {
  if (!condition) throw Failure{message};
}

void runCanonical(const Json& vector) {
  const std::string produced = vector["input"].canonical();
  const std::string expected = vector["expect"]["bytes"].asString();
  require(produced == expected,
          "canonical bytes differ\n           expected: " + expected +
              "\n           produced: " + produced);
}

void runDescriptor(const Json& vector, const visnyk::Crypto& crypto) {
  std::string code;
  const bool accepted =
      visnyk::verifyDescriptor(vector["input"], vector["publicKey"].asString(), crypto, &code);
  const std::string wanted = vector["expect"]["result"].asString();

  if (wanted == "accept") {
    require(accepted, "expected accept, got reject: " + code);
  } else {
    require(!accepted, "expected reject, got accept");
    require(code == vector["expect"]["code"].asString(),
            "expected " + vector["expect"]["code"].asString() + ", got " + code);
  }
}

void runManifest(const Json& vector, const visnyk::Crypto& crypto) {
  visnyk::TrustAnchors anchors;
  anchors.releaseKeys = keyMap(vector["releaseKeys"]);
  anchors.serverKeys = keyMap(vector["serverKeys"]);
  anchors.lastAcceptedSerial =
      vector["lastAcceptedSerial"].isNull() ? -1 : vector["lastAcceptedSerial"].asInt();
  require(visnyk::parseTimestamp(vector["now"].asString(), anchors.now),
          "the vector's `now` is not a timestamp this library can read");

  const visnyk::ManifestResult result = visnyk::verifyManifest(vector["input"], anchors, crypto);
  const Json& expect = vector["expect"];

  if (expect["result"].asString() == "reject") {
    require(!result.ok, "expected reject, got accept");
    require(result.code == expect["code"].asString(),
            "expected " + expect["code"].asString() + ", got " + result.code);
    return;
  }

  require(result.ok, "expected accept, got reject: " + result.code);

  std::vector<std::string> versions;
  for (const Json& entry : result.manifest["releases"].asArray()) {
    versions.push_back(entry["descriptor"]["version"].asString());
  }
  std::vector<std::string> wantedVersions;
  for (const Json& v : expect["releases"].asArray()) wantedVersions.push_back(v.asString());
  require(versions == wantedVersions, "the surviving releases are not the expected ones");

  std::vector<std::string> wantedSkipped;
  for (const Json& v : expect["skipped"].asArray()) wantedSkipped.push_back(v.asString());
  require(result.skipped == wantedSkipped, "the skipped releases are not the expected ones");
}

void runSemver(const Json& vector) {
  for (const Json& item : vector["cases"].asArray()) {
    const std::string candidate = item["candidate"].asString();
    const std::string current = item["current"].asString();
    const bool produced = visnyk::isNewer(candidate, current);
    require(produced == item["newer"].asBool(),
            "isNewer(" + candidate + ", " + current + ") expected " +
                (item["newer"].asBool() ? "true" : "false") + ", got " +
                (produced ? "true" : "false"));
  }
}

}  // namespace

int main(int argc, char** argv) {
  const std::string root = argc > 1 ? argv[1] : "../../docs/conformance";
  visnyk::CliCrypto crypto(".");

  bool ok = false;
  const std::string indexText = readFile(root + "/index.json", ok);
  if (!ok) {
    std::cerr << "cannot read " << root << "/index.json\n";
    return 2;
  }

  Json index;
  std::string error;
  if (!Json::parse(indexText, index, &error)) {
    std::cerr << "index.json is not valid JSON: " << error << "\n";
    return 2;
  }

  int passed = 0;
  int failed = 0;

  for (const Json& item : index["vectors"].asArray()) {
    const std::string file = item["file"].asString();
    const std::string text = readFile(root + "/vectors/" + file, ok);
    Json vector;
    if (!ok || !Json::parse(text, vector, &error)) {
      std::cerr << " FAIL  " << file << "\n         unreadable: " << error << "\n";
      failed += 1;
      continue;
    }

    const std::string name = vector["name"].asString();
    const std::string kind = vector["kind"].asString();
    try {
      if (kind == "canonical") runCanonical(vector);
      else if (kind == "descriptor") runDescriptor(vector, crypto);
      else if (kind == "manifest") runManifest(vector, crypto);
      else if (kind == "semver") runSemver(vector);
      else throw Failure{"unknown vector kind: " + kind};

      std::cout << "  ok   " << name << "\n";
      passed += 1;
    } catch (const Failure& failure) {
      std::cout << " FAIL  " << name << "\n         " << failure.message << "\n";
      std::cout << "         why: " << vector["why"].asString() << "\n";
      failed += 1;
    }
  }

  std::cout << "\n" << passed << " passed, " << failed << " failed, " << (passed + failed)
            << " total\n";
  return failed == 0 ? 0 : 1;
}
