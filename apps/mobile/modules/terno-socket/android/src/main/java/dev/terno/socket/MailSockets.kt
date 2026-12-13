package dev.terno.socket

import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NoRouteToHostException
import java.net.Socket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.cert.CertPathValidatorException
import java.security.cert.CertificateExpiredException
import java.security.cert.CertificateNotYetValidException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Plan 387: the mail socket on Android, with no Expo in it. A plain `Socket`, and TLS over it with the platform's
 * `SSLSocketFactory` (Conscrypt): from the start, or after the server's 220 to STARTTLS (`createSocket(plain, …)`).
 *
 * - Reads are demand-driven: one blocking read when JavaScript asks, never a reader thread ahead of it, so nothing is
 *   pending on the cleartext stream when STARTTLS takes it over.
 * - Verified TLS is a condition of `open` (TLS) and `startTls` succeeding. An `SSLSocket` doesn't check the host name by
 *   default, so it's set (`endpointIdentificationAlgorithm = "HTTPS"`) and checked again after the handshake with the
 *   platform's HTTPS verifier, on both paths.
 * - Errors carry Node's codes, so the engine reads a phone's failure as it reads the desktop's. A certificate failure is
 *   never a network one.
 * - It logs nothing: no host names, no bytes.
 */
class MailSocketFailure(val code: String, message: String, cause: Throwable? = null) : Exception(message, cause)

private const val CONNECT_MS = 20_000
private const val HANDSHAKE_MS = 30_000
private const val READ_CHUNK = 64 * 1024

internal class MailConnection(val host: String, val port: Int, @Volatile var socket: Socket) {
  @Volatile var closed = false
  /** writes in order, one at a time; reads go on the caller's thread */
  val writes: ExecutorService = Executors.newSingleThreadExecutor()
}

class MailSockets {
  private val connections = ConcurrentHashMap<Int, MailConnection>()
  private val nextId = AtomicInteger(1)

  private fun connection(id: Int): MailConnection {
    val c = connections[id]
    if (c == null || c.closed) throw MailSocketFailure("EPIPE", "The socket is closed")
    return c
  }

  /** Connects; with [secure], TLS from the first byte, verified before this returns. Returns the socket's id. */
  fun open(host: String, port: Int, secure: Boolean): Int {
    val plain = Socket()
    try {
      plain.connect(InetSocketAddress(host, port), CONNECT_MS)
      val socket = if (secure) secureOver(plain, host, port) else plain
      val id = nextId.getAndIncrement()
      connections[id] = MailConnection(host, port, socket)
      return id
    } catch (e: Throwable) {
      try { plain.close() } catch (_: IOException) {}
      throw failure(e)
    }
  }

  /**
   * Plan 445: every address [host] resolves to (both families), as canonical text, for the engine to check before
   * [openPinned]. Each once, in the resolver's order.
   */
  fun resolve(host: String): List<String> =
    try { InetAddress.getAllByName(host).mapNotNull { it.hostAddress?.substringBefore('%') }.distinct() } catch (e: Throwable) { throw failure(e) }

  /**
   * Plan 445: TLS to the numeric [address] (never a name: a numeric literal does no DNS), with SNI and the certificate
   * checked for [serverName] (the mail socket's own [secureOver]), verified before this returns. Its id reads, writes
   * and closes as any other.
   */
  fun openPinned(address: String, port: Int, serverName: String, timeoutMs: Int): Int {
    if (!isIpLiteral(address)) throw MailSocketFailure("EINVAL", "Not an address")
    val plain = Socket()
    val deadline = System.nanoTime() + timeoutMs.coerceIn(1, CONNECT_MS) * 1_000_000L
    try {
      plain.connect(InetSocketAddress(InetAddress.getByName(address), port), timeoutMs.coerceIn(1, CONNECT_MS))
      // the handshake has what's left of the caller's time, not a mail socket's 30 s (Codex's review of plan 445, 5)
      val left = ((deadline - System.nanoTime()) / 1_000_000L).toInt()
      if (left <= 0) throw MailSocketFailure("ETIMEDOUT", "No answer in time")
      val socket = secureOver(plain, serverName, port, left.coerceAtMost(HANDSHAKE_MS))
      val id = nextId.getAndIncrement()
      connections[id] = MailConnection(serverName, port, socket)
      return id
    } catch (e: Throwable) {
      try { plain.close() } catch (_: IOException) {}
      throw failure(e)
    }
  }

