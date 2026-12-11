// Plan 387: imapflow runs where the phone's engine runs. The committed bundle (imapflow.phone.js, from build.ts) is evaluated in a context with only
// what Hermes and React Native give (no require, process, Buffer or Node timers), and drives real IMAP sessions over the
// mail socket interface (mail-socket.ts). Here the socket's far end is imapkit's in-memory server, standing in for the
// native module's TCP+TLS: implicit TLS, STARTTLS on a cleartext port, LIST, SELECT, APPEND, FETCH with bodies, flags,
// SEARCH, two sessions at once and IDLE hearing the other's APPEND.
import { gzipSync } from "node:zlib";
import vm from "node:vm";
import { transform } from "esbuild";
import imapkit from "imapkit";
import { afterEach, describe, expect, it } from "vitest";
import type { MailSocket, MailSocketApi, MailSocketInfo, MailSocketOptions, MailSocketReader } from "../mail-socket";
import { isNetworkError } from "../net-errors";
import { buildPhoneImapflow, committedPhoneImapflow } from "./build";

type Bundle = { ImapFlow: typeof import("imapflow").ImapFlow; createStreamsTransport: typeof import("imapflow").createStreamsTransport; Buffer: { from(text: string): Uint8Array } };

/** The committed bundle, evaluated as Hermes would run it: React Native's globals, timers that return numbers, nothing of Node's. */
async function evaluate(): Promise<{ exports: Bundle; context: vm.Context }> {
  // the module is ESM (Metro reads it so); the context runs scripts, so its exports become module.exports
  const { code: js } = await transform(committedPhoneImapflow(), { format: "cjs", loader: "js" });
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let next = 1;
  const keep = (t: ReturnType<typeof setTimeout>) => (timers.set(next, t), next++);
  const forget = (id: number) => (clearTimeout(timers.get(id)), timers.delete(id));
  const hermes = {
    console, TextEncoder, TextDecoder, URL, AbortController, AbortSignal, queueMicrotask,
    // polyfills.ts installs the device's CSPRNG (expo-crypto)
    crypto: { getRandomValues: (a: Uint8Array) => globalThis.crypto.getRandomValues(a), randomUUID: () => globalThis.crypto.randomUUID() },
    setTimeout: (fn: () => void, ms?: number) => keep(setTimeout(fn, ms)),
    clearTimeout: forget,
    setInterval: (fn: () => void, ms?: number) => keep(setInterval(fn, ms)),
    clearInterval: (id: number) => (clearInterval(timers.get(id)), timers.delete(id)),
    // React Native's own, a macrotask
    setImmediate: (fn: () => void) => keep(setTimeout(fn, 0)),
    clearImmediate: forget,
  };
  const module = { exports: {} as Bundle };
  const context = vm.createContext({ ...hermes, module, exports: module.exports });
  vm.runInContext(`globalThis.globalThis = globalThis;\n${js}`, context, { filename: "imapflow.phone.js" });
  expect(vm.runInContext("[typeof require, typeof process, typeof Buffer, typeof global]", context)).toEqual(["undefined", "undefined", "undefined", "undefined"]);
  return { exports: module.exports, context };
}

/**
 * The native module's part, played by imapkit's in-memory connection: one queue of the server's bytes per connection,
 * read by the cleartext socket and, after STARTTLS, by the TLS one over it (imapkit then counts the session as encrypted).
 */
function imapkitSockets(server: ReturnType<typeof imapkit>) {
  const opened: { secure: boolean; upgraded: boolean }[] = [];
  type End = ReturnType<ReturnType<typeof imapkit>["connect"]>;
  const lines = { sent: [] as string[] };
  const socketOver = (end: End, queue: { chunks: Uint8Array[]; ended: boolean; wake: (() => void) | null }, tls: boolean): MailSocket => {
    const reader: MailSocketReader = {
      async read() {
        while (!queue.chunks.length && !queue.ended) await new Promise<void>((done) => (queue.wake = done));
        const value = queue.chunks.shift();
        return value ? { done: false, value } : { done: true };
      },
      releaseLock() {},
    };
    const info: MailSocketInfo = {
      readable: { getReader: () => reader },
      writable: {
        getWriter: () => ({
          async write(chunk: Uint8Array) {
            lines.sent.push(...new TextDecoder().decode(chunk).split("\r\n").filter(Boolean));
            end.write(globalThis.Buffer.from(chunk));
          },
          releaseLock() {},
        }),
      },
      remoteAddress: "127.0.0.1",
      ...(tls ? { tls: { authorized: true, version: "TLSv1.3", name: "TLS_AES_128_GCM_SHA256" } } : {}),
    };
    return { opened: Promise.resolve(info), close: () => end.end() };
  };
  const queues = new WeakMap<MailSocket, { end: End; queue: Parameters<typeof socketOver>[1]; at: number }>();
  const api: MailSocketApi = {
    open(options: MailSocketOptions) {
      const end = server.connect({ secure: options.secure });
      const queue = { chunks: [] as Uint8Array[], ended: false, wake: null as (() => void) | null };
      const flush = () => { const w = queue.wake; queue.wake = null; w?.(); };
      end.on("data", (chunk: Uint8Array) => { queue.chunks.push(new Uint8Array(chunk)); flush(); });
      end.on("end", () => { queue.ended = true; flush(); });
      end.on("close", () => { queue.ended = true; flush(); });
      opened.push({ secure: options.secure, upgraded: false });
      const socket = socketOver(end, queue, options.secure);
      queues.set(socket, { end, queue, at: opened.length - 1 });
      return socket;
    },
    upgrade(socket) {
      const held = queues.get(socket)!;
      opened[held.at]!.upgraded = true;
      return socketOver(held.end, held.queue, true);
    },
  };
  return { api, opened, lines };
}

