import ExpoModulesCore
import UIKit

/** Plan 381: what iOS needs before launch ends: the refresh task's handler and the notifications' delegate. */
public class TernoLifecycleAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    LifecycleCenter.shared.token(token)
  }

  public func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                          fetchCompletionHandler completion: @escaping (UIBackgroundFetchResult) -> Void) {
    guard application.applicationState != .active, let kind = userInfo["terno"] as? String, kind == "sync" || kind == "mail" else { return completion(.noData) }
    LifecycleCenter.shared.push(kind, completion: completion)
  }

  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    LifecycleCenter.shared.launch()
    return true
  }
}
