#pragma once
#include <string>

namespace visnyk {

/**
 * Strictly-newer comparison with semver precedence. Build metadata is ignored, a release
 * outranks its own prereleases, and numeric prerelease identifiers compare numerically —
 * rc.10 is newer than rc.9, which string comparison gets backwards.
 */
bool isNewer(const std::string& candidate, const std::string& current);

}  // namespace visnyk
