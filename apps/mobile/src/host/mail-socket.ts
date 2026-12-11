// Plan 387: the phone's mail socket (packages/mail's MailSocketApi) over the native module (modules/terno-socket):
// IMAP runs on it through imapflow's createStreamsTransport, SMTP through the portable client. `opened` resolves only
// with TLS verified when TLS was asked for (the native side already refuses otherwise; this holds it here too), and a
// failure keeps the native side's Node code (ECONNREFUSED, ERR_TLS_CERT_ALTNAME_INVALID, …) for isNetworkError and the
// error wording. The TLS name is always the host's: the native sockets verify and send SNI for the host they connect to.
import type { MailSocket, MailSocketApi, MailSocketInfo } from "@terno/mail/mobile";
import type { TernoSocketNative } from "../../modules/terno-socket";

/** a native failure as the engine reads one: an Error whose `code` is Node's */
function failure(error: unknown): Error {
  const code = (error as { code?: unknown })?.code;
  const message = error instanceof Error ? error.message : String(error);
  return Object.assign(new Error(message), typeof code === "string" ? { code } : {}, { cause: error });
}

function info(native: TernoSocketNative, id: number, tls: { authorized: boolean } | undefined): MailSocketInfo {
  return {
    readable: {
      getReader: () => ({
        async read() {
          for (;;) {
            let bytes: Uint8Array | null;
            try {
              bytes = await native.read(id);
            } catch (error) {
              throw failure(error);
            }
            if (bytes === null) return { done: true };
            if (bytes.byteLength) return { done: false, value: bytes };
          }
        },
        releaseLock() {},
      }),
    },
    writable: {
      getWriter: () => ({
        async write(chunk: Uint8Array) {
          try {
            await native.write(id, chunk);
          } catch (error) {
            throw failure(error);
          }
        },
        releaseLock() {},
      }),
    },
    tls,
  };
}

/**
 * `known`: the id when it's known before the opening ends (STARTTLS upgrades the open connection), so a close during
 * the handshake cancels it at once (Codex code review 3) rather than after it.
 */
function socket(native: TernoSocketNative, opening: Promise<{ id: number; tls?: { authorized: boolean } }>, wantTls: boolean, known?: Promise<number>): MailSocket & { id: Promise<number> } {
  let closed = false;
  let done!: () => void;
  const ended = new Promise<void>((resolve) => (done = resolve));
  const id = known ?? opening.then((o) => o.id);
  // a failed open is reported by `opened`; the id alone is only for close() and upgrade()
  id.catch(() => {});
  const opened = opening.then(
    (o) => {
      if (wantTls && !o.tls?.authorized) {
        native.close(o.id);
        throw Object.assign(new Error("The server's certificate wasn't verified"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
      }
      // closed while it was opening: never hand out a socket nobody will close
      if (closed) {
        native.close(o.id);
        throw Object.assign(new Error("The socket was closed"), { code: "ECONNRESET" });
      }
      return info(native, o.id, o.tls);
    },
    (error: unknown) => {
      throw failure(error);
    },
  );
  return {
    id,
    opened,
    closed: ended,
    close() {
      if (closed) return;
      closed = true;
      done();
      id.then((n) => native.close(n), () => {});
    },
  };
}

export function nativeMailSockets(native: TernoSocketNative): MailSocketApi {
  const ids = new WeakMap<MailSocket, Promise<number>>();
  return {
    open({ host, port, secure }) {
      const made = socket(native, native.open(host, port, secure), secure);
      ids.set(made, made.id);
      return made;
    },
    upgrade(plain) {
      const id = ids.get(plain);
      if (!id) throw new Error("Not a socket this adapter opened");
      const made = socket(native, id.then(async (n) => ({ id: n, ...(await native.startTls(n)) })), true, id);
      ids.set(made, made.id);
      return made;
    },
  };
}