  /** The next bytes the server sent, at most 64 KB; null at the end of the stream. */
  fun read(id: Int): ByteArray? {
    val c = connection(id)
    val buffer = ByteArray(READ_CHUNK)
    val n = try { c.socket.getInputStream().read(buffer) } catch (e: Throwable) { throw failure(e, c) }
    return if (n < 0) null else buffer.copyOf(n)
  }

  fun writer(id: Int): ExecutorService = connection(id).writes

  fun write(id: Int, data: ByteArray) {
    val c = connection(id)
    try {
      val out = c.socket.getOutputStream()
      out.write(data)
      out.flush()
    } catch (e: Throwable) {
      throw failure(e, c)
    }
  }

  /** STARTTLS: TLS on the open connection, verified before this returns. */
  fun startTls(id: Int) {
    val c = connection(id)
    try {
      c.socket = secureOver(c.socket, c.host, c.port)
    } catch (e: Throwable) {
      close(id)
      throw failure(e)
    }
  }

  fun close(id: Int) {
    val c = connections.remove(id) ?: return
    c.closed = true
    try { c.socket.close() } catch (_: IOException) {}
    c.writes.shutdownNow()
  }

  fun closeAll() {
    for (id in connections.keys.toList()) close(id)
  }

  /** TLS over [plain], the host name checked in the handshake and again after it */
  private fun secureOver(plain: Socket, host: String, port: Int, handshakeMs: Int = HANDSHAKE_MS): SSLSocket {
    val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
    val tls = factory.createSocket(plain, host, port, true) as SSLSocket
    val params = tls.sslParameters
    params.endpointIdentificationAlgorithm = "HTTPS"
    if (!isIpLiteral(host)) params.serverNames = listOf(SNIHostName(host))
    tls.sslParameters = params
    tls.soTimeout = handshakeMs
    tls.startHandshake()
    if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, tls.session)) {
      tls.close()
      throw MailSocketFailure("ERR_TLS_CERT_ALTNAME_INVALID", "The server's certificate is for another name")
    }
    tls.soTimeout = 0
    return tls
  }

  private fun isIpLiteral(host: String) = host.contains(':') || Regex("""^\d{1,3}(\.\d{1,3}){3}$""").matches(host)

  companion object {
    /** Node's code for what went wrong */
    internal fun failure(e: Throwable, c: MailConnection? = null): MailSocketFailure {
      if (e is MailSocketFailure) return e
      if (c != null && c.closed) return MailSocketFailure("EPIPE", "The socket is closed", e)
      val code = when (e) {
        is UnknownHostException -> "ENOTFOUND"
        is NoRouteToHostException -> "EHOSTUNREACH"
        is ConnectException -> if (e.message?.contains("ENETUNREACH") == true) "ENETUNREACH" else "ECONNREFUSED"
        is SocketTimeoutException -> "ETIMEDOUT"
        is SSLHandshakeException, is SSLPeerUnverifiedException -> certificateCode(e)
        is SocketException -> if (e.message?.contains("Broken pipe") == true) "EPIPE" else "ECONNRESET"
        else -> "ECONNRESET"
      }
      return MailSocketFailure(code, e.message ?: code, e)
    }

    private fun certificateCode(e: Throwable): String {
      var cause: Throwable? = e
      while (cause != null) {
        when (cause) {
          is CertificateExpiredException -> return "CERT_HAS_EXPIRED"
          is CertificateNotYetValidException -> return "CERT_NOT_YET_VALID"
          is CertPathValidatorException -> return "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
        }
        val message = cause.message.orEmpty()
        if (message.contains("hostname", true) || message.contains("subject alternative", true) || e is SSLPeerUnverifiedException) return "ERR_TLS_CERT_ALTNAME_INVALID"
        if (message.contains("Trust anchor", true)) return "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
        cause = cause.cause
      }
      // a handshake that failed for another reason: TLS, not the network
      return "EPROTO"
    }
  }
}
