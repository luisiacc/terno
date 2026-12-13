import Foundation
import Security

/// Plan 387: the mail socket on iOS, with no Expo in it (so it builds and runs on its own against real servers).
///
/// URLSessionStreamTask, because it can start TLS part way through a connection (STARTTLS): `startSecureConnection()`
/// before the first byte is TLS from the start, after the server's 220 it's STARTTLS. Network.framework can't: an
/// NWConnection's protocol stack is fixed when it's made.
///
/// - Reads are demand-driven: one read at a time, when JavaScript asks, so nothing is pending on the cleartext stream
///   when STARTTLS takes it over. The one exception is TLS from the start, where `open` waits for the server's first
///   bytes to know the handshake held (and keeps them for the first `read`).
/// - Verified TLS is a condition of `open` (TLS) and `startTls` succeeding: the system's trust and the host name
///   (`SecPolicyCreateSSL` with the host), under ATS's floor. A failure says which, in Node's codes.
/// - Errors carry Node's codes (ECONNREFUSED, ENOTFOUND, ETIMEDOUT, ECONNRESET, EPIPE, …, CERT_HAS_EXPIRED,
///   ERR_TLS_CERT_ALTNAME_INVALID, UNABLE_TO_VERIFY_LEAF_SIGNATURE, DEPTH_ZERO_SELF_SIGNED_CERT), so the engine reads a
///   phone's failure as it reads the desktop's.
/// - It logs nothing: no host names, no bytes.
public struct MailSocketFailure: Error, Sendable {
  public let code: String
  public let message: String
}

public struct MailSocketTls: Sendable {
  public let authorized: Bool
}

/// a socket's bytes come in pieces at most this big (the engine asks again for more)
let readChunk = 64 * 1024
/// a TLS handshake (from the start or STARTTLS): the trust answer comes this soon or the socket fails
public let handshakeSeconds: Double = 30

final class MailConnection: @unchecked Sendable {
  let task: URLSessionStreamTask
  let host: String
  private let lock = NSLock()
  /// the trust answer being waited for (`open` with TLS, `startTls`), and the one already given
  private var trustWaiter: ((Result<MailSocketTls, MailSocketFailure>) -> Void)?
  private(set) var trustFailure: MailSocketFailure?
  /// TLS from the start: the first read `open` made, for the first `read`
  private var held: Result<Data?, MailSocketFailure>?
  private var heldWaiter: ((Result<Data?, MailSocketFailure>) -> Void)?
  private var holding = false
  var closed = false

  init(task: URLSessionStreamTask, host: String) {
    self.task = task
    self.host = host
  }

  func awaitTrust(_ waiter: @escaping (Result<MailSocketTls, MailSocketFailure>) -> Void) {
    lock.lock(); defer { lock.unlock() }
    trustFailure = nil
    trustWaiter = waiter
  }

  /// the trust answer, or a failure that came before it (the connection, the handshake): the first one wins, and
  /// only while it's being waited for (a late timer or a later failure says nothing about the handshake)
  func settleTrust(_ result: Result<MailSocketTls, MailSocketFailure>) {
    lock.lock()
    guard trustWaiter != nil else { lock.unlock(); return }
    if case .failure(let failure) = result { trustFailure = failure }
    let waiter = trustWaiter
    trustWaiter = nil
    lock.unlock()
    waiter?(result)
  }

  func beginHolding() {
    lock.lock(); holding = true; lock.unlock()
  }

  func hold(_ result: Result<Data?, MailSocketFailure>) {
    lock.lock()
    if let waiter = heldWaiter {
      heldWaiter = nil
      holding = false
      lock.unlock()
      waiter(result)
      return
    }
    held = result
    lock.unlock()
  }

  /// the held first read, if `open` made one; false when reads go to the task
  func takeHeld(_ waiter: @escaping (Result<Data?, MailSocketFailure>) -> Void) -> Bool {
    lock.lock()
    guard holding else { lock.unlock(); return false }
    if let result = held {
      held = nil
      holding = false
      lock.unlock()
      waiter(result)
      return true
    }
    heldWaiter = waiter
    lock.unlock()
    return true
  }
}

