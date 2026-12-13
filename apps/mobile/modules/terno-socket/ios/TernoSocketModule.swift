import ExpoModulesCore

/// Plan 387: the mail socket for IMAP and SMTP (MailSocketCore), as JavaScript calls it: `open`, `read`, `write`,
/// `startTls`, `close`. Bytes cross as Uint8Array (Data), never base64. A failure's `code` is Node's (ECONNREFUSED,
/// ERR_TLS_CERT_ALTNAME_INVALID, …). It has no logic of its own: the engine decides what to connect to and when.
public final class TernoSocketModule: Module {
  private let core = MailSocketCore()

  public func definition() -> ModuleDefinition {
    Name("TernoSocket")

    OnDestroy {
      self.core.invalidate()
    }

    AsyncFunction("open") { (host: String, port: Int, secure: Bool) async throws -> [String: Any] in
      do {
        let (id, tls) = try await self.core.open(host: host, port: port, secure: secure)
        var out: [String: Any] = ["id": id]
        if let tls { out["tls"] = ["authorized": tls.authorized] }
        return out
      } catch let failure as MailSocketFailure {
        throw Self.exception(failure)
      }
    }

    /// the next bytes, at most 64 KB; null at the end of the stream
    AsyncFunction("read") { (id: Int) async throws -> Data? in
      do { return try await self.core.read(id: id) } catch let failure as MailSocketFailure { throw Self.exception(failure) }
    }

    AsyncFunction("write") { (id: Int, data: Data) async throws in
      do { try await self.core.write(id: id, data: data) } catch let failure as MailSocketFailure { throw Self.exception(failure) }
    }

    AsyncFunction("startTls") { (id: Int) async throws -> [String: Any] in
      do {
        let tls = try await self.core.startTls(id: id)
        return ["tls": ["authorized": tls.authorized]]
      } catch let failure as MailSocketFailure {
        throw Self.exception(failure)
      }
    }

    /// plan 445: every address a site's name resolves to, for the engine to check
    AsyncFunction("resolve") { (host: String) async throws -> [String] in
      do { return try await self.core.resolve(host: host) } catch let failure as MailSocketFailure { throw Self.exception(failure) }
    }

    /// plan 445: TLS to a checked address, SNI and the certificate for `serverName`; reads, writes and closes as `open`'s
    AsyncFunction("openPinned") { (address: String, port: Int, serverName: String, timeoutMs: Int) async throws -> [String: Any] in
      do {
        let id = try await self.core.openPinned(address: address, port: port, serverName: serverName, timeout: Double(max(1, timeoutMs)) / 1000)
        return ["id": id, "tls": ["authorized": true]]
      } catch let failure as MailSocketFailure {
        throw Self.exception(failure)
      }
    }

    Function("close") { (id: Int) in
      self.core.close(id: id)
    }
  }

  private static func exception(_ failure: MailSocketFailure) -> Exception {
    Exception(name: "MailSocketError", description: failure.message, code: failure.code)
  }
}
