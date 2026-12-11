import ExpoModulesCore

/** Plan 381: what iOS needs before launch ends: the refresh task's handler and the notifications' delegate. */
public class TernoLifecycleAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    LifecycleCenter.shared.launch()
    return true
  }
}
