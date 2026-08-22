#include "visnyk/json.hpp"

#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace visnyk {
namespace {

const Json kNull{};

struct Parser {
  const std::string& text;
  std::size_t pos = 0;
  std::string error;

  explicit Parser(const std::string& t) : text(t) {}

  bool fail(const char* message) {
    if (error.empty()) error = std::string(message) + " at byte " + std::to_string(pos);
    return false;
  }

  void skipSpace() {
    while (pos < text.size()) {
      const char c = text[pos];
      if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos += 1;
      else break;
    }
  }

  bool literal(const char* word, Json value, Json& out) {
    const std::size_t length = std::strlen(word);
    if (text.compare(pos, length, word) != 0) return fail("unexpected token");
    pos += length;
    out = std::move(value);
    return true;
  }

  bool hex4(unsigned& out) {
    if (pos + 4 > text.size()) return fail("truncated \\u escape");
    out = 0;
    for (int i = 0; i < 4; ++i) {
      const char c = text[pos++];
      out <<= 4;
      if (c >= '0' && c <= '9') out |= static_cast<unsigned>(c - '0');
      else if (c >= 'a' && c <= 'f') out |= static_cast<unsigned>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') out |= static_cast<unsigned>(c - 'A' + 10);
      else return fail("bad hex digit in \\u escape");
    }
    return true;
  }

  static void appendUtf8(std::string& out, unsigned code) {
    if (code < 0x80) {
      out.push_back(static_cast<char>(code));
    } else if (code < 0x800) {
      out.push_back(static_cast<char>(0xC0 | (code >> 6)));
      out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
    } else if (code < 0x10000) {
      out.push_back(static_cast<char>(0xE0 | (code >> 12)));
      out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
    } else {
      out.push_back(static_cast<char>(0xF0 | (code >> 18)));
      out.push_back(static_cast<char>(0x80 | ((code >> 12) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
    }
  }

  bool string(std::string& out) {
    if (pos >= text.size() || text[pos] != '"') return fail("expected a string");
    pos += 1;
    out.clear();

    while (pos < text.size()) {
      const unsigned char c = static_cast<unsigned char>(text[pos]);
      if (c == '"') {
        pos += 1;
        return true;
      }
      if (c != '\\') {
        if (c < 0x20) return fail("raw control character in string");
        out.push_back(text[pos++]);
        continue;
      }

      pos += 1;
      if (pos >= text.size()) return fail("truncated escape");
      const char esc = text[pos++];
      switch (esc) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          unsigned code = 0;
          if (!hex4(code)) return false;
          // A surrogate pair must be recombined, or the UTF-8 we emit is not the text.
          if (code >= 0xD800 && code <= 0xDBFF && pos + 1 < text.size() && text[pos] == '\\' &&
              text[pos + 1] == 'u') {
            const std::size_t mark = pos;
            pos += 2;
            unsigned low = 0;
            if (hex4(low) && low >= 0xDC00 && low <= 0xDFFF) {
              code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
            } else {
              pos = mark;
            }
          }
          appendUtf8(out, code);
          break;
        }
        default: return fail("unknown escape");
      }
    }
    return fail("unterminated string");
  }

  bool number(Json& out) {
    const std::size_t start = pos;
    if (pos < text.size() && text[pos] == '-') pos += 1;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') pos += 1;

    bool isInteger = true;
    if (pos < text.size() && text[pos] == '.') {
      isInteger = false;
      pos += 1;
      while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') pos += 1;
    }
    if (pos < text.size() && (text[pos] == 'e' || text[pos] == 'E')) {
      isInteger = false;
      pos += 1;
      if (pos < text.size() && (text[pos] == '+' || text[pos] == '-')) pos += 1;
      while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') pos += 1;
    }

    const std::string token = text.substr(start, pos - start);
    if (token.empty() || token == "-") return fail("malformed number");

    if (isInteger) {
      errno = 0;
      char* end = nullptr;
      const long long value = std::strtoll(token.c_str(), &end, 10);
      // Only fall back to double when the integer genuinely does not fit.
      if (errno == 0 && end && *end == '\0') {
        out = Json(static_cast<std::int64_t>(value));
        return true;
      }
    }
    out = Json(std::strtod(token.c_str(), nullptr));
    return true;
  }

  bool value(Json& out, int depth) {
    if (depth > 64) return fail("nesting too deep");
    skipSpace();
    if (pos >= text.size()) return fail("unexpected end of input");

    switch (text[pos]) {
      case 'n': return literal("null", Json(), out);
      case 't': return literal("true", Json(true), out);
      case 'f': return literal("false", Json(false), out);
      case '"': {
        std::string s;
        if (!string(s)) return false;
        out = Json(std::move(s));
        return true;
      }
      case '[': {
        pos += 1;
        JsonArray items;
        skipSpace();
        if (pos < text.size() && text[pos] == ']') {
          pos += 1;
          out = Json(std::move(items));
          return true;
        }
        for (;;) {
          Json item;
          if (!value(item, depth + 1)) return false;
          items.push_back(std::move(item));
          skipSpace();
          if (pos >= text.size()) return fail("unterminated array");
          if (text[pos] == ',') { pos += 1; continue; }
          if (text[pos] == ']') { pos += 1; break; }
          return fail("expected , or ] in array");
        }
        out = Json(std::move(items));
        return true;
      }
      case '{': {
        pos += 1;
        JsonObject members;
        skipSpace();
        if (pos < text.size() && text[pos] == '}') {
          pos += 1;
          out = Json(std::move(members));
          return true;
        }
        for (;;) {
          skipSpace();
          std::string key;
          if (!string(key)) return false;
          skipSpace();
          if (pos >= text.size() || text[pos] != ':') return fail("expected : after key");
          pos += 1;
          Json member;
          if (!value(member, depth + 1)) return false;
          members.emplace(std::move(key), std::move(member));
          skipSpace();
          if (pos >= text.size()) return fail("unterminated object");
          if (text[pos] == ',') { pos += 1; continue; }
          if (text[pos] == '}') { pos += 1; break; }
          return fail("expected , or } in object");
        }
        out = Json(std::move(members));
        return true;
      }
      default: return number(out);
    }
  }
};

}  // namespace

std::string canonicalString(const std::string& utf8) {
  std::string out;
  out.reserve(utf8.size() + 2);
  out.push_back('"');

  for (const char raw : utf8) {
    const unsigned char c = static_cast<unsigned char>(raw);
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buffer[7];
          std::snprintf(buffer, sizeof(buffer), "\\u%04x", c);
          out += buffer;
        } else {
          // Everything else, including every UTF-8 continuation byte, passes through.
          // Escaping non-ASCII here is the single most common way a port breaks.
          out.push_back(raw);
        }
    }
  }

  out.push_back('"');
  return out;
}