public final class MailSocketCore: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  private let lock = NSLock()
  private var connections: [Int: MailConnection] = [:]
  /// plan 445: icon connections to a checked address (Network.framework), in the same id space
  private var pinned: [Int: PinnedConnection] = [:]
  /// by the task itself: a stream task's `taskIdentifier` is 0 for every one (measured), so it can't tell two apart
  private var byTask: [ObjectIdentifier: MailConnection] = [:]
  private var nextId = 1
  /// extra roots for tests on a Mac (a fixture's CA); never set by the app, which trusts only the system
  private let anchors: [SecCertificate]
  private let handshake: Double
  /// one session for every socket, made under the lock (a lazy var isn't thread-safe: two first opens at once made two,
  /// and task ids are per session), let go by `invalidate` (a session keeps its delegate until then)
  private var made: URLSession?
  private var session: URLSession {
    lock.lock(); defer { lock.unlock() }
    if let made { return made }
    let configuration = URLSessionConfiguration.default
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    made = session
    return session
  }

  public init(anchors: [SecCertificate] = [], handshakeSeconds: Double = handshakeSeconds) {
    self.anchors = anchors
    self.handshake = handshakeSeconds
  }

  private func connection(_ id: Int) throws -> MailConnection {
    lock.lock(); defer { lock.unlock() }
    guard let c = connections[id], !c.closed else { throw MailSocketFailure(code: "EPIPE", message: "The socket is closed") }
    return c
  }

  private func register(_ c: MailConnection) -> Int {
    lock.lock(); defer { lock.unlock() }
    let id = nextId
    nextId += 1
    connections[id] = c
    byTask[ObjectIdentifier(c.task)] = c
    return id
  }

  /// Plan 445: every address `host` resolves to, for the engine to check before `openPinned`.
  public func resolve(host: String) async throws -> [String] {
    try await resolveHost(host)
  }

  /// Plan 445: TLS to a numeric `address` (never a name), with SNI and the certificate checked for `serverName`,
  /// verified before this returns, by `timeout` seconds or not at all. Its id reads, writes and closes as any other.
  public func openPinned(address: String, port: Int, serverName: String, timeout: Double) async throws -> Int {
    let c = try PinnedConnection(address: address, port: port, serverName: serverName, anchors: anchors)
    let id = register(pinned: c)
    do {
      try await c.start(timeout: timeout)
      // closed while it opened: never hand out a socket nobody will close
      if c.closed { throw MailSocketFailure(code: "ECONNRESET", message: "The socket was closed") }
      return id
    } catch {
      close(id: id)
      throw error
    }
  }

  private func register(pinned c: PinnedConnection) -> Int {
    lock.lock(); defer { lock.unlock() }
    let id = nextId
    nextId += 1
    pinned[id] = c
    return id
  }

  private func pinnedConnection(_ id: Int) -> PinnedConnection? {
    lock.lock(); defer { lock.unlock() }
    return pinned[id]
  }

  /// Connects; with `secure`, TLS from the first byte, verified before this returns.
  public func open(host: String, port: Int, secure: Bool) async throws -> (id: Int, tls: MailSocketTls?) {
    let task = session.streamTask(withHostName: host, port: port)
    let c = MailConnection(task: task, host: host)
    let id = register(c)
    task.resume()
    guard secure else { return (id, nil) }
    do {
      let tls = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<MailSocketTls, Error>) in
        c.awaitTrust { continuation.resume(with: $0.mapError { $0 as Error }) }
        c.beginHolding()
        task.startSecureConnection()
        // the server speaks first (IMAP's and SMTP's greeting): this read fails at once if the connection or the
        // handshake does, before any trust answer, and its bytes wait for the first `read`
        task.readData(ofMinLength: 1, maxLength: readChunk, timeout: 0) { data, atEOF, error in
          let result = Self.readResult(c, data, atEOF, error)
          switch result {
          case .failure(let failure): c.settleTrust(.failure(failure))
          // the server closed before any trust answer: no handshake is coming (Codex code review 3; CFNetwork was seen
          // to hold this read until the deadline below instead, which ends it then)
          case .success(nil): c.settleTrust(.failure(MailSocketFailure(code: "ECONNRESET", message: "The server closed the connection before TLS")))
          default: break
          }
          c.hold(result)
        }
        // a server that takes the connection and never answers the handshake (Codex code review 3), as startTls
        DispatchQueue.global().asyncAfter(deadline: .now() + self.handshake) {
          c.settleTrust(.failure(MailSocketFailure(code: "ETIMEDOUT", message: "TLS didn't start in time")))
        }
      }
      return (id, tls)
    } catch {
      close(id: id)
      throw error
    }
  }

  /// The next bytes the server sent, at most 64 KB; nil at the end of the stream.
  public func read(id: Int) async throws -> Data? {
    if let p = pinnedConnection(id) { return try await p.read() }
    let c = try connection(id)
    return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data?, Error>) in
      let deliver: (Result<Data?, MailSocketFailure>) -> Void = { continuation.resume(with: $0.mapError { $0 as Error }) }
      if c.takeHeld(deliver) { return }
      c.task.readData(ofMinLength: 1, maxLength: readChunk, timeout: 0) { data, atEOF, error in
        deliver(Self.readResult(c, data, atEOF, error))
      }
    }
  }

  public func write(id: Int, data: Data) async throws {
    if let p = pinnedConnection(id) { return try await p.write(data) }
    let c = try connection(id)
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      c.task.write(data, timeout: 0) { error in
        if let error { continuation.resume(throwing: Self.failure(c, error)) } else { continuation.resume() }
      }
    }
  }

  /// STARTTLS: TLS on the open connection, verified before this returns.
  public func startTls(id: Int) async throws -> MailSocketTls {
    let c = try connection(id)
    do {
      return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<MailSocketTls, Error>) in
        c.awaitTrust { continuation.resume(with: $0.mapError { $0 as Error }) }
        // the handshake starts here, with nothing pending (measured: the trust question comes within milliseconds)
        c.task.startSecureConnection()
        DispatchQueue.global().asyncAfter(deadline: .now() + self.handshake) {
          c.settleTrust(.failure(MailSocketFailure(code: "ETIMEDOUT", message: "TLS didn't start in time")))
        }
      }
    } catch {
      close(id: id)
      throw error
    }
  }

  public func close(id: Int) {
    lock.lock()
    let p = pinned.removeValue(forKey: id)
    let c = connections.removeValue(forKey: id)
    if let c { byTask.removeValue(forKey: ObjectIdentifier(c.task)) }
    lock.unlock()
    p?.close()
    guard let c, !c.closed else { return }
    c.closed = true
    c.settleTrust(.failure(MailSocketFailure(code: "ECONNRESET", message: "The socket was closed")))
    c.task.cancel()
  }

  public func closeAll() {
    lock.lock()
    let ids = Array(connections.keys) + Array(pinned.keys)
    lock.unlock()
    for id in ids { close(id: id) }
  }

  /// every socket closed and the session let go (with its hold on this delegate): the module's teardown
  public func invalidate() {
    closeAll()
    lock.lock()
    let session = made
    made = nil
    lock.unlock()
    session?.invalidateAndCancel()
  }

  // MARK: trust

  public func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
    lock.lock()
    let c = byTask[ObjectIdentifier(task)]
    lock.unlock()
    guard let c, challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = challenge.protectionSpace.serverTrust else {
      // no client certificates on the phone
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    // the host name is checked against the certificate's names, explicitly
    SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, c.host as CFString))
    if !anchors.isEmpty {
      SecTrustSetAnchorCertificates(trust, anchors as CFArray)
      SecTrustSetAnchorCertificatesOnly(trust, false)
    }
    var error: CFError?
    if SecTrustEvaluateWithError(trust, &error) {
      completionHandler(.useCredential, URLCredential(trust: trust))
      c.settleTrust(.success(MailSocketTls(authorized: true)))
    } else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      c.settleTrust(.failure(Self.trustFailure(trust, error)))
    }
  }

  static func trustFailure(_ trust: SecTrust, _ error: CFError?) -> MailSocketFailure {
    let status = error.map { CFErrorGetCode($0) } ?? Int(errSecNotTrusted)
    let code: String
    switch OSStatus(status) {
    case errSecCertificateExpired: code = "CERT_HAS_EXPIRED"
    case errSecCertificateNotValidYet: code = "CERT_NOT_YET_VALID"
    case errSecHostNameMismatch: code = "ERR_TLS_CERT_ALTNAME_INVALID"
    default: code = SecTrustGetCertificateCount(trust) == 1 ? "DEPTH_ZERO_SELF_SIGNED_CERT" : "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
    }
    return MailSocketFailure(code: code, message: "The server's certificate wasn't trusted")
  }

  // MARK: errors

  static func readResult(_ c: MailConnection, _ data: Data?, _ atEOF: Bool, _ error: Error?) -> Result<Data?, MailSocketFailure> {
    if let error { return .failure(failure(c, error)) }
    if let data, !data.isEmpty { return .success(data) }
    return atEOF ? .success(nil) : .success(Data())
  }

  static let cfNetworkDomain = String(kCFErrorDomainCFNetwork)

  /// a refused trust wins over what the cancelled handshake surfaced as
  static func failure(_ c: MailConnection, _ error: Error) -> MailSocketFailure {
    if let trust = c.trustFailure { return trust }
    let ns = error as NSError
    let code: String
    switch (ns.domain, ns.code) {
    case (NSURLErrorDomain, NSURLErrorCannotConnectToHost): code = "ECONNREFUSED"
    case (NSURLErrorDomain, NSURLErrorCannotFindHost), (NSURLErrorDomain, NSURLErrorDNSLookupFailed): code = "ENOTFOUND"
    case (NSURLErrorDomain, NSURLErrorTimedOut): code = "ETIMEDOUT"
    case (NSURLErrorDomain, NSURLErrorNotConnectedToInternet), (NSURLErrorDomain, NSURLErrorInternationalRoamingOff), (NSURLErrorDomain, NSURLErrorDataNotAllowed): code = "ENETUNREACH"
    case (NSURLErrorDomain, NSURLErrorSecureConnectionFailed), (NSURLErrorDomain, NSURLErrorServerCertificateUntrusted), (NSURLErrorDomain, NSURLErrorServerCertificateHasUnknownRoot): code = "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
    case (NSURLErrorDomain, NSURLErrorServerCertificateHasBadDate): code = "CERT_HAS_EXPIRED"
    case (NSPOSIXErrorDomain, Int(ECONNREFUSED)): code = "ECONNREFUSED"
    case (NSPOSIXErrorDomain, Int(ETIMEDOUT)): code = "ETIMEDOUT"
    case (NSPOSIXErrorDomain, Int(EPIPE)): code = "EPIPE"
    case (NSPOSIXErrorDomain, Int(ENETUNREACH)), (NSPOSIXErrorDomain, Int(ENETDOWN)): code = "ENETUNREACH"
    case (NSPOSIXErrorDomain, Int(EHOSTUNREACH)), (NSPOSIXErrorDomain, Int(EHOSTDOWN)): code = "EHOSTUNREACH"
    case (cfNetworkDomain, Int(CFNetworkErrors.cfHostErrorHostNotFound.rawValue)), (cfNetworkDomain, Int(CFNetworkErrors.cfHostErrorUnknown.rawValue)): code = "ENOTFOUND"
    default: code = "ECONNRESET"
    }
    return MailSocketFailure(code: code, message: ns.localizedDescription)
  }
}
