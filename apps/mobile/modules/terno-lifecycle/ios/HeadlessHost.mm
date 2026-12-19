#import "HeadlessHost.h"

#import <Expo/RCTAppDelegateUmbrella.h>
#import <React/RCTDevMenu.h>

@implementation TernoHeadlessHost

+ (void)startWithFactory:(NSObject *)object
{
  if (![object isKindOfClass:[RCTReactNativeFactory class]]) {
    return;
  }
  RCTReactNativeFactory *factory = (RCTReactNativeFactory *)object;
  [factory.rootViewFactory initializeReactHostWithLaunchOptions:nil
                                            bundleConfiguration:factory.bundleConfiguration
                                           devMenuConfiguration:factory.devMenuConfiguration ?: [RCTDevMenuConfiguration defaultConfiguration]];
}

@end