std::int64_t Json::asInt(std::int64_t fallback) const {
  if (type_ == Type::Int) return int_;
  if (type_ == Type::Double) return static_cast<std::int64_t>(double_);
  return fallback;
}

const Json& Json::operator[](const std::string& key) const {
  if (type_ != Type::Object) return kNull;
  const auto found = object_.find(key);
  return found == object_.end() ? kNull : found->second;
}

bool Json::contains(const std::string& key) const {
  return type_ == Type::Object && object_.find(key) != object_.end();
}

bool Json::parse(const std::string& text, Json& out, std::string* error) {
  Parser parser(text);
  Json parsed;
  if (!parser.value(parsed, 0)) {
    if (error) *error = parser.error;
    return false;
  }
  parser.skipSpace();
  if (parser.pos != text.size()) {
    if (error) *error = "trailing content after value";
    return false;
  }
  out = std::move(parsed);
  return true;
}

std::string Json::canonical() const {
  switch (type_) {
    case Type::Null: return "null";
    case Type::Bool: return bool_ ? "true" : "false";
    case Type::Int: return std::to_string(int_);
    case Type::Double: {
      // The protocol never signs a non-integer. Reject rather than guess a format.
      if (!std::isfinite(double_)) return "null";
      if (double_ == static_cast<double>(static_cast<std::int64_t>(double_))) {
        return std::to_string(static_cast<std::int64_t>(double_));
      }
      char buffer[40];
      std::snprintf(buffer, sizeof(buffer), "%.17g", double_);
      return buffer;
    }
    case Type::String: return canonicalString(string_);
    case Type::Array: {
      std::string out = "[";
      for (std::size_t i = 0; i < array_.size(); ++i) {
        if (i) out.push_back(',');
        out += array_[i].canonical();
      }
      out.push_back(']');
      return out;
    }
    case Type::Object: {
      // std::map already orders by the key's byte sequence, which is what we want.
      std::string out = "{";
      bool first = true;
      for (const auto& [key, member] : object_) {
        if (!first) out.push_back(',');
        first = false;
        out += canonicalString(key);
        out.push_back(':');
        out += member.canonical();
      }
      out.push_back('}');
      return out;
    }
  }
  return "null";
}

}  // namespace visnyk
