// Plan 384 §2 on iOS: CoreFoundation's converters and tokenizer. Every call makes its own objects, so any thread may call.
#include "TextPlatform.h"

#include <CoreFoundation/CoreFoundation.h>

#include <unordered_map>

namespace terno::text {

namespace {

/**
 * The Encoding Standard's names to CoreFoundation's encodings: for Shift_JIS, EUC-KR and Big5 the superset the standard's
 * decoders are (code pages 932 and 949, Big5-HKSCS); for GBK, GB18030, which the standard's GBK decoder is.
 */
const std::unordered_map<std::string, CFStringEncoding>& encodings() {
  static const std::unordered_map<std::string, CFStringEncoding> table = {
      {"ibm866", kCFStringEncodingDOSRussian},
      {"iso-8859-2", kCFStringEncodingISOLatin2},
      {"iso-8859-3", kCFStringEncodingISOLatin3},
      {"iso-8859-4", kCFStringEncodingISOLatin4},
      {"iso-8859-5", kCFStringEncodingISOLatinCyrillic},
      {"iso-8859-6", kCFStringEncodingISOLatinArabic},
      {"iso-8859-7", kCFStringEncodingISOLatinGreek},
      {"iso-8859-8", kCFStringEncodingISOLatinHebrew},
      {"iso-8859-8-i", kCFStringEncodingISOLatinHebrew},
      {"iso-8859-10", kCFStringEncodingISOLatin6},
      {"iso-8859-13", kCFStringEncodingISOLatin7},
      {"iso-8859-14", kCFStringEncodingISOLatin8},
      {"iso-8859-15", kCFStringEncodingISOLatin9},
      {"iso-8859-16", kCFStringEncodingISOLatin10},
      {"koi8-r", kCFStringEncodingKOI8_R},
      {"koi8-u", kCFStringEncodingKOI8_U},
      {"macintosh", kCFStringEncodingMacRoman},
      {"windows-874", kCFStringEncodingDOSThai},
      {"windows-1250", kCFStringEncodingWindowsLatin2},
      {"windows-1251", kCFStringEncodingWindowsCyrillic},
      {"windows-1252", kCFStringEncodingWindowsLatin1},
      {"windows-1253", kCFStringEncodingWindowsGreek},
      {"windows-1254", kCFStringEncodingWindowsLatin5},
      {"windows-1255", kCFStringEncodingWindowsHebrew},
      {"windows-1256", kCFStringEncodingWindowsArabic},
      {"windows-1257", kCFStringEncodingWindowsBalticRim},
      {"windows-1258", kCFStringEncodingWindowsVietnamese},
      {"x-mac-cyrillic", kCFStringEncodingMacCyrillic},
      {"gbk", kCFStringEncodingGB_18030_2000},
      {"gb18030", kCFStringEncodingGB_18030_2000},
      {"big5", kCFStringEncodingBig5_HKSCS_1999},
      {"euc-jp", kCFStringEncodingEUC_JP},
      {"iso-2022-jp", kCFStringEncodingISO_2022_JP},
      {"shift_jis", kCFStringEncodingDOSJapanese},
      {"euc-kr", kCFStringEncodingDOSKorean},
  };
  return table;
}

/** the bytes converted exactly, or false if any of them isn't valid */
bool exact(const uint8_t* data, size_t size, CFStringEncoding encoding, std::u16string& out) {
  if (size == 0) return true;
  CFStringRef s = CFStringCreateWithBytes(kCFAllocatorDefault, data, static_cast<CFIndex>(size), encoding, false);
  if (!s) return false;
  CFIndex length = CFStringGetLength(s);
  size_t at = out.size();
  out.resize(at + static_cast<size_t>(length));
  CFStringGetCharacters(s, CFRangeMake(0, length), reinterpret_cast<UniChar*>(out.data() + at));
  CFRelease(s);
  return true;
}

/**
 * A line that doesn't convert, a character at a time: the shortest run of one to four bytes that converts, else U+FFFD
 * for one byte. Only for invalid input; a stateful encoding (ISO-2022-JP) loses its shifts within such a line.
 */
void lossy(const uint8_t* data, size_t size, CFStringEncoding encoding, std::u16string& out) {
  for (size_t i = 0; i < size;) {
    size_t taken = 0;
    for (size_t n = 1; n <= 4 && i + n <= size; n++) {
      if (exact(data + i, n, encoding, out)) {
        taken = n;
        break;
      }
    }
    if (taken == 0) {
      out += u'�';
      taken = 1;
    }
    i += taken;
  }
}

} // namespace

bool supports(const std::string& name) {
  auto it = encodings().find(name);
  return it != encodings().end() && CFStringIsEncodingAvailable(it->second);
}

bool decode(const uint8_t* data, size_t size, const std::string& name, bool fatal, std::u16string& out) {
  auto it = encodings().find(name);
  if (it == encodings().end()) return false;
  if (exact(data, size, it->second, out)) return true;
  if (fatal) return false;
  out.clear();
  // line by line (a line feed is itself in every encoding here), so only a bad line goes a character at a time
  for (size_t start = 0; start < size;) {
    size_t end = start;
    while (end < size && data[end] != '\n') end++;
    if (end < size) end++;
    if (!exact(data + start, end - start, it->second, out)) lossy(data + start, end - start, it->second, out);
    start = end;
  }
  return true;
}

std::vector<int32_t> wordBreaks(const std::u16string& text, const std::string& locale) {
  std::vector<int32_t> out;
  auto length = static_cast<CFIndex>(text.size());
  if (length == 0) return out;
  CFStringRef s = CFStringCreateWithCharactersNoCopy(kCFAllocatorDefault, reinterpret_cast<const UniChar*>(text.data()), length, kCFAllocatorNull);
  CFStringRef id = CFStringCreateWithCString(kCFAllocatorDefault, locale.c_str(), kCFStringEncodingUTF8);
  CFLocaleRef loc = CFLocaleCreate(kCFAllocatorDefault, id);
  CFStringTokenizerRef tokens = CFStringTokenizerCreate(kCFAllocatorDefault, s, CFRangeMake(0, length), kCFStringTokenizerUnitWordBoundary, loc);
  CFCharacterSetRef letters = CFCharacterSetGetPredefined(kCFCharacterSetAlphaNumeric);
  auto wordLike = [&](CFIndex from, CFIndex to) {
    for (CFIndex i = from; i < to; i++) {
      UTF32Char c = text[static_cast<size_t>(i)];
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < to) {
        c = 0x10000 + ((c - 0xD800) << 10) + (text[static_cast<size_t>(i + 1)] - 0xDC00);
        i++;
      }
      if (CFCharacterSetIsLongCharacterMember(letters, c)) return true;
    }
    return false;
  };
  CFIndex last = 0;
  while (CFStringTokenizerAdvanceToNextToken(tokens) != kCFStringTokenizerTokenNone) {
    CFRange r = CFStringTokenizerGetCurrentTokenRange(tokens);
    // what the tokenizer skips (spaces, punctuation) is a segment of its own, as ICU's
    if (r.location > last) {
      out.push_back(static_cast<int32_t>(r.location));
      out.push_back(wordLike(last, r.location) ? 1 : 0);
    }
    CFIndex end = r.location + r.length;
    out.push_back(static_cast<int32_t>(end));
    out.push_back(wordLike(r.location, end) ? 1 : 0);
    last = end;
  }
  if (last < length) {
    out.push_back(static_cast<int32_t>(length));
    out.push_back(wordLike(last, length) ? 1 : 0);
  }
  CFRelease(tokens);
  CFRelease(loc);
  CFRelease(id);
  CFRelease(s);
  return out;
}

} // namespace terno::text
