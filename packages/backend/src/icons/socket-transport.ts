/**
 * Sender icons over a host's own sockets (plan 445): the phone has no `node:https`, so this is the one GET of
 * node-transport.ts in plain TypeScript over two host functions. The name is resolved once, every answer must be public
 * (refused, not filtered, as node-transport's lookup), and the socket connects to an address from that answer with TLS
 * verified for the URL's host: nothing resolves the name again between the check and the connection. HTTP/1.1, one
 * request per connection, `Connection: close`; redirects come back to the fetcher, which checks every hop.
 */
import { ICON_HEADERS, IconNetworkError, isPublicAddress, type IconRequest, type IconResponse, type IconTransport } from "./transport";

/** A connected, verified TLS socket: reads only when asked (null at the end), closed by whoever opened it. */
export interface ByteSocket {
  read(): Promise<Uint8Array | null>;
  write(bytes: Uint8Array): Promise<void>;
  close(): void;
}

export interface IconSockets {
  /** every address the name resolves to, as numeric strings */
  resolve(host: string): Promise<string[]>;
  /**
   * TCP to the numeric `address`, then TLS with SNI and the certificate checked for `serverName`, verified before it
   * resolves; given up by the host itself after `timeoutMs`
   */
  connect(address: string, port: number, serverName: string, timeoutMs: number): Promise<ByteSocket>;
}

export interface SocketIconTransportOptions {
  /** tests only: the fixture's port (the fetcher allows the default port alone) */
  port?: number;
  /** tests only: let a fixture on loopback through the address check */
  allowAddress?: (ip: string) => boolean;
}

/** a status line and headers past this are no site Terno reads an icon from */
export const HEAD_MAX = 16 * 1024;
/** a chunk's size line, or a trailer's line, past this isn't HTTP Terno reads */
const LINE_MAX = 1024;
/** all of a chunked body's framing (size lines, extensions, trailer): a stream of one-byte chunks is cut off here */
const FRAMING_MAX = 64 * 1024;
/** interim answers (103 Early Hints) skipped before the final one */
const INTERIM_MAX = 4;
/** addresses tried when the first won't connect (the rest of a long answer aren't) */
const ADDRESSES_TRIED = 2;

/** the addresses tried, in order: the first answer, then the first of the other family if there is one (a broken IPv6 route doesn't cost a working IPv4 one its turn) */
export function addressesToTry(addresses: string[]): string[] {
  const first = addresses[0];
  if (first === undefined) return [];
  const v6 = (a: string) => a.includes(":");
  const other = addresses.find((a) => v6(a) !== v6(first)) ?? addresses[1];
  return (other === undefined ? [first] : [first, other]).slice(0, ADDRESSES_TRIED);
}

const CRLF2 = [13, 10, 13, 10];

function indexOfHeadEnd(bytes: Uint8Array, from: number): number {
  for (let i = Math.max(0, from); i + 3 < bytes.length; i++) if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i;
  return -1;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

interface Head {
  status: number;
  headers: Map<string, string>;
}

function parseHead(text: string): Head {
  const lines = text.split("\r\n");
  const m = /^HTTP\/1\.[01] (\d{3})(?: |$)/.exec(lines[0] ?? "");
  if (!m) throw new IconNetworkError("network", "not an HTTP answer");
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    // a repeated header is joined, as Node does (a repeated Content-Length that differs is refused below)
    headers.set(name, headers.has(name) ? `${headers.get(name)}, ${value}` : value);
  }
  return { status: Number(m[1]), headers };
}

/** Reads the socket as a stream of bytes, with what was read past the head kept for the body. */
class Reader {
  private buffered: Uint8Array;
  constructor(
    private readonly socket: ByteSocket,
    rest: Uint8Array,
  ) {
    this.buffered = rest;
  }
  /** the next bytes, or null at the end */
  async next(): Promise<Uint8Array | null> {
    if (this.buffered.length) {
      const out = this.buffered;
      this.buffered = new Uint8Array(0);
      return out;
    }
    return this.socket.read();
  }
  unread(bytes: Uint8Array): void {
    this.buffered = concat(bytes, this.buffered);
  }
}

class TooLarge extends Error {}

