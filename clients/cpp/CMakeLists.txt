cmake_minimum_required(VERSION 3.21)
project(visnyk_client CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The library itself has no dependencies at all. That is deliberate: what breaks a port is
# the canonical form and the verification order, and neither needs a third-party anything.
add_library(visnyk_client
  src/json.cpp
  src/crypto.cpp
  src/semver.cpp
  src/verify.cpp
)
target_include_directories(visnyk_client PUBLIC include)

if(MSVC)
  target_compile_options(visnyk_client PRIVATE /W4 /permissive-)
else()
  target_compile_options(visnyk_client PRIVATE -Wall -Wextra -Wpedantic)
endif()

# Optional: an OpenSSL-backed Crypto. Leave it off and supply your own if your application
# already links libsodium, mbedTLS, or Qt's TLS stack.
option(VISNYK_WITH_OPENSSL "Build the OpenSSL Crypto adapter" OFF)
if(VISNYK_WITH_OPENSSL)
  find_package(OpenSSL REQUIRED)
  target_sources(visnyk_client PRIVATE src/openssl_crypto.cpp)
  target_link_libraries(visnyk_client PUBLIC OpenSSL::Crypto)
  target_compile_definitions(visnyk_client PUBLIC VISNYK_WITH_OPENSSL)
endif()

# On when this is the project being built, off when somebody has pulled the library into
# theirs -- a consumer has no use for the runner and no vectors to point it at.
option(VISNYK_BUILD_CONFORMANCE "Build the conformance runner" ${PROJECT_IS_TOP_LEVEL})
if(VISNYK_BUILD_CONFORMANCE)
  add_executable(visnyk-conformance conformance/main.cpp conformance/cli_crypto.cpp)
  target_link_libraries(visnyk-conformance PRIVATE visnyk_client)
  target_include_directories(visnyk-conformance PRIVATE conformance)
endif()