const RAW = (subject: string) => ["From: Ana <ana@example.test>", "To: Test <test@example.test>", `Subject: ${subject}`,
  `Message-ID: <${subject.replace(/\W/g, "")}@phone.example.test>`, "Date: Thu, 10 Dec 2026 09:00:00 +0000",
  "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit", "", "Café à 9h — hasta luego", ""].join("\r\n");

let stop: (() => Promise<void>) | null = null;
afterEach(async () => { await stop?.(); stop = null; });

describe("imapflow on the phone (plan 387)", () => {
  it("the committed module is what the build makes now (else: pnpm --filter @terno/mail imapflow:phone), with nothing of Node's left", async () => {
    const { js, metafile, standIns } = await buildPhoneImapflow();
    expect(js === committedPhoneImapflow()).toBe(true);
    // the charsets are the stand-in's: neither iconv-lite's tables nor encoding-japanese's are inside
    expect(Object.keys(metafile.inputs).filter((i) => /iconv-lite|encoding-japanese/.test(i))).toEqual([]);
    // nothing left to import: every module is inside
    expect(Object.values(metafile.outputs).flatMap((o) => o.imports.filter((i) => i.external).map((i) => i.path))).toEqual([]);
    expect(Object.keys(metafile.inputs).some((i) => /(^|\/)node:/.test(i))).toBe(false);
    // every Node module imapflow's graph asks for got its stand-in, and these are all of them
    expect([...new Set(standIns.map((s) => s.split(" ← ")[0]))].sort()).toEqual(["buffer", "crypto", "dns", "events", "net", "path", "stream", "tls", "zlib"]);
    console.info(`imapflow.phone.js: ${(js.length / 1024).toFixed(0)} KB minified, ${(gzipSync(js).length / 1024).toFixed(0)} KB gzipped`);
  }, 60_000);

  it("runs IMAP sessions over the mail socket in a context without Node", async () => {
    const { exports: phone } = await evaluate();
    const server = imapkit({
      plugins: ["STARTTLS", "IDLE", "MOVE", "UIDPLUS", "SPECIAL-USE", "ENABLE", "CONDSTORE", "COMPRESS"],
      storage: { INBOX: {}, "": { separator: "/", folders: { Sent: { "special-use": "\\Sent" }, Archive: { "special-use": "\\Archive" } } } },
    } as Parameters<typeof imapkit>[0]);
    const sockets = imapkitSockets(server);
    const transport = phone.createStreamsTransport(sockets.api);
    const client = (secure: boolean) => {
      const c = new phone.ImapFlow({
        host: "imap.example.test", port: secure ? 993 : 143, secure, doSTARTTLS: secure ? undefined : true,
        auth: { user: "testuser", pass: "testpass" }, logger: false, transport, connectionTimeout: 5000,
      });
      c.on("error", () => {});
      return c;
    };
    const tls = client(true);
    const starttls = client(false);
    stop = async () => { await Promise.allSettled([tls.logout(), starttls.logout()]); };

    await tls.connect();
    await starttls.connect();
    // the cleartext connection was upgraded before LOGIN; COMPRESS was never asked for (no streaming DEFLATE here)
    expect(sockets.opened).toEqual([{ secure: true, upgraded: false }, { secure: false, upgraded: true }]);
    const starttlsAt = sockets.lines.sent.findIndex((l) => l.endsWith(" STARTTLS"));
    expect(starttlsAt).toBeGreaterThan(-1);
    // the STARTTLS session's LOGIN came after it (the TLS session's own LOGIN came before, on its own connection)
    expect(sockets.lines.sent.slice(starttlsAt).some((l) => / LOGIN /.test(l))).toBe(true);
    expect(sockets.lines.sent.some((l) => / COMPRESS /.test(l))).toBe(false);

    const folders = (await tls.list()).map((f) => [f.path, f.specialUse ?? null]);
    expect(folders).toEqual(expect.arrayContaining([["INBOX", "\\Inbox"], ["Sent", "\\Sent"], ["Archive", "\\Archive"]]));

    // IDLE on one session hears the other's APPEND
    await starttls.mailboxOpen("INBOX");
    const heard = new Promise<number>((done) => starttls.on("exists", (e: { count: number }) => done(e.count)));
    const idling = starttls.idle();

    const appended = await tls.append("INBOX", phone.Buffer.from(RAW("Hola desde el teléfono")), ["\\Seen"]);
    expect(appended && appended.uid).toBe(1);
    await tls.append("INBOX", phone.Buffer.from(RAW("Second")));
    expect(await heard).toBeGreaterThanOrEqual(1);
    void idling;

    const lock = await tls.getMailboxLock("INBOX");
    try {
      const messages: { uid: number; subject?: string; flags: string[]; source: string }[] = [];
      for await (const m of tls.fetch("1:*", { uid: true, envelope: true, flags: true, source: true }, { uid: true })) {
        messages.push({ uid: m.uid, subject: m.envelope?.subject, flags: [...(m.flags ?? [])], source: new TextDecoder().decode(m.source) });
      }
      expect(messages.map((m) => [m.uid, m.subject, m.flags])).toEqual([[1, "Hola desde el teléfono", ["\\Seen"]], [2, "Second", []]]);
      expect(messages[0]!.source).toContain("Café à 9h — hasta luego");

      await tls.messageFlagsAdd("2", ["\\Flagged"], { uid: true });
      expect(await tls.search({ flagged: true }, { uid: true })).toEqual([2]);
      await tls.messageMove("1", "Archive", { uid: true });
      expect(await tls.search({ all: true }, { uid: true })).toEqual([2]);
    } finally {
      lock.release();
    }
    expect(await tls.status("Archive", { messages: true })).toMatchObject({ messages: 1 });
  }, 30_000);

  it("refuses to log in when the server doesn't offer STARTTLS, and a refused connection reads as a network failure", async () => {
    const { exports: phone } = await evaluate();
    const server = imapkit({ plugins: ["IDLE"], storage: { INBOX: {} } } as Parameters<typeof imapkit>[0]);
    const sockets = imapkitSockets(server);
    const plain = new phone.ImapFlow({
      host: "imap.example.test", port: 143, secure: false, doSTARTTLS: true, auth: { user: "testuser", pass: "testpass" },
      logger: false, transport: phone.createStreamsTransport(sockets.api), connectionTimeout: 5000,
    });
    plain.on("error", () => {});
    await expect(plain.connect()).rejects.toThrow();
    // the password never went out over the cleartext connection
    expect(sockets.lines.sent.some((l) => / (LOGIN|AUTHENTICATE) /.test(l))).toBe(false);
    plain.close();

    const refusing: MailSocketApi = {
      open: () => ({ opened: Promise.reject(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })), close() {} }),
    };
    const refused = new phone.ImapFlow({
      host: "imap.example.test", port: 993, secure: true, auth: { user: "testuser", pass: "testpass" },
      logger: false, transport: phone.createStreamsTransport(refusing), connectionTimeout: 5000,
    });
    refused.on("error", () => {});
    const error = await refused.connect().then(() => null, (e: unknown) => e);
    expect(error).toMatchObject({ code: "ECONNREFUSED" });
    expect(isNetworkError(error)).toBe(true);
  }, 30_000);

  it("folder names in UTF-7-IMAP go through the charset stand-in both ways", async () => {
    const { exports: phone } = await evaluate();
    const server = imapkit({ plugins: ["SPECIAL-USE"], storage: { INBOX: {}, "": { separator: "/", folders: {} } } } as Parameters<typeof imapkit>[0]);
    const sockets = imapkitSockets(server);
    const c = new phone.ImapFlow({
      host: "imap.example.test", port: 993, secure: true, auth: { user: "testuser", pass: "testpass" },
      logger: false, transport: phone.createStreamsTransport(sockets.api), connectionTimeout: 5000,
    });
    c.on("error", () => {});
    stop = async () => { await c.logout().catch(() => {}); };
    await c.connect();
    await c.mailboxCreate("Entwürfe & Café");
    expect(sockets.lines.sent.some((l) => l.includes('"Entw&APw-rfe &- Caf&AOk-"'))).toBe(true);
    expect((await c.list()).map((f) => f.path)).toContain("Entwürfe & Café");
  }, 30_000);
});
