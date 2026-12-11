// Plan 384 §2 on iOS: CoreFoundation's converters and tokenizer. Every call makes its own objects, so any thread may call.
#include "TextPlatform.h"

#include <CoreFoundation/CoreFoundation.h>

#include <deque>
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
 * for one byte. Only for invalid input, and never ISO-2022-JP's, which keeps its shifts (`iso2022jp`).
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

/**
 * ISO-2022-JP as the Encoding Standard decodes it (Astra's review of plan 384, 5): CoreFoundation's converter takes bytes
 * no state allows (`日本` then 0xFF gave `日本ÿ`), so the states, escapes and errors are the standard's, here, and
 * CoreFoundation only looks up JIS X 0208's pairs, a run of them at a time. An error is U+FFFD, or false when `fatal`.
 * Where the standard and the desktop's decoder (Node's ICU) part, at an escape cut off by the end, this follows the
 * desktop: the cut escape is one error, its bytes not read again.
 */
bool iso2022jp(const uint8_t* data, size_t size, bool fatal, std::u16string& out) {
  enum State { Ascii, Roman, Katakana, Lead, Trail, EscapeStart, Escape };
  constexpr int End = -1;
  State state = Ascii, output = Ascii;
  int lead = 0;
  bool flag = false; // an escape just switched states, with nothing decoded since
  std::deque<int> again; // bytes an unrecognised escape gives back, read before the rest
  std::string pairs; // JIS X 0208 pairs waiting for one lookup
  size_t at = 0;

  // JIS X 0208's pairs as Shift_JIS's bytes, looked up in code page 932: the standard's ISO-2022-JP and Shift_JIS share one
  // table (its jis0208 index, NEC's and IBM's rows too), which CoreFoundation's own ISO-2022-JP lacks in part. Apple's
  // code page 932 also fills rows the index leaves empty (9–12, 14, 15, 85–88, 93, 94) and row 13's last cell: those
  // stay errors, as on the desktop.
  auto lookUp = [&](const std::string& run) -> bool {
    std::string sjis;
    for (size_t i = 0; i + 1 < run.size(); i += 2) {
      int j1 = static_cast<uint8_t>(run[i]), j2 = static_cast<uint8_t>(run[i + 1]);
      if ((j1 >= 0x29 && j1 <= 0x2f && j1 != 0x2d) || (j1 >= 0x75 && j1 <= 0x78) || j1 >= 0x7d || (j1 == 0x2d && j2 == 0x7e)) return false;
      sjis += static_cast<char>(((j1 + 1) >> 1) + (j1 <= 0x5e ? 0x70 : 0xb0));
      sjis += static_cast<char>(j1 & 1 ? j2 + (j2 >= 0x60 ? 0x20 : 0x1f) : j2 + 0x7e);
    }
    std::u16string got;
    if (!exact(reinterpret_cast<const uint8_t*>(sjis.data()), sjis.size(), kCFStringEncodingDOSJapanese, got) || got.size() != run.size() / 2) return false;
    out += got;
    return true;
  };
  // the waiting pairs, as one lookup, else pair by pair (a pair the table lacks is an error)
  auto flush = [&]() -> bool {
    if (pairs.empty()) return true;
    std::string run;
    run.swap(pairs);
    if (lookUp(run)) return true;
    for (size_t i = 0; i < run.size(); i += 2) {
      if (lookUp(run.substr(i, 2))) continue;
      if (fatal) return false;
      out += u'\uFFFD';
    }
    return true;
  };
  auto emit = [&](char16_t c) -> bool {
    if (!flush()) return false;
    out += c;
    return true;
  };
  auto error = [&]() -> bool {
    if (fatal || !flush()) return false;
    out += u'\uFFFD';
    return true;
  };

  for (;;) {
    int byte;
    if (!again.empty()) {
      byte = again.front();
      again.pop_front();
    } else {
      byte = at < size ? data[at++] : End;
    }
    switch (state) {
      case Ascii:
      case Roman:
        if (byte == 0x1b) {
          state = EscapeStart;
        } else if (byte == End) {
          return flush();
        } else if (byte <= 0x7f && byte != 0x0e && byte != 0x0f) {
          flag = false;
          char16_t c = static_cast<char16_t>(byte);
          if (state == Roman && byte == 0x5c) c = u'\u00A5';
          if (state == Roman && byte == 0x7e) c = u'\u203E';
          if (!emit(c)) return false;
        } else {
          flag = false;
          if (!error()) return false;
        }
        break;
      case Katakana:
        if (byte == 0x1b) {
          state = EscapeStart;
        } else if (byte == End) {
          return flush();
        } else if (byte >= 0x21 && byte <= 0x5f) {
          flag = false;
          if (!emit(static_cast<char16_t>(0xff61 - 0x21 + byte))) return false;
        } else {
          flag = false;
          if (!error()) return false;
        }
        break;
      case Lead:
        if (byte == 0x1b) {
          state = EscapeStart;
        } else if (byte == End) {
          return flush();
        } else if (byte >= 0x21 && byte <= 0x7e) {
          flag = false;
          lead = byte;
          state = Trail;
        } else {
          flag = false;
          if (!error()) return false;
        }
        break;
      case Trail:
        if (byte == 0x1b) {
          state = EscapeStart;
          if (!error()) return false;
        } else if (byte >= 0x21 && byte <= 0x7e) {
          state = Lead;
          pairs += static_cast<char>(lead);
          pairs += static_cast<char>(byte);
        } else {
          // the end too: an error, and the end, read again, finishes
          state = Lead;
          if (!error()) return false;
        }
        break;
      case EscapeStart:
        if (byte == 0x24 || byte == 0x28) {
          lead = byte;
          state = Escape;
        } else {
          if (byte != End) again.push_front(byte);
          flag = false;
          state = output;
          if (!error()) return false;
        }
        break;
      case Escape: {
        int first = lead;
        lead = 0;
        bool known = true;
        State next = Ascii;
        if (first == 0x28 && byte == 0x42) next = Ascii;
        else if (first == 0x28 && byte == 0x4a) next = Roman;
        else if (first == 0x28 && byte == 0x49) next = Katakana;
        else if (first == 0x24 && (byte == 0x40 || byte == 0x42)) next = Lead;
        else known = false;
        if (known) {
          state = output = next;
          bool twice = flag; // two escapes with nothing between them
          flag = true;
          if (twice && !error()) return false;
        } else {
          if (byte != End) {
            again.push_front(byte);
            again.push_front(first);
          }
          flag = false;
          state = output;
          if (!error()) return false;
        }
        break;
      }
    }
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
  if (name == "iso-2022-jp") return iso2022jp(data, size, fatal, out);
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
