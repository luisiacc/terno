import BackgroundTasks
import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers
import UserNotifications

/** the app refresh task's identifier, as app.json's BGTaskSchedulerPermittedIdentifiers lists it */
let refreshIdentifier = "dev.terno.mobile.refresh"
/** a response kept for JS (an action that doesn't open the app) is let go after this, whatever JS does */
let responseTimeout: TimeInterval = 25
/** actions JS hasn't said it stored, kept across launches (Astra's review, 9) */
let pendingActionsKey = "dev.terno.lifecycle.pendingActions"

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
  private var pushes: [String: (UIBackgroundFetchResult) -> Void] = [:]
  private var responses: [String: () -> Void] = [:]
  private var queued: [(String, [String: Any])] = []
  private var listening = false
  private weak var module: TernoLifecycleModule?

  /** at launch, before it ends (iOS's rule for both) */
  func launch() {
    // actions an earlier launch let iOS go of before JS stored them come to JS again, with the same keys
    lock.lock()
    for body in Self.pendingActions().values { queued.append(("response", body)) }
    lock.unlock()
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
    // when iOS granted it: JS's time counts from here, not from when the headless start reached it (Astra's review, 6)
    emit("refresh", ["id": id, "at": Date().timeIntervalSince1970 * 1000])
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

  // MARK: silent push (independent of BGTaskScheduler and notification actions)

  // A development-signed Release also gets a sandbox token. Store builds have no embedded profile.
  private func developmentPushProfile() -> Bool {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
          let data = try? Data(contentsOf: url),
          let start = data.range(of: Data("<plist".utf8)),
          let end = data.range(of: Data("</plist>".utf8), in: start.upperBound..<data.endIndex),
          let plist = try? PropertyListSerialization.propertyList(from: data[start.lowerBound..<end.upperBound], format: nil) as? [String: Any],
          let values = plist["Entitlements"] as? [String: Any] else { return false }
    return values["aps-environment"] as? String == "development"
  }

  func token(_ token: Data) {
    let sandbox = developmentPushProfile()
    emit("phoneToken", ["token": token.map { String(format: "%02x", $0) }.joined(), "sandbox": sandbox])
  }

  func push(_ kind: String, completion: @escaping (UIBackgroundFetchResult) -> Void) {
    let id = UUID().uuidString
    lock.lock()
    guard pushes.count < 4 else { lock.unlock(); return completion(.noData) }
    pushes[id] = completion
    lock.unlock()
    DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in self?.completePush(id, result: .failed) }
    emit("phonePush", ["id": id, "kind": kind, "at": Date().timeIntervalSince1970 * 1000])
    wakeJS()
  }

  func completePush(_ id: String, result: UIBackgroundFetchResult) {
    lock.lock()
    let completion = pushes.removeValue(forKey: id)
    queued.removeAll { $0.0 == "phonePush" && $0.1["id"] as? String == id }
    lock.unlock()
    if let completion { DispatchQueue.main.async { completion(result) } }
  }

  // MARK: notifications

  /**
   * In front, JS posts only what the person asked to be told of at that moment (a reminder, a promise come due, the brief:
   * Neon's review, 5), never new mail or a code, which are on the screen: what it posts is shown.
   */
  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
    // plan 540 stage 3: with the app on the screen, new mail is there already, as for the phone's own notices
    completionHandler(notification.request.content.userInfo["terno"] as? String == "alert" ? [] : [.banner, .list, .sound])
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
    // Copy is the pasteboard's, done here: the digits are the notification's own. Never a code past its life (the
    // notification may have stayed on the lock screen; Neon's review, 6), and then JS isn't told: nothing was copied, so
    // the conversation isn't read. On this phone only, gone when the code is (never to Universal Clipboard: Astra's review, 10)
    if action == "copy" {
      guard let code = content.userInfo["code"] as? String, let expires = content.userInfo["expiresAt"] as? Double, Date().timeIntervalSince1970 * 1000 < expires else {
        completionHandler()
        return
      }
      UIPasteboard.general.setItems([[UTType.plainText.identifier: code]], options: [.localOnly: true, .expirationDate: Date(timeIntervalSince1970: expires / 1000)])
    }
    let key = UUID().uuidString
    let body: [String: String] = ["key": key, "id": response.notification.request.identifier, "action": action, "data": content.userInfo["data"] as? String ?? "{}"]
    if action == "open" {
      // the app comes to the front: nothing to hold it awake for
      completionHandler()
    } else {
      // written down before anything else, so an action iOS lets go of (the 25 s, the app ended) is done at the next
      // launch (Astra's review, 9); kept until JS has stored what it did (iOS may suspend the app once it's called)
      Self.keepAction(key, body)
      lock.lock()
      responses[key] = completionHandler
      lock.unlock()
      DispatchQueue.main.asyncAfter(deadline: .now() + responseTimeout) { [weak self] in self?.letGo(key) }
    }
    emit("response", body)
    wakeJS()
  }

  /** JS stored what the action did: it's done, here and at every later launch */
  func answered(_ key: String) {
    Self.dropAction(key)
    letGo(key)
  }

  /** iOS may suspend the app again (the action stays written down until JS says it's stored) */
  private func letGo(_ key: String) {
    lock.lock()
    let done = responses.removeValue(forKey: key)
    lock.unlock()
    if let done { DispatchQueue.main.async { done() } }
  }

  // MARK: actions kept across launches (a small list in the app's own defaults)

  private static let defaultsLock = NSLock()

  private static func pendingActions() -> [String: [String: String]] {
    defaultsLock.lock()
    defer { defaultsLock.unlock() }
    return UserDefaults.standard.dictionary(forKey: pendingActionsKey) as? [String: [String: String]] ?? [:]
  }

  private static func keepAction(_ key: String, _ body: [String: String]) {
    defaultsLock.lock()
    defer { defaultsLock.unlock() }
    var all = UserDefaults.standard.dictionary(forKey: pendingActionsKey) as? [String: [String: String]] ?? [:]
    all[key] = body
    UserDefaults.standard.set(all, forKey: pendingActionsKey)
  }

  private static func dropAction(_ key: String) {
    defaultsLock.lock()
    defer { defaultsLock.unlock() }
    var all = UserDefaults.standard.dictionary(forKey: pendingActionsKey) as? [String: [String: String]] ?? [:]
    guard all.removeValue(forKey: key) != nil else { return }
    UserDefaults.standard.set(all, forKey: pendingActionsKey)
  }
}
