// Plan 445: drives MailSocketCore's resolve and openPinned (Network.framework, which macOS runs too) against an HTTPS
// fixture whose certificate names example.com, for src/host/icon-socket-apple.test.ts. Arguments: the fixture's CA, its
// port, and a closed port. One line per case.
import Foundation
import Security
let a = CommandLine.arguments
let pem = String(data: try! Data(contentsOf: URL(fileURLWithPath: a[1])), encoding: .utf8)!.components(separatedBy: "-----")[2].replacingOccurrences(of: "\n", with: "")
let ca = SecCertificateCreateWithData(nil, Data(base64Encoded: pem)! as CFData)!
let port = Int(a[2])!
let core = MailSocketCore(anchors: [ca])
func code(_ e: Error) -> String { (e as? MailSocketFailure)?.code ?? "\(e)" }
func get(_ c: MailSocketCore, _ address: String, _ name: String) async -> String {
  do {
    let id = try await c.openPinned(address: address, port: port, serverName: name, timeout: 5)
    try await c.write(id: id, data: Data("GET /hello HTTP/1.1\r\nhost: \(name)\r\nconnection: close\r\n\r\n".utf8))
    var text = ""
    while let d = try await c.read(id: id) { text += String(decoding: d, as: UTF8.self) }
    c.close(id: id)
    return "ok status=\(text.prefix(12).suffix(3)) body=\(text.components(separatedBy: "\r\n\r\n").last ?? "")"
  } catch { return "fail:\(code(error))" }
}
print("pinned:", await get(core, "127.0.0.1", "example.com"))
print("wrongname:", await get(core, "127.0.0.1", "evil.test"))
print("untrusted:", await get(MailSocketCore(), "127.0.0.1", "example.com"))
print("name:", await get(core, "localhost", "example.com"))
do {
  _ = try await core.openPinned(address: "127.0.0.1", port: Int(a[3])!, serverName: "example.com", timeout: 5)
  print("refused: unexpected")
} catch { print("refused: fail:\(code(error))") }
do {
  let all = try await core.resolve(host: "localhost")
  print("resolve:", all.contains("127.0.0.1") || all.contains("::1") ? "ok" : "fail \(all)")
} catch { print("resolve: fail:\(code(error))") }
do {
  _ = try await core.resolve(host: "no-such-name.invalid")
  print("unresolved: unexpected")
} catch { print("unresolved: fail:\(code(error))") }
