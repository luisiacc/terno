#include "TernoText.h"

#include "TextPlatform.h"

#include <vector>

namespace facebook::react {

namespace {

/** UTF-16 to UTF-8 for jsi (it takes no UTF-16); a lone surrogate becomes U+FFFD */
std::string toUtf8(const std::u16string& s) {
  std::string out;
  out.reserve(s.size());
  for (size_t i = 0; i < s.size(); i++) {
    uint32_t c = s[i];
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.size() && s[i + 1] >= 0xDC00 && s[i + 1] <= 0xDFFF) {
      c = 0x10000 + ((c - 0xD800) << 10) + (s[i + 1] - 0xDC00);
      i++;
    } else if (c >= 0xD800 && c <= 0xDFFF) {
      c = 0xFFFD;
    }
    if (c < 0x80) {
      out += static_cast<char>(c);
    } else if (c < 0x800) {
      out += static_cast<char>(0xC0 | (c >> 6));
      out += static_cast<char>(0x80 | (c & 0x3F));
    } else if (c < 0x10000) {
      out += static_cast<char>(0xE0 | (c >> 12));
      out += static_cast<char>(0x80 | ((c >> 6) & 0x3F));
      out += static_cast<char>(0x80 | (c & 0x3F));
    } else {
      out += static_cast<char>(0xF0 | (c >> 18));
      out += static_cast<char>(0x80 | ((c >> 12) & 0x3F));
      out += static_cast<char>(0x80 | ((c >> 6) & 0x3F));
      out += static_cast<char>(0x80 | (c & 0x3F));
    }
  }
  return out;
}

/** UTF-8 (what jsi gives) to UTF-16; ill-formed bytes can't come from a JS string */
std::u16string toUtf16(const std::string& s) {
  std::u16string out;
  out.reserve(s.size());
  for (size_t i = 0; i < s.size();) {
    auto b = static_cast<uint8_t>(s[i]);
    uint32_t c;
    size_t n;
    if (b < 0x80) { c = b; n = 1; }
    else if ((b >> 5) == 0x6) { c = b & 0x1F; n = 2; }
    else if ((b >> 4) == 0xE) { c = b & 0x0F; n = 3; }
    else { c = b & 0x07; n = 4; }
    for (size_t k = 1; k < n && i + k < s.size(); k++) c = (c << 6) | (static_cast<uint8_t>(s[i + k]) & 0x3F);
    i += n;
    if (c >= 0x10000) {
      c -= 0x10000;
      out += static_cast<char16_t>(0xD800 + (c >> 10));
      out += static_cast<char16_t>(0xDC00 + (c & 0x3FF));
    } else {
      out += static_cast<char16_t>(c);
    }
  }
  return out;
}

/**
 * The decoder: `decode(bytes, name, fatal)` and `supports(name)`. Holds no runtime: each function is made in the
 * runtime that asks for it. Any other name is undefined (worklets probes host objects for its own).
 */
class Decoder : public jsi::HostObject {
 public:
  jsi::Value get(jsi::Runtime& rt, const jsi::PropNameID& prop) override {
    auto name = prop.utf8(rt);
    if (name == "decode") {
      return jsi::Function::createFromHostFunction(rt, prop, 3, [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
        if (count < 3 || !args[0].isObject() || !args[1].isString()) throw jsi::JSError(rt, "decode(bytes, name, fatal)");
        auto bytes = args[0].getObject(rt);
        if (!bytes.isUint8Array(rt)) throw jsi::JSError(rt, "decode: bytes must be a Uint8Array");
        auto view = bytes.getUint8Array(rt);
        auto buffer = view.buffer(rt);
        size_t capacity = buffer.size(rt), offset = view.byteOffset(rt), size = view.byteLength(rt);
        if (offset > capacity || size > capacity - offset) throw jsi::JSError(rt, "decode: a view outside its buffer");
        const uint8_t* data = size ? buffer.data(rt) + offset : nullptr;
        std::u16string out;
        if (!terno::text::decode(data, size, args[1].getString(rt).utf8(rt), args[2].getBool(), out)) return jsi::Value::null();
        return jsi::String::createFromUtf8(rt, toUtf8(out));
      });
    }
    if (name == "supports") {
      return jsi::Function::createFromHostFunction(rt, prop, 1, [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
        return count > 0 && args[0].isString() && terno::text::supports(args[0].getString(rt).utf8(rt));
      });
    }
    return jsi::Value::undefined();
  }

  std::vector<jsi::PropNameID> getPropertyNames(jsi::Runtime& rt) override {
    return jsi::PropNameID::names(rt, "decode", "supports");
  }
};

} // namespace

TernoText::TernoText(std::shared_ptr<CallInvoker> jsInvoker) : NativeTernoTextCxxSpec(std::move(jsInvoker)) {}

jsi::Object TernoText::decoder(jsi::Runtime& rt) {
  return jsi::Object::createFromHostObject(rt, std::make_shared<Decoder>());
}

jsi::Array TernoText::wordBreaks(jsi::Runtime& rt, std::string text, std::string locale) {
  auto breaks = terno::text::wordBreaks(toUtf16(text), locale);
  jsi::Array out(rt, breaks.size());
  for (size_t i = 0; i < breaks.size(); i++) out.setValueAtIndex(rt, i, static_cast<double>(breaks[i]));
  return out;
}

} // namespace facebook::react
