#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * Plan 502: React Native's host started without a window, in Objective-C because Swift can't: a Release build has no dev
 * menu, so `[RCTDevMenuConfiguration defaultConfiguration]` returns nil there though its header promises a value, and
 * Swift ends the app at the first nil it was promised wouldn't come. Objective-C hands it on, as React Native's own
 * start with a window does.
 */
@interface TernoHeadlessHost : NSObject

/** `factory` is the app delegate's RCTReactNativeFactory. A host already started is kept. Main thread only. */
+ (void)startWithFactory:(NSObject *)factory;

@end

NS_ASSUME_NONNULL_END