/** A chunked body, decoded; over `max` bytes it stops at once. */
async function chunked(r: Reader, max: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  let pending: Uint8Array = new Uint8Array(0);
  let framing = 0;
  const line = async (): Promise<string> => {
    for (;;) {
      const at = pending.findIndex((b, i) => b === 13 && pending[i + 1] === 10);
      // the cap holds however the bytes were split into reads
      if (at > LINE_MAX || (at < 0 && pending.length > LINE_MAX)) throw new IconNetworkError("network", "a chunk's framing line is too long");
      if (at >= 0) {
        framing += at + 2;
        if (framing > FRAMING_MAX) throw new IconNetworkError("network", "the body's chunk framing is too long");
        const text = new TextDecoder().decode(pending.subarray(0, at));
        pending = pending.subarray(at + 2);
        return text;
      }
      const more = await r.next();
      if (!more) throw new IconNetworkError("network", "the body ended early");
      pending = concat(pending, more);
    }
  };
  for (;;) {
    const sizeText = (await line()).split(";")[0]!.trim();
    if (!/^[0-9a-fA-F]{1,8}$/.test(sizeText)) throw new IconNetworkError("network", "a chunk's size isn't a number");
    const n = Number.parseInt(sizeText, 16);
    if (n === 0) {
      // the trailer, read to its empty line (its fields aren't used)
      for (let i = 0; (await line()) !== ""; i++) if (i >= 32) throw new IconNetworkError("network", "the trailer is too long");
      return joined(parts, size);
    }
    if (size + n > max) throw new TooLarge();
    let left = n;
    while (left > 0) {
      if (pending.length === 0) {
        const more = await r.next();
        if (!more) throw new IconNetworkError("network", "the body ended early");
        pending = more;
      }
      const take = pending.subarray(0, left);
      parts.push(take);
      size += take.length;
      left -= take.length;
      pending = pending.subarray(take.length);
    }
    // the chunk's own CRLF
    if ((await line()) !== "") throw new IconNetworkError("network", "a chunk didn't end where it said");
  }
}

function joined(parts: Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A body of a known length, or read until the server closes; over `max` bytes it stops at once. */
async function plain(r: Reader, max: number, length: number | null): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    if (length !== null && size >= length) break;
    const more = await r.next();
    if (!more) {
      if (length !== null) throw new IconNetworkError("network", "the body ended early");
      break;
    }
    const take = length !== null ? more.subarray(0, length - size) : more;
    size += take.length;
    if (size > max) throw new TooLarge();
    parts.push(take);
  }
  return joined(parts, size);
}

function requestBytes(r: IconRequest): Uint8Array {
  const lines = [`GET ${r.url.pathname || "/"}${r.url.search} HTTP/1.1`, `host: ${r.url.host}`, ...Object.entries({ ...ICON_HEADERS, accept: r.accept }).map(([k, v]) => `${k}: ${v}`), "connection: close", "", ""];
  return new TextEncoder().encode(lines.join("\r\n"));
}

