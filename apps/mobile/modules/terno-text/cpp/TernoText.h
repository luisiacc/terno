#pragma once

#if __has_include(<ReactCodegen/TernoTextSpecJSI.h>)
#include <ReactCodegen/TernoTextSpecJSI.h>
#else
#include <TernoTextSpecJSI.h>
#endif

#include <memory>
#include <string>

namespace facebook::react {

/**
 * Plan 384 §2: the text encodings and word breaks Hermes lacks, from the system. `decoder()` is a host object that holds
 * no runtime, so it can be handed to a worklet runtime (react-native-worklets passes host objects by reference).
 */
class TernoText : public NativeTernoTextCxxSpec<TernoText> {
 public:
  explicit TernoText(std::shared_ptr<CallInvoker> jsInvoker);

  jsi::Object decoder(jsi::Runtime& rt);
  jsi::Array wordBreaks(jsi::Runtime& rt, std::string text, std::string locale);
};

} // namespace facebook::react
