import Foundation
import Network
import Security

/// Plan 445: a TLS connection to an address already checked, for website icons. The engine resolves a sender's site with
/// `resolveHost`, refuses the name if any answer is private, and connects here to one of those answers by number: nothing
/// resolves the name again between the check and the connection. TLS sends SNI for `serverName` and checks the
/// certificate for it, with the system's roots and no fetching of missing intermediates (as Node, the desktop's).
///
/// Network.framework, because URLSessionStreamTask can't connect to an address while naming another host for TLS. Reads
/// are demand-driven, as the mail socket's. Errors carry Node's codes. It logs nothing.
final class PinnedConnection: @unchecked Sendable {
  private let connection: NWConnection
  private let queue: DispatchQueue
  private let lock = NSLock()
  /// the certificate's refusal, from the verify block (it wins over what the cancelled handshake surfaced as)
  private let refusal: Refusal
  /// the stream's end was seen with the last bytes: the next read is the end
  private var ended = false
  private(set) var closed = false

  /// `address` must be numeric (IPv4 or IPv6): a name is refused, so this can never resolve one
  init(address: String, port: Int, serverName: String, anchors: [SecCertificate]) throws {
    let host: NWEndpoint.Host
    if address.contains(":"), let v6 = IPv6Address(address) {
      host = .ipv6(v6)
    } else if address.range(of: #"^\d{1,3}(\.\d{1,3}){3}$"#, options: .regularExpression) != nil, let v4 = IPv4Address(address) {
      host = .ipv4(v4)
    } else {
      throw MailSocketFailure(code: "EINVAL", message: "Not an address")
    }
    guard (1...65535).contains(port), let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
      throw MailSocketFailure(code: "EINVAL", message: "Not a port")
    }
    let refusal = Refusal()
    let queue = DispatchQueue(label: "app.terno.socket.pinned")
    let tls = NWProtocolTLS.Options()
    let options = tls.securityProtocolOptions
    sec_protocol_options_set_tls_server_name(options, serverName)
    sec_protocol_options_set_verify_block(options, { _, trustRef, complete in
      let trust = sec_trust_copy_ref(trustRef).takeRetainedValue()
      // the name checked against the certificate's names, explicitly, and no network for the chain
      SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, serverName as CFString))
      SecTrustSetNetworkFetchAllowed(trust, false)
      if !anchors.isEmpty {
        SecTrustSetAnchorCertificates(trust, anchors as CFArray)
        SecTrustSetAnchorCertificatesOnly(trust, false)
      }
      var error: CFError?
      let ok = SecTrustEvaluateWithError(trust, &error)
      if !ok { refusal.set(MailSocketCore.trustFailure(trust, error)) }
      complete(ok)
    }, queue)
    let parameters = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
    // straight to the checked address: no proxy in between
    parameters.preferNoProxies = true
    self.refusal = refusal
    self.queue = queue
    connection = NWConnection(host: host, port: nwPort, using: parameters)
  }

  /// Connects, TLS verified, by `timeout` seconds or not at all.
  func start(timeout: Double) async throws {
    let once = Once()
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      let settle: (Result<Void, MailSocketFailure>) -> Void = { result in
        guard once.first() else { return }
        if case .failure = result { self.connection.cancel() }
        continuation.resume(with: result.mapError { $0 as Error })
      }
      connection.stateUpdateHandler = { [weak self] state in
        guard let self else { return }
        switch state {
        case .ready: settle(.success(()))
        // no route, refused, or the handshake failed: an icon never waits for the network to come back
        case .waiting(let error), .failed(let error): settle(.failure(self.failure(error)))
        case .cancelled: settle(.failure(MailSocketFailure(code: "ECONNRESET", message: "The socket was closed")))
        default: break
        }
      }
      connection.start(queue: queue)
      queue.asyncAfter(deadline: .now() + timeout) {
        settle(.failure(MailSocketFailure(code: "ETIMEDOUT", message: "The site didn't answer in time")))
      }
    }
  }

  /// The next bytes, at most 64 KB; nil at the end of the stream.
  func read() async throws -> Data? {
    if atEnd() { return nil }
    return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data?, Error>) in
      connection.receive(minimumIncompleteLength: 1, maximumLength: readChunk) { [weak self] data, _, isComplete, error in
        guard let self else { return continuation.resume(returning: nil) }
        if let data, !data.isEmpty {
          if isComplete {
            self.lock.lock(); self.ended = true; self.lock.unlock()
          }
          return continuation.resume(returning: data)
        }
        if let error { return continuation.resume(throwing: self.failure(error)) }
        continuation.resume(returning: isComplete ? nil : Data())
      }
    }
  }

  private func atEnd() -> Bool {
    lock.lock(); defer { lock.unlock() }
    return ended || closed
  }

  func write(_ data: Data) async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      connection.send(content: data, completion: .contentProcessed { [weak self] error in
        if let error, let self { continuation.resume(throwing: self.failure(error)) } else { continuation.resume() }
      })
    }
  }

  func close() {
    lock.lock()
    let was = closed
    closed = true
    lock.unlock()
    if !was { connection.cancel() }
  }

  private func failure(_ error: NWError) -> MailSocketFailure {
    if let trust = refusal.get() { return trust }
    switch error {
    case .posix(let code):
      switch code {
      case .ECONNREFUSED: return MailSocketFailure(code: "ECONNREFUSED", message: "The site refused the connection")
      case .ETIMEDOUT: return MailSocketFailure(code: "ETIMEDOUT", message: "The site didn't answer in time")
      case .ENETUNREACH, .ENETDOWN: return MailSocketFailure(code: "ENETUNREACH", message: "No network")
      case .EHOSTUNREACH, .EHOSTDOWN: return MailSocketFailure(code: "EHOSTUNREACH", message: "The site can't be reached")
      case .EPIPE: return MailSocketFailure(code: "EPIPE", message: "The socket is closed")
      default: return MailSocketFailure(code: "ECONNRESET", message: "The connection was lost")
      }
    case .tls: return MailSocketFailure(code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE", message: "The site's certificate wasn't trusted")
    case .dns: return MailSocketFailure(code: "ENOTFOUND", message: "The site wasn't found")
    // newer SDKs add cases (Wi-Fi Aware): every other one is a lost connection
    default: return MailSocketFailure(code: "ECONNRESET", message: "The connection was lost")
    }
  }
}

