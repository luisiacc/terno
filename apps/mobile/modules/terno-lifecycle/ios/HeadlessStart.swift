internal import Expo
import React
import UIKit

/**
 * Plan 381 (Neon's review, 1): under the scene life cycle React Native starts when a window scene connects, and iOS
 * connects none when it launches the app in the background (an app refresh, a notification's action). Then the host is
 * started here without a window, so the JS runs (index.ts installs the listeners); a scene that connects later makes its
 * surface on the same host (`createReactHostIfNeeded`), so JS never starts twice.
 */
@MainActor
func startReactHeadless() {
  guard let provider = UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider, let factory = provider.reactNativeFactory else { return }
  // idempotent (`createReactHostIfNeeded`): a host a scene already started is kept (`reactHost` isn't visible to Swift)
  factory.rootViewFactory.initializeReactHost(launchOptions: nil, bundleConfiguration: factory.bundleConfiguration, devMenuConfiguration: factory.devMenuConfiguration ?? RCTDevMenuConfiguration.default())
}
