#pragma once
//
// A small JSON value, parser and canonical writer.
//
// Deliberately not a third-party library. The canonical form is what signatures cover, so
// the writer must control key order, whitespace, string escaping and — the one that bites
// — integer formatting. A parser that turns 31457280 into a double and writes it back as
// 3.145728e+07 breaks every signature, silently, on large artifacts only.
//
#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace visnyk {

class Json;
using JsonObject = std::map<std::string, Json>;  // ordered by key, which is what we sign
using JsonArray = std::vector<Json>;

class Json {
 public:
  enum class Type { Null, Bool, Int, Double, String, Array, Object };

  Json() = default;
  Json(std::nullptr_t) {}
  Json(bool value) : type_(Type::Bool), bool_(value) {}
  Json(std::int64_t value) : type_(Type::Int), int_(value) {}
  Json(int value) : type_(Type::Int), int_(value) {}
  Json(double value) : type_(Type::Double), double_(value) {}
  Json(std::string value) : type_(Type::String), string_(std::move(value)) {}
  Json(const char* value) : type_(Type::String), string_(value) {}
  Json(JsonArray value) : type_(Type::Array), array_(std::move(value)) {}
  Json(JsonObject value) : type_(Type::Object), object_(std::move(value)) {}

  Type type() const { return type_; }
  bool isNull() const { return type_ == Type::Null; }
  bool isObject() const { return type_ == Type::Object; }
  bool isArray() const { return type_ == Type::Array; }
  bool isString() const { return type_ == Type::String; }
  bool isNumber() const { return type_ == Type::Int || type_ == Type::Double; }

  bool asBool(bool fallback = false) const { return type_ == Type::Bool ? bool_ : fallback; }
  std::int64_t asInt(std::int64_t fallback = 0) const;
  const std::string& asString() const { return string_; }
  const JsonArray& asArray() const { return array_; }
  const JsonObject& asObject() const { return object_; }

  /** Missing keys yield a Null rather than throwing: callers check what they need. */
  const Json& operator[](const std::string& key) const;
  bool contains(const std::string& key) const;

  /** Parses UTF-8 JSON. Returns false and leaves `out` untouched on any malformed input. */
  static bool parse(const std::string& text, Json& out, std::string* error = nullptr);

  /**
   * RFC 8785 canonical form: sorted keys, no whitespace, non-ASCII left as literal UTF-8,
   * integers written plainly. This is the byte sequence signatures are computed over.
   */
  std::string canonical() const;

 private:
  Type type_ = Type::Null;
  bool bool_ = false;
  std::int64_t int_ = 0;
  double double_ = 0.0;
  std::string string_;
  JsonArray array_;
  JsonObject object_;
};

/** Exposed for testing: the escaping rules are load-bearing. */
std::string canonicalString(const std::string& utf8);

}  // namespace visnyk