/// a certificate's refusal, set on TLS's queue and read on another
private final class Refusal: @unchecked Sendable {
  private let lock = NSLock()
  private var failure: MailSocketFailure?
  func set(_ f: MailSocketFailure) {
    lock.lock(); failure = f; lock.unlock()
  }
  func get() -> MailSocketFailure? {
    lock.lock(); defer { lock.unlock() }
    return failure
  }
}

/// the first caller only (a ready and a deadline can race)
private final class Once: @unchecked Sendable {
  private let lock = NSLock()
  private var done = false
  func first() -> Bool {
    lock.lock(); defer { lock.unlock() }
    if done { return false }
    done = true
    return true
  }
}

/// Every address `host` resolves to, both families (no `AI_ADDRCONFIG`: a family this device can't use is still checked),
/// as canonical text (`inet_ntop`), in the resolver's order, each once. Off the caller's thread.
func resolveHost(_ host: String) async throws -> [String] {
  try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<[String], Error>) in
    DispatchQueue.global(qos: .utility).async {
      var hints = addrinfo()
      hints.ai_family = AF_UNSPEC
      hints.ai_socktype = SOCK_STREAM
      var list: UnsafeMutablePointer<addrinfo>?
      let status = getaddrinfo(host, nil, &hints, &list)
      guard status == 0, let first = list else {
        return continuation.resume(throwing: MailSocketFailure(code: "ENOTFOUND", message: "The site wasn't found"))
      }
      defer { freeaddrinfo(first) }
      var out: [String] = []
      var at: UnsafeMutablePointer<addrinfo>? = first
      while let entry = at {
        var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
        if entry.pointee.ai_family == AF_INET, let addr = entry.pointee.ai_addr {
          var sin = addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
          inet_ntop(AF_INET, &sin, &buffer, socklen_t(buffer.count))
        } else if entry.pointee.ai_family == AF_INET6, let addr = entry.pointee.ai_addr {
          var sin6 = addr.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { $0.pointee.sin6_addr }
          inet_ntop(AF_INET6, &sin6, &buffer, socklen_t(buffer.count))
        }
        let text = String(cString: buffer)
        if !text.isEmpty, !out.contains(text) { out.append(text) }
        at = entry.pointee.ai_next
      }
      continuation.resume(returning: out)
    }
  }
}
