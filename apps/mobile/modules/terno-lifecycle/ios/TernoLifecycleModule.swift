import ExpoModulesCore
import UserNotifications
import UIKit

/** a notification as JS posts it; `data` is JSON, `code` a verification code's digits for Copy */
struct PostedNotice: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var subtitle: String = ""
  @Field var body: String = ""
  @Field var thread: String = ""
  @Field var category: String = ""
  @Field var data: String = "{}"
  @Field var code: String? = nil
  /** a code's end (ms since 1970): Copy does nothing after it */
  @Field var expiresAt: Double? = nil
  /** plan 475 stage 5: shown at this moment (ms since 1970) rather than now: a calendar alert handed over as the app leaves */
  @Field var at: Double? = nil
  /** no sound and no banner: it replaces one that had them */
  @Field var quiet: Bool = false
}

struct CategoryAction: Record {
  @Field var id: String = ""
  @Field var title: String = ""
}

struct NoticeCategory: Record {
  @Field var id: String = ""
  @Field var actions: [CategoryAction] = []
}

/**
 * Plan 381: the phone's app refresh and local notifications, for JS (`src/host/lifecycle-native.ts`). Every rule is JS's;
 * this only does what iOS asks to be done natively.
 */
public class TernoLifecycleModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TernoLifecycle")

    Events("refresh", "refreshExpired", "response", "phoneToken", "phonePush")

    Function("registerPhone") {
      DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
    }
    Function("pushDone") { (id: String, result: String) in
      LifecycleCenter.shared.completePush(id, result: result == "updated" ? .newData : result == "idle" ? .noData : .failed)
    }

    OnCreate { LifecycleCenter.shared.attach(self) }
    OnDestroy { LifecycleCenter.shared.detach(self) }

    /** JS's listeners are on: what iOS handed over before goes now */
    Function("ready") { LifecycleCenter.shared.ready() }

    AsyncFunction("schedule") { (seconds: Double) in try LifecycleCenter.shared.schedule(after: seconds) }
    Function("cancel") { LifecycleCenter.shared.cancel() }
    Function("refreshDone") { (id: Int, success: Bool) in LifecycleCenter.shared.end(id, success: success) }
    Function("responseDone") { (key: String) in LifecycleCenter.shared.answered(key) }

    AsyncFunction("permission") { () async -> String in
      Self.status(await UNUserNotificationCenter.current().notificationSettings().authorizationStatus)
    }

    AsyncFunction("requestPermission") { () async -> String in
      let center = UNUserNotificationCenter.current()
      _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
      return Self.status(await center.notificationSettings().authorizationStatus)
    }

    /** plan 540 stage 0: whether iOS lets Terno work in the background at all, for the copied details */
    AsyncFunction("backgroundStatus") { () async -> [String: Any] in
      await MainActor.run {
        let refresh: String
        switch UIApplication.shared.backgroundRefreshStatus {
        case .available: refresh = "available"
        case .denied: refresh = "denied"
        case .restricted: refresh = "restricted"
        @unknown default: refresh = "unknown"
        }
        return ["refresh": refresh, "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled]
      }
    }

    // plan 540 stage 3: what the notification extension opens alerts with (none: nothing stays), and the alerts it showed
    AsyncFunction("keepNoticeKeys") { (json: String?) in try NoticeKeychain.keep(json) }
    AsyncFunction("shownNotices") { () -> [String] in NoticeKeychain.shown }

    Function("setCategories") { (categories: [NoticeCategory]) in
      let set = Set(categories.map { c in
        UNNotificationCategory(identifier: c.id, actions: c.actions.map { UNNotificationAction(identifier: $0.id, title: $0.title, options: [.authenticationRequired]) }, intentIdentifiers: [], options: [])
      })
      UNUserNotificationCenter.current().setNotificationCategories(set)
    }

    AsyncFunction("post") { (notice: PostedNotice) async throws in
      let content = UNMutableNotificationContent()
      content.title = notice.title
      content.subtitle = notice.subtitle
      content.body = notice.body
      content.threadIdentifier = notice.thread
      content.categoryIdentifier = notice.category
      if notice.quiet { content.interruptionLevel = .passive } else { content.sound = .default }
      var info: [String: Any] = ["data": notice.data]
      if let code = notice.code, let expiresAt = notice.expiresAt {
        info["code"] = code
        info["expiresAt"] = expiresAt
      }
      content.userInfo = info
      // an instant, whatever the clock or zone does meanwhile; one a moment away still waits its second
      let trigger = notice.at.map { UNTimeIntervalNotificationTrigger(timeInterval: max(1, $0 / 1000 - Date().timeIntervalSince1970), repeats: false) }
      try await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: notice.id, content: content, trigger: trigger))
    }

    Function("remove") { (ids: [String]) in
      let center = UNUserNotificationCenter.current()
      center.removePendingNotificationRequests(withIdentifiers: ids)
      center.removeDeliveredNotifications(withIdentifiers: ids)
    }

    /** plan 475 stage 5: the ids of notifications still waiting for their moment */
    AsyncFunction("pending") { () async -> [String] in
      await UNUserNotificationCenter.current().pendingNotificationRequests().map { $0.identifier }
    }

    Function("removePending") { (ids: [String]) in UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids) }

    AsyncFunction("delivered") { () async -> [[String: String]] in
      await UNUserNotificationCenter.current().deliveredNotifications().map { n in
        ["id": n.request.identifier, "thread": n.request.content.threadIdentifier, "data": n.request.content.userInfo["data"] as? String ?? "{}"]
      }
    }

    AsyncFunction("setBadge") { (count: Int) async throws in
      try await UNUserNotificationCenter.current().setBadgeCount(max(0, count))
    }
  }

  private static func status(_ s: UNAuthorizationStatus) -> String {
    switch s {
    case .authorized, .ephemeral: return "granted"
    case .provisional: return "provisional"
    case .denied: return "denied"
    case .notDetermined: return "notDetermined"
    @unknown default: return "denied"
    }
  }
}
