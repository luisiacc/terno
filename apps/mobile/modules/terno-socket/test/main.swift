// Plan 387: drives MailSocketCore (iOS's socket, which macOS's CFNetwork runs too) against the SMTP fixture, for
// src/host/socket-apple.test.ts. Arguments: the fixture's CA, then the ports of a STARTTLS server, an implicit TLS one,
// one whose certificate names another host, one that refuses STARTTLS, and a closed port. One line per case.
import Foundation
import Security
let a = CommandLine.arguments
let caData = try! Data(contentsOf: URL(fileURLWithPath: a[1]))
let pem = String(data: caData, encoding: .utf8)!.components(separatedBy: "-----")[2].replacingOccurrences(of: "\n", with: "")
let ca = SecCertificateCreateWithData(nil, Data(base64Encoded: pem)! as CFData)!
let core = MailSocketCore(anchors: [ca])
func line(_ id: Int) async throws -> String {
  var text = ""
  while !text.hasSuffix("\r\n") || text.split(separator: "\r\n").last.map({ $0.count > 3 && Array($0)[3] == "-" }) == true {
    guard let d = try await core.read(id: id) else { return text + "<EOF>" }
    text += String(data: d, encoding: .utf8)!
  }
  return text.trimmingCharacters(in: .whitespacesAndNewlines)
}
func send(_ id: Int, _ s: String) async throws { try await core.write(id: id, data: Data((s + "\r\n").utf8)) }
func code(_ e: Error) -> String { (e as? MailSocketFailure)?.code ?? "\(e)" }
func starttls(_ port: Int) async -> String {
  do {
    let (id, tls) = try await core.open(host: "127.0.0.1", port: port, secure: false)
    precondition(tls == nil)
    _ = try await line(id)
    try await send(id, "EHLO [127.0.0.1]"); _ = try await line(id)
    try await send(id, "STARTTLS"); let r = try await line(id)
    guard r.hasPrefix("220") else { core.close(id: id); return "refused:\(r.prefix(3))" }
    let t = try await core.startTls(id: id)
    try await send(id, "EHLO [127.0.0.1]"); let e = try await line(id)
    try await send(id, "QUIT"); _ = try? await line(id)
    core.close(id: id)
    return "ok authorized=\(t.authorized) ehlo=\(e.prefix(3))"
  } catch { return "fail:\(code(error))" }
}
print("starttls:", await starttls(Int(a[2])!))
do {
  let (id, tls) = try await core.open(host: "127.0.0.1", port: Int(a[3])!, secure: true)
  let g = try await line(id)
  print("implicit: ok authorized=\(tls!.authorized) greeting=\(g.prefix(3))")
  core.close(id: id)
} catch { print("implicit: fail:\(code(error))") }
print("wrongname:", await starttls(Int(a[4])!))
print("refused:", await starttls(Int(a[5])!))
do {
  let (id, _) = try await core.open(host: "127.0.0.1", port: Int(a[6])!, secure: false)
  _ = try await core.read(id: id)
  print("closed: unexpected")
} catch { print("closed: fail:\(code(error))") }
do {
  _ = try await core.open(host: "127.0.0.1", port: Int(a[6])!, secure: true)
  print("closedtls: unexpected")
} catch { print("closedtls: fail:\(code(error))") }
do {
  let untrusted = MailSocketCore()
  _ = try await untrusted.open(host: "127.0.0.1", port: Int(a[3])!, secure: true)
  print("untrusted: unexpected")
} catch { print("untrusted: fail:\(code(error))") }
