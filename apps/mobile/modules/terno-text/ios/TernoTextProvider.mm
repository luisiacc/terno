#import "TernoTextProvider.h"

#import "TernoText.h"

@implementation TernoTextProvider

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::TernoText>(params.jsInvoker);
}

@end
