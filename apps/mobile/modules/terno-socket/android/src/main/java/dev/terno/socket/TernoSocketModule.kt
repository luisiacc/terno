package dev.terno.socket

import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * Plan 387: the mail socket for IMAP and SMTP ([MailSockets]), as JavaScript calls it: `open`, `read`, `write`,
 * `startTls`, `close`. Bytes cross as Uint8Array (ByteArray), never base64. A failure's `code` is Node's
 * (ECONNREFUSED, ERR_TLS_CERT_ALTNAME_INVALID, …). It has no logic of its own.
 */
class TernoSocketModule : Module() {
  private val sockets = MailSockets()
  /** blocking connects, handshakes and reads, off the JS thread */
  private val io = Executors.newCachedThreadPool()

  override fun definition() = ModuleDefinition {
    Name("TernoSocket")

    OnDestroy {
      sockets.closeAll()
      io.shutdownNow()
    }

    AsyncFunction("open") { host: String, port: Int, secure: Boolean, promise: Promise ->
      run(promise) {
        val id = sockets.open(host, port, secure)
        if (secure) mapOf("id" to id, "tls" to mapOf("authorized" to true)) else mapOf("id" to id)
      }
    }

    /** the next bytes, at most 64 KB; null at the end of the stream */
    AsyncFunction("read") { id: Int, promise: Promise ->
      run(promise) { sockets.read(id) }
    }

    AsyncFunction("write") { id: Int, data: ByteArray, promise: Promise ->
      val writer = try { sockets.writer(id) } catch (e: MailSocketFailure) { null }
      if (writer == null) reject(promise, MailSocketFailure("EPIPE", "The socket is closed"))
      else run(promise, writer) { sockets.write(id, data); null }
    }

    AsyncFunction("startTls") { id: Int, promise: Promise ->
      run(promise) {
        sockets.startTls(id)
        mapOf("tls" to mapOf("authorized" to true))
      }
    }

    /** plan 445: every address a site's name resolves to, for the engine to check */
    AsyncFunction("resolve") { host: String, promise: Promise ->
      run(promise) { sockets.resolve(host) }
    }

    /** plan 445: TLS to a checked address, SNI and the certificate for `serverName`; reads, writes and closes as `open`'s */
    AsyncFunction("openPinned") { address: String, port: Int, serverName: String, timeoutMs: Int, promise: Promise ->
      run(promise) { mapOf("id" to sockets.openPinned(address, port, serverName, timeoutMs), "tls" to mapOf("authorized" to true)) }
    }

    Function("close") { id: Int ->
      sockets.close(id)
    }
  }

  private fun run(promise: Promise, on: java.util.concurrent.ExecutorService = io, block: () -> Any?) {
    try {
      on.execute {
        try {
          promise.resolve(block())
        } catch (e: Throwable) {
          reject(promise, MailSockets.failure(e))
        }
      }
    } catch (e: RejectedExecutionException) {
      reject(promise, MailSocketFailure("EPIPE", "The socket is closed", e))
    }
  }

  private fun reject(promise: Promise, failure: MailSocketFailure) {
    promise.reject(CodedException(failure.code, failure.message, failure))
  }
}
