// Plan 384 §2 on Android: java.nio's charsets and android.icu's word BreakIterator through JNI. The JS thread and the
// worklet runtimes' threads call at once: each call holds a ThreadScope (a worklet thread is already in fbjni's, so it
// attaches nothing then), frames its local references, and uses classes and method ids looked up once (framework
// classes, which the boot class loader finds from any thread).
#include "TextPlatform.h"

#include <fbjni/fbjni.h>

#include <mutex>
#include <unordered_map>

namespace terno::text {

namespace jni = facebook::jni;

namespace {

struct Java {
  jclass charset, decoder, action, byteBuffer, object, uLocale, breakIterator;
  jmethodID forName, isSupported, newDecoder, onMalformed, onUnmappable, decodeBuffer, wrap, toString;
  jmethodID forLanguageTag, getWordInstance, setText, next, ruleStatus;
  jobject replace, report;
};

jclass global(JNIEnv* env, const char* name) {
  jclass local = env->FindClass(name);
  auto g = static_cast<jclass>(env->NewGlobalRef(local));
  env->DeleteLocalRef(local);
  return g;
}

const Java& java(JNIEnv* env) {
  static Java j;
  static std::once_flag once;
  std::call_once(once, [env] {
    j.charset = global(env, "java/nio/charset/Charset");
    j.decoder = global(env, "java/nio/charset/CharsetDecoder");
    j.action = global(env, "java/nio/charset/CodingErrorAction");
    j.byteBuffer = global(env, "java/nio/ByteBuffer");
    j.object = global(env, "java/lang/Object");
    j.uLocale = global(env, "android/icu/util/ULocale");
    j.breakIterator = global(env, "android/icu/text/BreakIterator");
    j.forName = env->GetStaticMethodID(j.charset, "forName", "(Ljava/lang/String;)Ljava/nio/charset/Charset;");
    j.isSupported = env->GetStaticMethodID(j.charset, "isSupported", "(Ljava/lang/String;)Z");
    j.newDecoder = env->GetMethodID(j.charset, "newDecoder", "()Ljava/nio/charset/CharsetDecoder;");
    j.onMalformed = env->GetMethodID(j.decoder, "onMalformedInput", "(Ljava/nio/charset/CodingErrorAction;)Ljava/nio/charset/CharsetDecoder;");
    j.onUnmappable = env->GetMethodID(j.decoder, "onUnmappableCharacter", "(Ljava/nio/charset/CodingErrorAction;)Ljava/nio/charset/CharsetDecoder;");
    j.decodeBuffer = env->GetMethodID(j.decoder, "decode", "(Ljava/nio/ByteBuffer;)Ljava/nio/CharBuffer;");
    j.wrap = env->GetStaticMethodID(j.byteBuffer, "wrap", "([B)Ljava/nio/ByteBuffer;");
    j.toString = env->GetMethodID(j.object, "toString", "()Ljava/lang/String;");
    j.forLanguageTag = env->GetStaticMethodID(j.uLocale, "forLanguageTag", "(Ljava/lang/String;)Landroid/icu/util/ULocale;");
    j.getWordInstance = env->GetStaticMethodID(j.breakIterator, "getWordInstance", "(Landroid/icu/util/ULocale;)Landroid/icu/text/BreakIterator;");
    j.setText = env->GetMethodID(j.breakIterator, "setText", "(Ljava/lang/String;)V");
    j.next = env->GetMethodID(j.breakIterator, "next", "()I");
    j.ruleStatus = env->GetMethodID(j.breakIterator, "getRuleStatus", "()I");
    auto field = [&](const char* name) {
      jobject local = env->GetStaticObjectField(j.action, env->GetStaticFieldID(j.action, name, "Ljava/nio/charset/CodingErrorAction;"));
      jobject g = env->NewGlobalRef(local);
      env->DeleteLocalRef(local);
      return g;
    };
    j.replace = field("REPLACE");
    j.report = field("REPORT");
  });
  return j;
}

/** The Encoding Standard's names to Android's charsets (ICU's converters, by the aliases ICU knows; the supersets the standard's decoders are, as on iOS) */
const std::unordered_map<std::string, const char*>& charsets() {
  static const std::unordered_map<std::string, const char*> table = {
      {"ibm866", "IBM866"},          {"iso-8859-2", "ISO-8859-2"},   {"iso-8859-3", "ISO-8859-3"},
      {"iso-8859-4", "ISO-8859-4"},  {"iso-8859-5", "ISO-8859-5"},   {"iso-8859-6", "ISO-8859-6"},
      {"iso-8859-7", "ISO-8859-7"},  {"iso-8859-8", "ISO-8859-8"},   {"iso-8859-8-i", "ISO-8859-8"},
      {"iso-8859-10", "ISO-8859-10"}, {"iso-8859-13", "ISO-8859-13"}, {"iso-8859-14", "ISO-8859-14"},
      {"iso-8859-15", "ISO-8859-15"}, {"iso-8859-16", "ISO-8859-16"}, {"koi8-r", "KOI8-R"},
      {"koi8-u", "KOI8-U"},          {"macintosh", "macintosh"},    {"windows-874", "windows-874"},
      {"windows-1250", "windows-1250"}, {"windows-1251", "windows-1251"}, {"windows-1252", "windows-1252"},
      {"windows-1253", "windows-1253"}, {"windows-1254", "windows-1254"}, {"windows-1255", "windows-1255"},
      {"windows-1256", "windows-1256"}, {"windows-1257", "windows-1257"}, {"windows-1258", "windows-1258"},
      {"x-mac-cyrillic", "x-mac-cyrillic"}, {"gbk", "GB18030"},     {"gb18030", "GB18030"},
      {"big5", "Big5-HKSCS"},        {"euc-jp", "EUC-JP"},           {"iso-2022-jp", "ISO-2022-JP"},
      {"shift_jis", "windows-31j"},  {"euc-kr", "windows-949"},
  };
  return table;
}

/**
 * An exception thrown by the last call (an allocation's OutOfMemoryError among them), cleared and turned into the call's
 * failure; true if there was one. Checked after every call that can throw and before its result goes to another call:
 * JNI allows nothing else while an exception is pending (Astra's review of plan 384, 6).
 */
bool threw(JNIEnv* env) {
  if (!env->ExceptionCheck()) return false;
  env->ExceptionClear();
  return true;
}

/** `s` as a Java string, or null (nothing pending) if it couldn't be made */
jstring string(JNIEnv* env, const char* s) {
  jstring made = env->NewStringUTF(s);
  return threw(env) ? nullptr : made;
}

/** Java's UTF-16 as it is */
std::u16string chars(JNIEnv* env, jstring s) {
  jsize length = env->GetStringLength(s);
  std::u16string out(static_cast<size_t>(length), u'\0');
  env->GetStringRegion(s, 0, length, reinterpret_cast<jchar*>(out.data()));
  return out;
}

/** Local references die with the frame, whatever the call returns; `ok` is false when the frame couldn't be made */
struct Frame {
  JNIEnv* env;
  bool ok;
  explicit Frame(JNIEnv* e, jint capacity) : env(e), ok(e->PushLocalFrame(capacity) == 0) {
    if (!ok) threw(env);
  }
  ~Frame() {
    if (ok) env->PopLocalFrame(nullptr);
  }
};

} // namespace

bool supports(const std::string& name) {
  auto it = charsets().find(name);
  if (it == charsets().end()) return false;
  jni::ThreadScope scope;
  JNIEnv* env = jni::Environment::current();
  const Java& j = java(env);
  Frame frame(env, 4);
  if (!frame.ok) return false;
  jstring charsetName = string(env, it->second);
  if (!charsetName) return false;
  jboolean yes = env->CallStaticBooleanMethod(j.charset, j.isSupported, charsetName);
  return !threw(env) && yes;
}

bool decode(const uint8_t* data, size_t size, const std::string& name, bool fatal, std::u16string& out) {
  auto it = charsets().find(name);
  if (it == charsets().end()) return false;
  if (size == 0) return true;
  jni::ThreadScope scope;
  JNIEnv* env = jni::Environment::current();
  const Java& j = java(env);
  Frame frame(env, 16);
  if (!frame.ok) return false;
  jstring charsetName = string(env, it->second);
  if (!charsetName) return false;
  jobject charset = env->CallStaticObjectMethod(j.charset, j.forName, charsetName);
  if (threw(env) || !charset) return false;
  jobject action = fatal ? j.report : j.replace;
  jobject decoder = env->CallObjectMethod(charset, j.newDecoder);
  if (threw(env) || !decoder) return false;
  env->CallObjectMethod(decoder, j.onMalformed, action);
  if (threw(env)) return false;
  env->CallObjectMethod(decoder, j.onUnmappable, action);
  if (threw(env)) return false;
  jbyteArray bytes = env->NewByteArray(static_cast<jsize>(size));
  // a failed allocation returns null with OutOfMemoryError pending: cleared before anything else
  if (threw(env) || !bytes) return false;
  env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(size), reinterpret_cast<const jbyte*>(data));
  if (threw(env)) return false;
  jobject buffer = env->CallStaticObjectMethod(j.byteBuffer, j.wrap, bytes);
  if (threw(env) || !buffer) return false;
  // REPORT throws CharacterCodingException for the first invalid sequence: fatal's "not valid"
  jobject decoded = env->CallObjectMethod(decoder, j.decodeBuffer, buffer);
  if (threw(env) || !decoded) return false;
  auto text = static_cast<jstring>(env->CallObjectMethod(decoded, j.toString));
  if (threw(env) || !text) return false;
  out += chars(env, text);
  return true;
}

