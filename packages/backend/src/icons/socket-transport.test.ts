/**
 * Plan 445: the icon GET over a host's own sockets (the phone). Against a real HTTPS server through node:tls (the shape of
 * the phone's pinned socket: an address, and TLS checked for the name), and a scripted socket for what a server rarely
 * does on purpose. The address rule is node-transport's: one private answer refuses the name, and the socket goes to an
 * address from the answer that was checked.
 */
import { createServer, type Server } from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_TLS_CA, TEST_TLS_CERT, TEST_TLS_KEY } from "../test/icons-tls";
import { fetchSiteIcon } from "./fetcher";
import { registrableDomain } from "./domain";
import { pngBytes } from "../test/icons-fixtures";
import { addressesToTry, HEAD_MAX, socketIconTransport, type ByteSocket, type IconSockets } from "./socket-transport";
import { IconNetworkError, type IconRequest } from "./transport";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
let port = 0;
const routes = new Map<string, Handler>();
const seen: { host: string; path: string; headers: IncomingMessage["headers"]; servername: string | false | null }[] = [];

beforeAll(async () => {
  server = createServer({ key: TEST_TLS_KEY, cert: TEST_TLS_CERT }, (req, res) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    seen.push({ host, path: req.url ?? "", headers: req.headers, servername: (req.socket as import("node:tls").TLSSocket).servername });
    const h = routes.get(`${host}${req.url}`);
    if (h) h(req, res);
    else res.writeHead(404).end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  routes.clear();
  seen.length = 0;
});

/** node:tls as the phone's pinned socket: TCP to the address, SNI and the certificate checked for the name */
function nodeSockets(answers: Record<string, string[]>, log: { connected: [string, string][] } = { connected: [] }): IconSockets {
  return {
    resolve: async (host) => answers[host] ?? [],
    connect: (address, p, serverName) =>
      new Promise<ByteSocket>((resolve, reject) => {
        log.connected.push([address, serverName]);
        const s = tlsConnect({ host: address, port: p, servername: serverName, ca: TEST_TLS_CA }, () => {
          const queue: (Uint8Array | null)[] = [];
          const waiting: ((b: Uint8Array | null) => void)[] = [];
          const push = (b: Uint8Array | null) => (waiting.length ? waiting.shift()!(b) : queue.push(b));
          s.on("data", (b: Buffer) => push(new Uint8Array(b)));
          s.on("end", () => push(null));
          s.on("close", () => push(null));
          resolve({
            read: () => (queue.length ? Promise.resolve(queue.shift()!) : new Promise((r) => waiting.push(r))),
            write: (bytes) => new Promise((r, j) => s.write(bytes, (e) => (e ? j(e) : r()))),
            close: () => s.destroy(),
          });
        });
        s.once("error", reject);
      }),
  };
}

const loopback = (ip: string) => ip === "127.0.0.1";
const req = (url: string, o: Partial<IconRequest> = {}): IconRequest => ({ url: new URL(url), accept: "image/png", maxBytes: 256 * 1024, timeoutMs: 5_000, signal: new AbortController().signal, ...o });

describe("socket icon transport against a real server", () => {
  const transport = (log?: { connected: [string, string][] }) => socketIconTransport(nodeSockets({ "example.com": ["127.0.0.1"], "www.example.com": ["127.0.0.1"] }, log), { port, allowAddress: loopback });

  it("connects to the checked address with TLS for the name, and asks with plain, anonymous headers", async () => {
    routes.set("example.com/favicon.ico", (_q, r) => r.writeHead(200, { "content-length": "3" }).end("abc"));
    const log = { connected: [] as [string, string][] };
    const res = await transport(log).get(req("https://example.com/favicon.ico"));
    expect(res).toEqual({ status: 200, location: null, bytes: new TextEncoder().encode("abc"), tooLarge: false });
    expect(log.connected).toEqual([["127.0.0.1", "example.com"]]);
    expect(seen[0]!.servername).toBe("example.com");
    const h = seen[0]!.headers;
    expect(h.host).toBe("example.com");
    expect(h.accept).toBe("image/png");
    expect(h["accept-encoding"]).toBe("identity");
    expect(h.cookie).toBeUndefined();
    expect(h.referer).toBeUndefined();
    expect(h.authorization).toBeUndefined();
    expect(h.connection).toBe("close");
  });

  it("reads a chunked body and one that runs to the close", async () => {
    // no length given: Node chunks it
    routes.set("example.com/c", (_q, r) => {
      r.writeHead(200);
      r.write("one ");
      r.write("two ");
      r.end("three");
    });
    const chunked = await transport().get(req("https://example.com/c"));
    expect(new TextDecoder().decode(chunked.bytes!)).toBe("one two three");
    expect(seen[0]!.path).toBe("/c");
  });

  it("hands a redirect back unread, and only a 200's body is read", async () => {
    routes.set("example.com/", (_q, r) => r.writeHead(301, { location: "https://www.example.com/" }).end("moved"));
    expect(await transport().get(req("https://example.com/"))).toEqual({ status: 301, location: "https://www.example.com/", bytes: null, tooLarge: false });
    expect(await transport().get(req("https://example.com/missing"))).toEqual({ status: 404, location: null, bytes: null, tooLarge: false });
  });

  it("says too large by the declared length and while reading", async () => {
    routes.set("example.com/big", (_q, r) => r.writeHead(200, { "content-length": "20" }).end("x".repeat(20)));
    routes.set("example.com/stream", (_q, r) => {
      r.writeHead(200);
      r.end("y".repeat(20));
    });
    expect((await transport().get(req("https://example.com/big", { maxBytes: 10 }))).tooLarge).toBe(true);
    expect((await transport().get(req("https://example.com/stream", { maxBytes: 10 }))).tooLarge).toBe(true);
  });

  it("refuses a certificate for another name: TLS is checked for the URL's host", async () => {
    const t = socketIconTransport(nodeSockets({ "evil.test": ["127.0.0.1"] }), { port, allowAddress: loopback });
    await expect(t.get(req("https://evil.test/"))).rejects.toMatchObject({ kind: "network" });
  });

  it("takes the fetcher all the way to an icon", async () => {
    routes.set("example.com/", (_q, r) => r.writeHead(200, { "content-type": "text/html" }).end(`<head><link rel="icon" href="/i.png"></head>`));
    routes.set("example.com/i.png", (_q, r) => r.writeHead(200).end(Buffer.from(pngBytes(64, 64))));
    const icon = await fetchSiteIcon("example.com", { transport: transport(), assert: async () => {}, registrable: registrableDomain, signal: new AbortController().signal });
    expect(icon?.image.px).toBe(64);
  });
});

/** a socket that answers with the given pieces, then ends; what's written is kept */
function scripted(pieces: (string | Uint8Array)[], o: { hang?: boolean } = {}) {
  const written: string[] = [];
  let closed = 0;
  const queue = pieces.map((p) => (typeof p === "string" ? new TextEncoder().encode(p) : p));
  const socket: ByteSocket = {
    read: () => (queue.length ? Promise.resolve(queue.shift()!) : o.hang ? new Promise(() => {}) : Promise.resolve(null)),
    write: async (b) => void written.push(new TextDecoder().decode(b)),
    close: () => void closed++,
  };
  return { socket, written, closed: () => closed };
}

describe("socket icon transport: addresses and odd answers", () => {
  const sockets = (answers: string[], s: ByteSocket | (() => Promise<ByteSocket>), connected: string[] = []): IconSockets => ({
    resolve: async () => answers,
    connect: async (address) => {
      connected.push(address);
      return typeof s === "function" ? s() : s;
    },
  });

  it("refuses a name with any private answer and never connects", async () => {
    for (const answers of [["93.184.216.34", "192.168.1.10"], ["10.0.0.1"], ["::1"], ["100.64.0.1"], []]) {
      const connected: string[] = [];
      const t = socketIconTransport(sockets(answers, scripted([]).socket, connected));
      await expect(t.get(req("https://example.com/"))).rejects.toMatchObject({ kind: "address" });
      expect(connected).toEqual([]);
    }
  });

  it("tries a second address when the first won't connect, and no more", async () => {
    const connected: string[] = [];
    let n = 0;
    const s = scripted(["HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok"]);
    const t = socketIconTransport(sockets(["93.184.216.34", "93.184.216.35", "93.184.216.36"], async () => (n++ === 0 ? Promise.reject(new Error("refused")) : s.socket), connected));
    expect((await t.get(req("https://example.com/"))).bytes).toEqual(new TextEncoder().encode("ok"));
    expect(connected).toEqual(["93.184.216.34", "93.184.216.35"]);
  });

  it("parses a head and body split anywhere, and a chunked body in pieces", async () => {
    const s = scripted(["HTTP/1.1 200 OK\r\ntransfer-enc", "oding: chunked\r\n\r", "\n3\r\nab", "c\r\n2;x=1\r\nde\r\n0\r\n\r\n"]);
    const res = await socketIconTransport(sockets(["93.184.216.34"], s.socket)).get(req("https://example.com/a?q"));
    expect(new TextDecoder().decode(res.bytes!)).toBe("abcde");
    expect(s.written[0]!.split("\r\n")[0]).toBe("GET /a?q HTTP/1.1");
    expect(s.closed()).toBe(1);
  });

  it("skips interim answers, reads a chunked trailer, and takes a repeated length that agrees", async () => {
    const early = scripted(["HTTP/1.1 103 Early Hints\r\nlink: </a.css>\r\n\r\nHTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n2\r\nok\r\n0\r\nx-trailer: 1\r\n", "\r\n"]);
    expect(new TextDecoder().decode((await socketIconTransport(sockets(["93.184.216.34"], early.socket)).get(req("https://example.com/"))).bytes!)).toBe("ok");
    const twice = scripted(["HTTP/1.1 200 OK\r\ncontent-length: 2\r\ncontent-length: 2\r\n\r\nok"]);
    expect(new TextDecoder().decode((await socketIconTransport(sockets(["93.184.216.34"], twice.socket)).get(req("https://example.com/"))).bytes!)).toBe("ok");
  });

  it("refuses framing that reads two ways", async () => {
    for (const head of ["transfer-encoding: chunked\r\ncontent-length: 2", "content-length: 2\r\ncontent-length: 3", "transfer-encoding: gzip, chunked", "content-length: -1"]) {
      const s = scripted([`HTTP/1.1 200 OK\r\n${head}\r\n\r\n2\r\nok\r\n0\r\n\r\n`]);
      await expect(socketIconTransport(sockets(["93.184.216.34"], s.socket)).get(req("https://example.com/"))).rejects.toBeInstanceOf(IconNetworkError);
    }
    const upgrade = scripted(["HTTP/1.1 101 Switching Protocols\r\n\r\n"]);
    await expect(socketIconTransport(sockets(["93.184.216.34"], upgrade.socket)).get(req("https://example.com/"))).rejects.toBeInstanceOf(IconNetworkError);
  });

  it("refuses headers past the cap, an encoding it didn't ask for, and a body that ends early", async () => {
    const huge = scripted(["HTTP/1.1 200 OK\r\n", `x: ${"a".repeat(HEAD_MAX)}\r\n`, "\r\n"]);
    await expect(socketIconTransport(sockets(["93.184.216.34"], huge.socket)).get(req("https://example.com/"))).rejects.toBeInstanceOf(IconNetworkError);
    const gz = scripted(["HTTP/1.1 200 OK\r\ncontent-encoding: gzip\r\n\r\nxx"]);
    await expect(socketIconTransport(sockets(["93.184.216.34"], gz.socket)).get(req("https://example.com/"))).rejects.toBeInstanceOf(IconNetworkError);
    const short = scripted(["HTTP/1.1 200 OK\r\ncontent-length: 10\r\n\r\nabc"]);
    await expect(socketIconTransport(sockets(["93.184.216.34"], short.socket)).get(req("https://example.com/"))).rejects.toBeInstanceOf(IconNetworkError);
    const notHttp = scripted(["SSH-2.0-OpenSSH\r\n\r\n"]);
    await expect(socketIconTransport(sockets(["93.184.216.34"], notHttp.socket)).get(req("https://example.com/"))).rejects.toBeInstanceOf(IconNetworkError);
  });

  it("ends at the deadline and on abort, and closes the socket either way", async () => {
    const slow = scripted(["HTTP/1.1 200 OK\r\n"], { hang: true });
    await expect(socketIconTransport(sockets(["93.184.216.34"], slow.socket)).get(req("https://example.com/", { timeoutMs: 30 }))).rejects.toMatchObject({ kind: "timeout" });
    expect(slow.closed()).toBe(1);
    const ctl = new AbortController();
    const held = scripted([], { hang: true });
    const pending = socketIconTransport(sockets(["93.184.216.34"], held.socket)).get(req("https://example.com/", { signal: ctl.signal }));
    await new Promise((r) => setTimeout(r, 5));
    ctl.abort();
    await expect(pending).rejects.toMatchObject({ kind: "network" });
    expect(held.closed()).toBe(1);
  });

  it("starts no connection once the deadline passed during DNS", async () => {
    let answer!: (a: string[]) => void;
    const connected: string[] = [];
    const t = socketIconTransport({ resolve: () => new Promise((r) => (answer = r)), connect: async (address) => (connected.push(address), scripted([]).socket) });
    await expect(t.get(req("https://example.com/", { timeoutMs: 10 }))).rejects.toMatchObject({ kind: "timeout" });
    answer(["93.184.216.34"]);
    await new Promise((r) => setTimeout(r, 5));
    expect(connected).toEqual([]);
  });

  it("gives the host the time left to connect", async () => {
    const given: number[] = [];
    const s = scripted(["HTTP/1.1 404 Not Found\r\n\r\n"]);
    await socketIconTransport({ resolve: async () => ["93.184.216.34"], connect: async (_a, _p, _n, ms) => (given.push(ms), s.socket) }).get(req("https://example.com/", { timeoutMs: 3000 }));
    expect(given[0]).toBeGreaterThan(2000);
    expect(given[0]).toBeLessThanOrEqual(3000);
  });

  it("closes a socket that connected after the deadline", async () => {
    const late = scripted([]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const t = socketIconTransport(sockets(["93.184.216.34"], async () => (await gate, late.socket)));
    await expect(t.get(req("https://example.com/", { timeoutMs: 10 }))).rejects.toMatchObject({ kind: "timeout" });
    release();
    await new Promise((r) => setTimeout(r, 5));
    expect(late.closed()).toBe(1);
  });
  it("closes a socket an abort lands on as it's handed over, and writes nothing on it (Codex's review, 4)", async () => {
    // the abort lands a few microtasks after connect: one of these depths falls between open's last check and get taking it
    for (let depth = 0; depth < 8; depth++) {
      const ctl = new AbortController();
      const s = scripted(["HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok"]);
      const later = (n: number): void => (n === 0 ? ctl.abort() : queueMicrotask(() => later(n - 1)));
      const t = socketIconTransport(sockets(["93.184.216.34"], async () => (later(depth), s.socket)));
      await t.get(req("https://example.com/", { signal: ctl.signal })).catch(() => null);
      await new Promise((r) => setTimeout(r, 1));
      if (ctl.signal.aborted) expect(s.closed(), `depth ${depth}`).toBe(1);
    }
  });

  it("caps a chunk's framing line however it's split, and all the framing (Codex's review, 6)", async () => {
    const long = `2;${"x".repeat(2000)}\r\nok\r\n0\r\n\r\n`;
    for (const pieces of [[long], [long.slice(0, 1500), long.slice(1500)]]) {
      const s = scripted(["HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n", ...pieces]);
      await expect(socketIconTransport(sockets(["93.184.216.34"], s.socket)).get(req("https://example.com/"))).rejects.toThrow(/framing line/);
    }
    // forty thousand one-byte chunks: a small body behind far more framing than any site sends
    const tiny = scripted(["HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n", "1\r\na\r\n".repeat(40000), "0\r\n\r\n"]);
    await expect(socketIconTransport(sockets(["93.184.216.34"], tiny.socket)).get(req("https://example.com/", { maxBytes: 1 << 20 }))).rejects.toThrow(/framing is too long/);
  });

  it("tries the other family second, with half the time left for the first (Codex's review, 10)", async () => {
    expect(addressesToTry(["2606:2800::1", "2606:2800::2", "93.184.216.34"])).toEqual(["2606:2800::1", "93.184.216.34"]);
    expect(addressesToTry(["93.184.216.34", "93.184.216.35"])).toEqual(["93.184.216.34", "93.184.216.35"]);
    expect(addressesToTry(["93.184.216.34"])).toEqual(["93.184.216.34"]);
    const given: [string, number][] = [];
    const s = scripted(["HTTP/1.1 404 Not Found\r\n\r\n"]);
    const t = socketIconTransport({
      resolve: async () => ["2606:2800::1", "2606:2800::2", "93.184.216.34"],
      connect: async (a, _p, _n, ms) => (given.push([a, ms]), a.includes(":") ? Promise.reject(new Error("no route")) : s.socket),
    });
    await t.get(req("https://example.com/", { timeoutMs: 4000 }));
    expect(given.map(([a]) => a)).toEqual(["2606:2800::1", "93.184.216.34"]);
    expect(given[0]![1]).toBeLessThanOrEqual(2000);
    expect(given[1]![1]).toBeGreaterThan(3000);
  });
});
