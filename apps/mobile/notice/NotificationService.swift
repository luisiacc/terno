import UserNotifications

/**
 * Plan 540 stage 3: an alert from another of the person's devices, given its words on this iPhone before iOS shows it.
 * Whatever can't be opened (another epoch's, a phone not unlocked since it restarted, "Show sender and subject" off) keeps
 * the general words it came with, which are the app's own in the phone's language, and the id it came under: a tap finds its
 * mail by that, and the app's own notice may take its place. It reads the Keychain and nothing else: no network, no mailbox.
 */
final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else { return contentHandler(request.content) }
    let info = content.userInfo
    var target: [String: Any] = ["target": ["to": "inbox", "accountId": NSNull()]]
    if let id = info["id"] as? String {
      target["alert"] = ["id": id]
      if let epoch = info["epoch"] as? Int, let sealed = info["ct"] as? String, let keys = NoticeKeychain.keys,
         let words = SealedNotice.open(sealed, id: id, epoch: epoch, keys: keys) {
        NoticeKeychain.noteShown(id)
        if keys.preview {
          content.title = words.sender
          content.body = words.body(keys)
        }
        // where a tap opens (`notices.ts`), whether or not the words show
        var alert = ["holds": words.holds]
        alert["ref"] = words.ref
        target["alert"] = alert
        content.threadIdentifier = "alert-\(words.holds)"
      }
    }
    let data = (try? JSONSerialization.data(withJSONObject: target)).flatMap { String(data: $0, encoding: .utf8) }
    content.userInfo = ["terno": "alert", "data": data ?? "{}"]
    contentHandler(content)
  }
}
