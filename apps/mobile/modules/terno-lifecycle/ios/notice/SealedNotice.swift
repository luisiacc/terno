import CryptoKit
import Foundation

/**
 * Plan 540 stage 3: another of the person's devices' notice, opened on this iPhone (`packages/sync/src/notice.ts`, held to
 * the same vectors by `src/host/sealed-notice.test.ts`). Foundation and CryptoKit only: the notification extension is
 * built from this file too.
 */
enum SealedNotice {
  /** what the app keeps for the extension: the key that opens notices, and nothing that opens anything else */
  struct Keys: Codable {
    let install: String
    let epoch: Int
    /** K_notice, base64url */
    let key: String
    let preview: Bool
    /** "(no subject)", as the app says it */
    let noSubject: String
  }

  struct Words: Codable {
    let sender: String
    let subject: String
    let holds: String
    let ref: String?

    /** the line under the sender, never empty */
    func body(_ keys: Keys) -> String { subject.isEmpty ? keys.noSubject : subject }
  }

  /** null for anything that isn't this iPhone's, this epoch's and this notice's */
  static func open(_ sealed: String, id: String, epoch: Int, keys: Keys) -> Words? {
    guard epoch == keys.epoch, let key = bytes(keys.key), key.count == 32, let box = bytes(sealed).flatMap({ try? AES.GCM.SealedBox(combined: $0) }) else { return nil }
    let ad = frame(["terno/share/v1", "notice", keys.install, String(epoch), id])
    guard let padded = try? AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: ad), let plain = unpad(padded) else { return nil }
    return try? JSONDecoder().decode(Words.self, from: plain)
  }

  /** each part after its length, 4 bytes, big-endian */
  private static func frame(_ parts: [String]) -> Data {
    parts.reduce(into: Data()) { out, part in
      let text = Data(part.utf8)
      withUnsafeBytes(of: UInt32(text.count).bigEndian) { out.append(contentsOf: $0) }
      out.append(text)
    }
  }

  private static func unpad(_ padded: Data) -> Data? {
    let all = [UInt8](padded)
    guard all.count >= 4 else { return nil }
    let length = all[0..<4].reduce(0) { $0 << 8 | Int($1) }
    guard 4 + length <= all.count, all[(4 + length)...].allSatisfy({ $0 == 0 }) else { return nil }
    return Data(all[4..<(4 + length)])
  }

  private static func bytes(_ base64url: String) -> Data? {
    let text = base64url.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    return Data(base64Encoded: text + String(repeating: "=", count: (4 - text.count % 4) % 4))
  }
}
