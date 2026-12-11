// Plan 387: the mail socket on Node (the desktop and tests): net and tls as a reader and a writer. Reads are demand-
// driven: the socket stays paused and gives bytes only when read() asks, so nothing is pending on the cleartext stream
// when STARTTLS hands it to TLS. `opened` resolves only with TLS verified (the CA and the host name), unless the caller
// is explicitly insecure (tests, local bridges); otherwise it rejects with Node's TLS error and its code.
import { connect as netConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import type { MailSocket, MailSocketApi, MailSocketInfo, MailSocketReader } from "./mail-socket";

export interface NodeMailSocketOptions {
  /** extra trust (a test fixture's CA); the system's otherwise */
  ca?: string | Buffer | undefined;
  /** tests and local bridges only: a certificate that fails is accepted */
  allowInsecure?: boolean | undefined;
}

const servernameOf = (host: string, servername?: string) => servername ?? (isIP(host) ? undefined : host);

function reader(socket: Socket): MailSocketReader {
  let ended = false;
  let failure: Error | null = null;
  const wake = new Set<() => void>();
  const notify = () => {
    const pending = Array.from(wake);
    wake.clear();
    for (const w of pending) w();
  };
  socket.on("readable", notify);
  socket.on("end", () => { ended = true; notify(); });
  socket.on("close", () => { ended = true; notify(); });
  socket.on("error", (error) => { failure = error; notify(); });
  return {
    async read() {
      for (;;) {
        const chunk = socket.read() as Buffer | null;
        if (chunk) return { done: false, value: new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength) };
        if (failure) throw failure;
        if (ended || socket.destroyed) return { done: true };
        await new Promise<void>((done) => wake.add(done));
      }
    },
    releaseLock() {},
  };
}

function info(socket: Socket, tls: TLSSocket | null): MailSocketInfo {
  return {
    readable: { getReader: () => reader(socket) },
    writable: {
      getWriter: () => ({
        write: (chunk: Uint8Array) => new Promise<void>((done, fail) => {
          if (socket.destroyed) return fail(Object.assign(new Error("This socket has been ended by the other party"), { code: "EPIPE" }));
          socket.write(chunk, (error) => (error ? fail(error) : done()));
        }),
        releaseLock() {},
      }),
    },
    remoteAddress: socket.remoteAddress,
    tls: tls ? { authorized: tls.authorized, version: tls.getProtocol() ?? undefined, name: tls.getCipher()?.name } : undefined,
  };
}

/** resolves once connected (and, for TLS, verified); a failure rejects with Node's error and destroys the socket */
function opening(socket: Socket, event: "connect" | "secureConnect", options: NodeMailSocketOptions): Promise<MailSocketInfo> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error) => { socket.destroy(); reject(error); };
    socket.once("error", failed);
    socket.once(event, () => {
      socket.off("error", failed);
      const tls = event === "secureConnect" ? (socket as TLSSocket) : null;
      if (tls && !tls.authorized && !options.allowInsecure) {
        const error = tls.authorizationError ?? new Error("The server's certificate wasn't verified");
        return failed(Object.assign(error instanceof Error ? error : new Error(String(error)), { code: (error as { code?: string }).code ?? "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }));
      }
      socket.pause();
      resolve(info(socket, tls));
    });
  });
}

const wrap = (socket: Socket, opened: Promise<MailSocketInfo>): MailSocket => ({
  opened,
  closed: new Promise((done) => socket.once("close", done)),
  close: () => end(socket),
});

/**
 * Closes as a mail client should: what the server still sends is read and dropped (bytes left unread make the kernel
 * answer with a reset), our side ends with a FIN, and a peer that never closes is cut after a moment.
 */
function end(socket: Socket): void {
  if (socket.destroyed) return;
  // a "readable" listener keeps the stream paused whatever resume() says: the reader's goes first (a pending read
  // still ends with the stream's end or close)
  socket.removeAllListeners("readable");
  socket.on("data", () => {});
  socket.resume();
  socket.end();
  const cut = setTimeout(() => socket.destroy(), 2000);
  cut.unref?.();
  socket.once("close", () => clearTimeout(cut));
}

const sockets = new WeakMap<MailSocket, Socket>();

export function nodeMailSockets(options: NodeMailSocketOptions = {}): MailSocketApi {
  const tlsOptions = (host: string, servername?: string) => ({
    servername: servernameOf(host, servername),
    rejectUnauthorized: !options.allowInsecure,
    ...(options.ca ? { ca: options.ca } : {}),
  });
  return {
    open({ host, port, secure, servername }) {
      const socket = secure ? tlsConnect({ host, port, ...tlsOptions(host, servername) }) : netConnect({ host, port });
      socket.pause();
      const made = wrap(socket, opening(socket, secure ? "secureConnect" : "connect", options));
      sockets.set(made, socket);
      return made;
    },
    upgrade(plain, { host, servername }) {
      const under = sockets.get(plain);
      if (!under) throw new Error("Not a socket this adapter opened");
      under.removeAllListeners("readable");
      const socket = tlsConnect({ socket: under, host, ...tlsOptions(host, servername) });
      socket.pause();
      const made = wrap(socket, opening(socket, "secureConnect", options));
      sockets.set(made, socket);
      return made;
    },
  };
}