/** The transport for a host with sockets of its own (the phone). */
export function socketIconTransport(sockets: IconSockets, o: SocketIconTransportOptions = {}): IconTransport {
  const allowed = o.allowAddress ?? isPublicAddress;

  /** the checked name's socket; `stop` aborted (the deadline, the caller) means nothing more is started, and a late one is closed */
  async function open(host: string, stop: AbortSignal, deadlineAt: number): Promise<ByteSocket> {
    let addresses: string[];
    try {
      addresses = await sockets.resolve(host);
    } catch (error) {
      throw new IconNetworkError("network", error instanceof Error ? error.message : String(error));
    }
    // every address must be public: a name with one private answer is refused, not filtered
    if (addresses.length === 0 || !addresses.every(allowed)) throw new IconNetworkError("address", `${host} resolves to an address icons never go to`);
    let last: unknown = null;
    const tried = addressesToTry(addresses);
    for (const [i, address] of tried.entries()) {
      if (stop.aborted) break;
      // with another address still to try, the first gets half of what's left
      const left = Math.max(1, deadlineAt - Date.now());
      try {
        const socket = await sockets.connect(address, o.port ?? 443, host, i < tried.length - 1 ? Math.max(1, Math.floor(left / 2)) : left);
        if (stop.aborted) {
          socket.close();
          break;
        }
        return socket;
      } catch (error) {
        last = error;
      }
    }
    throw new IconNetworkError("network", last instanceof Error ? last.message : "couldn't connect");
  }

  /** the final answer's head (interim 1xx answers skipped), and the bytes read past it */
  async function readHead(socket: ByteSocket): Promise<{ head: Head; rest: Uint8Array }> {
    let buffer: Uint8Array = new Uint8Array(0);
    for (let interim = 0; ; interim++) {
      let end = indexOfHeadEnd(buffer, 0);
      while (end < 0) {
        if (buffer.length > HEAD_MAX) throw new IconNetworkError("network", "the answer's headers are too long");
        const more = await socket.read();
        if (!more) throw new IconNetworkError("network", "the site closed before answering");
        const from = buffer.length - 3;
        buffer = concat(buffer, more);
        end = indexOfHeadEnd(buffer, from);
      }
      if (end > HEAD_MAX) throw new IconNetworkError("network", "the answer's headers are too long");
      const head = parseHead(new TextDecoder().decode(buffer.subarray(0, end)));
      buffer = buffer.subarray(end + CRLF2.length);
      if (head.status >= 200 || head.status < 100) return { head, rest: buffer };
      // 101 is an upgrade Terno never asked for
      if (head.status === 101 || interim >= INTERIM_MAX) throw new IconNetworkError("network", "the site didn't give a final answer");
    }
  }

  async function exchange(r: IconRequest, socket: ByteSocket): Promise<IconResponse> {
    await socket.write(requestBytes(r));
    const { head: { status, headers }, rest } = await readHead(socket);
    // a redirect's or an error's body is never read: the connection closes now (a site could stream one forever)
    if (status >= 300 && status < 400) return { status, location: headers.get("location") ?? null, bytes: null, tooLarge: false };
    if (status !== 200) return { status, location: null, bytes: null, tooLarge: false };
    const encoding = headers.get("content-encoding")?.toLowerCase();
    if (encoding && encoding !== "identity") throw new IconNetworkError("network", "the site sent an encoding Terno didn't ask for");
    const transfer = headers.get("transfer-encoding")?.toLowerCase();
    const declared = headers.get("content-length");
    // framing that could be read two ways is read neither way (RFC 9112 §6.3)
    if (transfer && declared !== undefined) throw new IconNetworkError("network", "the answer gives both a length and a transfer encoding");
    const reader = new Reader(socket, rest);
    try {
      let body: Uint8Array;
      if (transfer) {
        if (transfer !== "chunked") throw new IconNetworkError("network", "the site sent a transfer encoding Terno doesn't read");
        body = await chunked(reader, r.maxBytes);
      } else {
        let length: number | null = null;
        if (declared !== undefined) {
          // a repeated length is joined with commas: the same number again is one length, a different one is refused
          const values = new Set(declared.split(",").map((v) => v.trim()));
          const only = values.size === 1 ? [...values][0]! : "";
          if (!/^\d{1,12}$/.test(only)) throw new IconNetworkError("network", "the answer's length isn't one number");
          length = Number(only);
          if (length > r.maxBytes) return { status, location: null, bytes: null, tooLarge: true };
        }
        body = await plain(reader, r.maxBytes, length);
      }
      return { status, location: null, bytes: body, tooLarge: false };
    } catch (error) {
      if (error instanceof TooLarge) return { status, location: null, bytes: null, tooLarge: true };
      throw error;
    }
  }

  return {
    get(r: IconRequest): Promise<IconResponse> {
      return new Promise<IconResponse>((resolve, reject) => {
        let settled = false;
        let socket: ByteSocket | null = null;
        // the deadline and the caller's abort both stop it: nothing is started after either
        const stop = new AbortController();
        const deadlineAt = Date.now() + r.timeoutMs;
        const finish = (f: () => void) => {
          if (settled) return;
          settled = true;
          stop.abort();
          clearTimeout(deadline);
          r.signal.removeEventListener("abort", onAbort);
          socket?.close();
          f();
        };
        // the whole request: DNS, connect, TLS and body (a trickle of bytes doesn't keep it alive)
        const deadline = setTimeout(() => finish(() => reject(new IconNetworkError("timeout", `no answer in ${r.timeoutMs} ms`))), r.timeoutMs);
        const onAbort = () => finish(() => reject(new IconNetworkError("network", "aborted")));
        if (r.signal.aborted) return onAbort();
        r.signal.addEventListener("abort", onAbort, { once: true });
        void (async () => {
          try {
            const s = await open(r.url.hostname, stop.signal, deadlineAt);
            // the deadline or an abort can land between open's last check and here: the socket is closed, not lost
            if (settled) {
              s.close();
              return;
            }
            socket = s;
            const res = await exchange(r, s);
            finish(() => resolve(res));
          } catch (error) {
            finish(() => reject(error instanceof IconNetworkError ? error : new IconNetworkError("network", error instanceof Error ? error.message : String(error))));
          }
        })();
      });
    },
  };
}
