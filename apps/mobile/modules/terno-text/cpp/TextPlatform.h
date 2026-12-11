#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

/**
 * Plan 384 §2: the system's side of terno-text, one file a platform (TextApple.cpp: CoreFoundation; TextAndroid.cpp:
 * java.nio and android.icu through JNI). Safe from any thread: the JS thread and the incoming worker's runtimes call
 * at once. Names are the Encoding Standard's (`src/host/encodings.ts` resolves a label to one).
 */
namespace terno::text {

/** whether this system can decode the Encoding Standard's `name` */
bool supports(const std::string& name);

/**
 * `data` decoded as `name` into `out` (UTF-16). An invalid sequence becomes U+FFFD, or, when `fatal`, the call returns
 * false; false too for a name the system can't decode.
 */
bool decode(const uint8_t* data, size_t size, const std::string& name, bool fatal, std::u16string& out);

/** `text`'s word segments in `locale`: each one's end (UTF-16 units) then 1 if it's word-like (letters, digits), else 0 */
std::vector<int32_t> wordBreaks(const std::u16string& text, const std::string& locale);

} // namespace terno::text
