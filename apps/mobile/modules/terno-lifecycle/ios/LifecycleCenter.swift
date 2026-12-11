import BackgroundTasks
import ExpoModulesCore
import UIKit
import UserNotifications

/** the app refresh task's identifier, as app.json's BGTaskSchedulerPermittedIdentifiers lists it */
let refreshIdentifier = "dev.terno.mobile.refresh"
/** a response kept for JS (an action that doesn't open the app) is let go after this, whatever JS does */
let responseTimeout: TimeInterval = 25

/**
 * Plan 381: the state iOS hands the app before (or without) JS: the refresh task it's running and the notification
 * responses not yet answered. It decides nothing: JS is told, and says when each is done. What comes before JS listens is
 * kept and told once it says it's ready (a cold background launch, a tap that launched the app).
 */
final class LifecycleCenter: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
  static let shared = LifecycleCenter()

  private let lock = NSLock()
  private var task: BGAppRefreshTask?
  private var taskId = 0
  private var responses: [String: () -> Void] = [:]
  private var queued: [(String, [String: Any])] = []
  private var listening = false
  private weak var module: TernoLifecycleModule?

  /** at launch, before it ends (iOS's rule for both) */
  func launch() {
    UNUserNotificationCenter.current().delegate = self
    BGTaskScheduler.shared.register(forTaskWithIdentifier: refreshIdentifier, using: nil) { [weak self] task in
      guard let self, let refresh = task as? BGAppRefreshTask else {
        task.setTaskCompleted(success: false)
        return
      }
      self.began(refresh)
    }
  }

  func attach(_ module: TernoLifecycleModule) {
    lock.lock()
    self.module = module
    listening = false
    lock.unlock()
  }

  func detach(_ module: TernoLifecycleModule) {
    lock.lock()
    if self.module === module {
      self.module = nil
      listening = false
    }
    lock.unlock()
  }

  /** JS listens: what came before goes now, in order */
  func ready() {
    lock.lock()
    listening = true
    let pending = queued
    queued = []
    let target = module
    lock.unlock()
    for (name, body) in pending { target?.sendEvent(name, body) }
  }

  private func emit(_ name: String, _ body: [String: Any]) {
    lock.lock()
    guard listening, let target = module else {
      queued.append((name, body))
      lock.unlock()
      return
    }
    lock.unlock()
    target.sendEvent(name, body)
  }

  /** a background launch connects no scene, so nothing started the JS: it starts without a window (HeadlessStart) */
  private func wakeJS() {
    DispatchQueue.main.async { startReactHeadless() }
  }

  // MARK: the app refresh

  private func began(_ refresh: BGAppRefreshTask) {
    lock.lock()
    let earlier = task
    taskId += 1
    let id = taskId
    task = refresh
    lock.unlock()
    earlier?.setTaskCompleted(success: false)
    // iOS's time is up: ended here at once, never waiting on JS
    refresh.expirationHandler = { [weak self] in self?.end(id, success: false, expired: true) }
    emit("refresh", ["id": id])
    wakeJS()
  }

  /** once, whichever comes first: JS's word or the expiry */
  func end(_ id: Int, success: Bool, expired: Bool = false) {
    lock.lock()
    guard taskId == id, let running = task else {
      lock.unlock()
      return
    }
    task = nil
    lock.unlock()
    running.setTaskCompleted(success: success)
    if expired { emit("refreshExpired", ["id": id]) }
  }

  func schedule(after seconds: Double) throws {
    let request = BGAppRefreshTaskRequest(identifier: refreshIdentifier)
    request.earliestBeginDate = Date(timeIntervalSinceNow: max(0, seconds))
    try BGTaskScheduler.shared.submit(request)
  }

  func cancel() {
    BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: refreshIdentifier)
  }

  // MARK: notifications

  /**
   * In front, JS posts only what the person asked to be told of at that moment (a reminder, a promise come due, the brief:
   * Neon's review, 5), never new mail or a code, which are on the screen: what it posts is shown.
   */
  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
    completionHandler([.banner, .list, .sound])
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
    let content = response.notification.request.content
    let action: String
    switch response.actionIdentifier {
    case UNNotificationDefaultActionIdentifier: action = "open"
    case UNNotificationDismissActionIdentifier:
      completionHandler()
      return
    default: action = response.actionIdentifier
    }
    // Copy is the pasteboard's, done here: the digits are the notification's own
    // (never a code past its life: the notification may have stayed on the lock screen; Neon's review, 6)
    if action == "copy", let code = content.userInfo["code"] as? String, let expires = content.userInfo["expiresAt"] as? Double, Date().timeIntervalSince1970 * 1000 < expires {
      UIPasteboard.general.string = code
    }
    let key = UUID().uuidString
    let body: [String: Any] = ["key": key, "id": response.notification.request.identifier, "action": action, "data": content.userInfo["data"] as? String ?? "{}"]
    if action == "open" {
      // the app comes to the front: nothing to hold it awake for
      completionHandler()
    } else {
      // kept until JS has stored what it did (iOS may suspend the app once it's called), at most responseTimeout
      lock.lock()
      responses[key] = completionHandler
      lock.unlock()
      DispatchQueue.main.asyncAfter(deadline: .now() + responseTimeout) { [weak self] in self?.answered(key) }
    }
    emit("response", body)
    wakeJS()
  }

  func answered(_ key: String) {
    lock.lock()
    let done = responses.removeValue(forKey: key)
    lock.unlock()
    if let done { DispatchQueue.main.async { done() } }
  }
}
