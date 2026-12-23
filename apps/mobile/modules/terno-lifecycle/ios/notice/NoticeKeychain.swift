import Foundation
import Security

/**
 * Plan 540 stage 3: the Keychain group the app and its notification extension share, and all it holds: the key that opens
 * notices (the app writes it) and the ids of alerts shown here (the extension writes them, so the app never says the same
 * mail again). This device's only, readable once it was unlocked after a restart: an alert comes on the lock screen.
 */
enum NoticeKeychain {
  private static let service = "dev.terno.notice"
  private static let shownMax = 100
  private static let lock = NSLock()

  /** written in full in both Info.plists, the team's prefix filled in by the build */
  private static var group: String? { Bundle.main.object(forInfoDictionaryKey: "TernoNoticeGroup") as? String }

  static var keys: SealedNotice.Keys? {
    get { read("keys").flatMap { try? JSONDecoder().decode(SealedNotice.Keys.self, from: $0) } }
  }

  /** the keys as JS gives them; nil: this iPhone wants no alerts, so nothing stays */
  static func keep(_ json: String?) throws {
    guard let json else {
      try remove("keys")
      return try remove("shown")
    }
    try write("keys", Data(json.utf8))
  }

  static var shown: [String] {
    read("shown").flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? []
  }

  /** newest last, the oldest let go */
  static func noteShown(_ id: String) {
    lock.lock()
    defer { lock.unlock() }
    let ids = shown.filter { $0 != id } + [id]
    guard let data = try? JSONEncoder().encode(Array(ids.suffix(shownMax))) else { return }
    try? write("shown", data)
  }

  private static func item(_ account: String) throws -> [CFString: Any] {
    guard let group else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(errSecMissingEntitlement)) }
    return [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account, kSecAttrAccessGroup: group]
  }

  private static func read(_ account: String) -> Data? {
    guard var query = try? item(account) else { return nil }
    query[kSecReturnData] = true
    var found: CFTypeRef?
    return SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess ? found as? Data : nil
  }

  private static func write(_ account: String, _ data: Data) throws {
    let query = try item(account)
    let value: [CFString: Any] = [kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
    var status = SecItemUpdate(query as CFDictionary, value as CFDictionary)
    if status == errSecItemNotFound { status = SecItemAdd(query.merging(value) { $1 } as CFDictionary, nil) }
    try check(status)
  }

  private static func remove(_ account: String) throws {
    let status = SecItemDelete(try item(account) as CFDictionary)
    if status != errSecItemNotFound { try check(status) }
  }

  private static func check(_ status: OSStatus) throws {
    if status != errSecSuccess { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
  }
}