std::vector<int32_t> wordBreaks(const std::u16string& text, const std::string& locale) {
  std::vector<int32_t> out;
  if (text.empty()) return out;
  jni::ThreadScope scope;
  JNIEnv* env = jni::Environment::current();
  const Java& j = java(env);
  Frame frame(env, 8);
  if (!frame.ok) return out;
  jstring tag = string(env, locale.c_str());
  if (!tag) return out;
  jobject loc = env->CallStaticObjectMethod(j.uLocale, j.forLanguageTag, tag);
  if (threw(env) || !loc) return out;
  jobject words = env->CallStaticObjectMethod(j.breakIterator, j.getWordInstance, loc);
  if (threw(env) || !words) return out;
  jstring s = env->NewString(reinterpret_cast<const jchar*>(text.data()), static_cast<jsize>(text.size()));
  if (threw(env) || !s) return out;
  env->CallVoidMethod(words, j.setText, s);
  if (threw(env)) return out;
  // ICU's UBRK_WORD_NONE_LIMIT: a status of 100 or more is a word (letters, numbers, kana, ideographs)
  for (;;) {
    jint end = env->CallIntMethod(words, j.next);
    if (threw(env) || end == -1) break;
    jint status = env->CallIntMethod(words, j.ruleStatus);
    if (threw(env)) break;
    out.push_back(end);
    out.push_back(status >= 100 ? 1 : 0);
  }
  return out;
}

} // namespace terno::text
