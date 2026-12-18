// Plan 387: the portable SMTP client against smtp-server (and a scripted server where the timing of a drop matters),
// over the Node mail socket: AUTH PLAIN, LOGIN and CRAM-MD5 after a required STARTTLS, PIPELINING, recipients' outcomes,
// dot-stuffing, 8-bit and SMTPUTF8, the EHLO name, acceptance at DATA's 250, Bcc only in the envelope, verified TLS.
import { createRequire } from "node:module";
import { createServer, type Socket } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildRawPortable } from "./compose-portable";
import type { MailSocketApi } from "./mail-socket";
import { nodeMailSockets } from "./node-mail-socket";
import { dotStuffed } from "./smtp-client";
import { sendOverSmtp, verifyOverSmtp } from "./smtp-send";
import type { SmtpConfig } from "./smtp-outcomes";
import { smtpCertificates, startSmtpFixture } from "./test/smtp-starttls.fixture";
import { ProviderAuthError, ProviderError, type SendPayload } from "./types";

const { SMTPServer } = createRequire(new URL("../../backend/src/imap.int.test.ts", import.meta.url))("smtp-server") as typeof import("../../backend/node_modules/@types/smtp-server");
type ServerOptions = ConstructorParameters<typeof SMTPServer>[0];

let certificates: ReturnType<typeof smtpCertificates>;
const closes: (() => Promise<void>)[] = [];
beforeAll(() => { certificates = smtpCertificates(); });
afterAll(() => certificates?.close());
afterEach(async () => { for (const close of closes.splice(0)) await close(); });

const payload = (o: Partial<SendPayload> = {}): SendPayload => ({
  from: { name: "", email: "sender@example.test" }, to: [{ name: "", email: "recipient@example.test" }], cc: [], bcc: [],
  subject: "Synthetic", text: "Synthetic body", messageId: "client@example.test", inReplyTo: null, references: [], providerThreadId: null, ...o,
});
const portable = (p: SendPayload) => buildRawPortable(p, { smtp: true });

/** every write the client made, as text, per socket (pipelining shows as one write) */
function recording(api: MailSocketApi) {
  const writes: string[] = [];
  const wrap = (socket: ReturnType<MailSocketApi["open"]>) => ({
    ...socket,
    opened: socket.opened.then((info) => ({ ...info, writable: { getWriter: () => {
      const writer = info.writable.getWriter();
      return { write: (chunk: Uint8Array) => (writes.push(new TextDecoder().decode(chunk)), writer.write(chunk)), releaseLock: () => writer.releaseLock() };
    } } })),
    inner: socket,
  });
  const recorded: MailSocketApi = {
    open: (o) => wrap(api.open(o)),
    upgrade: (socket, o) => wrap(api.upgrade!((socket as unknown as { inner: ReturnType<MailSocketApi["open"]> }).inner, o)),
  };
  return { api: recorded, writes };
}

interface Received { from: string; args: Record<string, unknown>; to: string[]; body: Buffer; ehlo: string; secure: boolean; user?: string }

async function smtpServer(options: Partial<ServerOptions> = {}) {
  const received: Received[] = [];
  const logins: { method: string; user: string; secure: boolean }[] = [];
  const server = new SMTPServer({
    key: certificates.key, cert: certificates.cert, authMethods: ["PLAIN", "LOGIN", "CRAM-MD5"], logger: false, size: 25 * 1024 * 1024,
    onAuth(auth, session, cb) {
      logins.push({ method: auth.method, user: auth.username ?? "", secure: session.secure });
      const ok = (auth.method as string) === "CRAM-MD5" ? auth.validatePassword("synthetic-password") : auth.password === "synthetic-password";
      cb(ok ? null : Object.assign(new Error("Invalid"), { responseCode: 535 }), ok ? { user: auth.username } : undefined);
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => {
        const env = session.envelope;
        received.push({ from: (env.mailFrom as { address: string }).address, args: (env.mailFrom as { args: Record<string, unknown> }).args, to: env.rcptTo.map((r) => r.address), body: Buffer.concat(chunks), ehlo: session.hostNameAppearsAs, secure: session.secure });
        cb();
      });
    },
    ...options,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closes.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.server.address() as { port: number }).port;
  const config: SmtpConfig = { host: "127.0.0.1", port, secure: false, user: "synthetic-user", password: "synthetic-password" };
  return { received, logins, config };
}

/** a server that plays the lines it's given, for drops at exact points */
async function scripted(onLine: (line: string, socket: Socket, state: { data: boolean }) => void) {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    const state = { data: false };
    let buffer = "";
    socket.write("220 scripted ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      for (;;) {
        if (state.data) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          buffer = buffer.slice(end + 5);
          state.data = false;
          onLine(".", socket, state);
          continue;
        }
        const at = buffer.indexOf("\r\n");
        if (at < 0) return;
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        onLine(line, socket, state);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closes.push(() => new Promise<void>((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }));
  const port = (server.address() as { port: number }).port;
  return { config: { host: "127.0.0.1", port, secure: false, user: "u", password: "p", allowInsecure: true } satisfies SmtpConfig };
}

const basic = (line: string, socket: Socket, state: { data: boolean }) => {
  if (line.startsWith("EHLO")) socket.write("250-scripted\r\n250 AUTH PLAIN\r\n");
  else if (line.startsWith("AUTH")) socket.write("235 ok\r\n");
  else if (line.startsWith("MAIL") || line.startsWith("RCPT")) socket.write("250 ok\r\n");
  else if (line === "DATA") { state.data = true; socket.write("354 go\r\n"); }
  else return false;
  return true;
};

describe("the portable SMTP client (plan 387)", () => {
  it("requires AUTH for independent senders even when the relay accepts anonymous mail", async () => {
    const s = await smtpServer({ disabledCommands: ["AUTH"], authOptional: true });
    await expect(sendOverSmtp({ ...s.config, senderLive: () => true }, payload(), undefined,
      { sockets: nodeMailSockets({ ca: certificates.ca }), buildRaw: portable })).rejects.toMatchObject({ retryable: false });
    expect(s.received).toHaveLength(0);
  });

  it.each([true, false])("a revocation during the envelope stops the body (pipeline %s)", async (pipeline) => {
    let live = true;
    const s = await smtpServer({ hidePIPELINING: !pipeline, onMailFrom(_from, _session, cb) { live = false; cb(); } });
    const sockets = recording(nodeMailSockets({ ca: certificates.ca }));
    await expect(sendOverSmtp({ ...s.config, senderLive: () => live }, payload(), undefined,
      { sockets: sockets.api, buildRaw: portable })).rejects.toMatchObject({ retryable: false, ambiguous: false });
    expect(s.logins).toHaveLength(1);
    expect(sockets.writes.join("")).not.toContain("Synthetic body");
  });

  it.each(["PLAIN", "LOGIN", "CRAM-MD5"])("signs in with %s after a required STARTTLS, as [127.0.0.1], and pipelines the envelope", async (method) => {
    const s = await smtpServer({ authMethods: [method] });
    const sockets = recording(nodeMailSockets({ ca: certificates.ca }));
    const accepted = vi.fn();
    const result = await sendOverSmtp(s.config, payload({ to: [{ name: "", email: "a@example.test" }, { name: "", email: "b@example.test" }] }), { accepted }, { sockets: sockets.api, buildRaw: portable });
    expect(s.logins).toEqual([{ method, user: "synthetic-user", secure: true }]);
    expect(s.received).toHaveLength(1);
    expect(s.received[0]).toMatchObject({ ehlo: "[127.0.0.1]", secure: true, to: ["a@example.test", "b@example.test"] });
    expect(s.received[0]!.body.equals(Buffer.from(result.raw))).toBe(true);
    expect(result).toMatchObject({ rejected: [], outcomes: [{ email: "a@example.test", outcome: "accepted" }, { email: "b@example.test", outcome: "accepted" }] });
    expect(accepted).toHaveBeenCalledOnce();
    // PIPELINING: MAIL FROM, both RCPT TO and DATA left in one write
    expect(sockets.writes.some((w) => /^MAIL FROM:<sender@example\.test>\r\nRCPT TO:<a@example\.test>\r\nRCPT TO:<b@example\.test>\r\nDATA\r\n$/.test(w))).toBe(true);
    // no credentials before TLS: only EHLO and STARTTLS went in clear
    const starttls = sockets.writes.indexOf("STARTTLS\r\n");
    expect(sockets.writes.slice(0, starttls + 1)).toEqual(["EHLO [127.0.0.1]\r\n", "STARTTLS\r\n"]);
  });

  it("sends one command at a time without PIPELINING, and verify signs in and quits", async () => {
    const s = await smtpServer({ hidePIPELINING: true });
    const sockets = recording(nodeMailSockets({ ca: certificates.ca }));
    await sendOverSmtp(s.config, payload(), undefined, { sockets: sockets.api, buildRaw: portable });
    expect(sockets.writes).toEqual(expect.arrayContaining(["MAIL FROM:<sender@example.test>\r\n", "RCPT TO:<recipient@example.test>\r\n", "DATA\r\n"]));
    const verify = recording(nodeMailSockets({ ca: certificates.ca }));
    await verifyOverSmtp(s.config, { sockets: verify.api });
    expect(verify.writes.at(-1)).toBe("QUIT\r\n");
    expect(verify.writes.some((w) => w.startsWith("MAIL"))).toBe(false);
  });

  it("a refused password is a sign-in to redo (535) or a later retry (454), and nothing is submitted", async () => {
    for (const code of [535, 454]) {
      const s = await smtpServer({ onAuth: (_a, _s, cb) => cb(Object.assign(new Error("No"), { responseCode: code })) });
      const error = await sendOverSmtp(s.config, payload(), undefined, { sockets: nodeMailSockets({ ca: certificates.ca }), buildRaw: portable }).catch((e: unknown) => e);
      if (code === 535) expect(error).toBeInstanceOf(ProviderAuthError);
      else expect(error).toMatchObject({ retryable: true, deferred: true, ambiguous: false });
      expect(s.received).toEqual([]);
      await expect(verifyOverSmtp(s.config, { sockets: nodeMailSockets({ ca: certificates.ca }) })).rejects.toMatchObject({ code: "EAUTH", responseCode: code });
    }
  });

  it("reports each recipient: one refused, all deferred (retry), all refused (permanent)", async () => {
    const s = await smtpServer({ onRcptTo: (address, _s, cb) => cb(address.address.startsWith("no") ? Object.assign(new Error("refused"), { responseCode: 550 }) : address.address.startsWith("later") ? Object.assign(new Error("later"), { responseCode: 451 }) : undefined) });
    const deps = { sockets: nodeMailSockets({ ca: certificates.ca }), buildRaw: portable };
    const partial = await sendOverSmtp(s.config, payload({ to: [{ name: "", email: "yes@example.test" }, { name: "", email: "no@example.test" }] }), undefined, deps);
    expect(partial).toMatchObject({ rejected: ["no@example.test"], outcomes: [{ email: "yes@example.test", outcome: "accepted" }, { email: "no@example.test", outcome: "rejected" }] });
    await expect(sendOverSmtp(s.config, payload({ to: [{ name: "", email: "later@example.test" }, { name: "", email: "no@example.test" }] }), undefined, deps)).rejects.toMatchObject({ retryable: true, deferred: true });
    await expect(sendOverSmtp(s.config, payload({ to: [{ name: "", email: "no@example.test" }] }), undefined, deps)).rejects.toMatchObject({ retryable: false, ambiguous: false });
    expect(s.received).toHaveLength(1);
  });

  it("dot-stuffs lines that start with a dot, and asks for 8BITMIME and SMTPUTF8 only when the message needs them", async () => {
    const s = await smtpServer();
    const deps = { sockets: nodeMailSockets({ ca: certificates.ca }) };
    const raw = Buffer.from("From: josé@example.test\r\nSubject: dots\r\n\r\n.one\r\n..two\r\nmid.dle\r\n.\r\nCafé\r\n");
    const result = await sendOverSmtp(s.config, payload({ from: { name: "", email: "josé@example.test" } }), undefined, { ...deps, buildRaw: async () => raw });
    expect(s.received[0]!.body.equals(raw)).toBe(true);
    expect(s.received[0]!.args).toMatchObject({ BODY: "8BITMIME", SMTPUTF8: true });
    // no SIZE=, as nodemailer sends a raw message: the server's own refusal decides (smtp-size-idb-recovery.int)
    expect(s.received[0]!.args).not.toHaveProperty("SIZE");
    expect(Buffer.from(result.raw).equals(raw)).toBe(true);
    await sendOverSmtp(s.config, payload(), undefined, { ...deps, buildRaw: portable });
    expect(s.received[1]!.args).not.toHaveProperty("BODY");
    expect(s.received[1]!.args).not.toHaveProperty("SMTPUTF8");
    const stuffed = Buffer.concat([...dotStuffed(Buffer.from(".a\r\nb\r\n..c\r\n"), 3)]).toString();
    expect(stuffed).toBe("..a\r\nb\r\n...c\r\n");
  });

  it("Bcc goes in RCPT TO only: not in the DATA bytes, nor in the Sent copy's (revision 1)", async () => {
    const s = await smtpServer();
    const result = await sendOverSmtp(s.config, payload({ bcc: [{ name: "Hidden", email: "hidden@example.test" }] }), undefined, { sockets: nodeMailSockets({ ca: certificates.ca }), buildRaw: portable });
    expect(s.received[0]!.to).toEqual(["recipient@example.test", "hidden@example.test"]);
    expect(s.received[0]!.body.toString()).not.toMatch(/hidden@example\.test|^Bcc:/im);
    expect(new TextDecoder().decode(result.raw)).not.toMatch(/hidden@example\.test|^Bcc:/im);
    // the Gmail API's build keeps it (Google reads recipients from the headers)
    expect(new TextDecoder().decode(await buildRawPortable(payload({ bcc: [{ name: "", email: "hidden@example.test" }] })))).toMatch(/^Bcc: hidden@example\.test/m);
  });

  it("acceptance is DATA's 250: a drop before QUIT's reply is sent, a drop before DATA's reply is unknown (revision 10)", async () => {
    const quitDrop = await scripted((line, socket, state) => {
      if (basic(line, socket, state)) return;
      if (line === ".") socket.write("250 queued\r\n");
      else if (line === "QUIT") socket.destroy();
    });
    const accepted = vi.fn();
    const sent = await sendOverSmtp(quitDrop.config, payload(), { accepted }, { sockets: nodeMailSockets(), buildRaw: portable });
    expect(accepted).toHaveBeenCalledOnce();
    expect(sent).toMatchObject({ rejected: [], outcomes: [{ email: "recipient@example.test", outcome: "accepted" }] });

    const dataDrop = await scripted((line, socket, state) => {
      if (basic(line, socket, state)) return;
      if (line === ".") socket.destroy();
    });
    const never = vi.fn();
    const error = await sendOverSmtp(dataDrop.config, payload(), { accepted: never }, { sockets: nodeMailSockets(), buildRaw: portable }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ ambiguous: true, retryable: false });
    expect(never).not.toHaveBeenCalled();
  });

  it("a server that never greets times out as a network failure, before anything was handed over", async () => {
    const server = createServer((socket) => socket.on("error", () => {}));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closes.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const config = { host: "127.0.0.1", port: (server.address() as { port: number }).port, secure: false, user: "u", password: "p", allowInsecure: true };
    const error = await sendOverSmtp(config, payload(), undefined, { sockets: nodeMailSockets(), buildRaw: portable, timeouts: { greetingMs: 200 } }).catch((e: unknown) => e);
    expect(error).toMatchObject({ retryable: true, network: true, ambiguous: false });
  });
});

describe("the portable SMTP client where nodemailer's sending set the rule (plan 387, Codex code review)", () => {
  it("6: a relay that advertises no AUTH gets no sign-in, for a send and a check alike", async () => {
    const lines: string[] = [];
    const relay = await scripted((line, socket, state) => {
      lines.push(line);
      if (line.startsWith("EHLO")) socket.write("250-relay\r\n250 PIPELINING\r\n");
      else if (line.startsWith("AUTH")) socket.write("502 5.5.1 Not implemented\r\n");
      else if (basic(line, socket, state)) return;
      else if (line === ".") socket.write("250 queued\r\n");
      else if (line === "QUIT") socket.end("221 bye\r\n");
    });
    await expect(sendOverSmtp(relay.config, payload(), undefined, { sockets: nodeMailSockets(), buildRaw: portable })).resolves.toMatchObject({ rejected: [] });
    await expect(verifyOverSmtp(relay.config, { sockets: nodeMailSockets() })).resolves.toBeUndefined();
    expect(lines.filter((l) => l.startsWith("AUTH"))).toEqual([]);
    expect(lines.filter((l) => l.startsWith("MAIL"))).toHaveLength(1);
  });

  it("10: a 421 in a pipelined envelope is the server's deferral, not a lost connection", async () => {
    for (const at of ["MAIL", "RCPT"]) {
      const closing = await scripted((line, socket) => {
        if (line.startsWith("EHLO")) socket.write("250-scripted\r\n250-PIPELINING\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH")) socket.write("235 ok\r\n");
        else if (line.startsWith(at)) socket.end("421 4.7.0 Try again later, closing connection\r\n");
        else if (line.startsWith("MAIL")) socket.write("250 ok\r\n");
      });
      const error = await sendOverSmtp(closing.config, payload(), undefined, { sockets: nodeMailSockets(), buildRaw: portable }).catch((e: unknown) => e);
      expect(error).toMatchObject({ retryable: true, deferred: true, ambiguous: false });
      expect(String((error as Error).message)).toContain("421");
    }
  });

  it("2: a server that stops reading the message times out (unknown: it may have it), as nodemailer's socket timeout did", async () => {
    const stalled = await scripted((line, socket, state) => {
      if (line === "DATA") {
        state.data = true;
        socket.write("354 go\r\n");
        // never reads again: the client's window fills
        socket.pause();
      } else basic(line, socket, state);
    });
    const big = Buffer.from(`From: sender@example.test\r\nTo: recipient@example.test\r\nSubject: big\r\n\r\n${`${"a".repeat(76)}\r\n`.repeat(150_000)}`);
    const started = performance.now();
    const error = await sendOverSmtp(stalled.config, payload(), undefined, { sockets: nodeMailSockets(), buildRaw: async () => big, timeouts: { socketMs: 300 } }).catch((e: unknown) => e);
    expect(error).toMatchObject({ ambiguous: true, retryable: false });
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("11: the greeting has one deadline, not one per byte", async () => {
    const open = new Set<Socket>();
    const server = createServer((socket) => {
      open.add(socket);
      socket.on("error", () => {});
      const greeting = "220 slow ESMTP\r\n";
      let i = 0;
      const timer = setInterval(() => (i < greeting.length ? socket.write(greeting[i++]!) : clearInterval(timer)), 60);
      socket.on("close", () => clearInterval(timer));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closes.push(() => new Promise<void>((resolve) => { for (const socket of open) socket.destroy(); server.close(() => resolve()); }));
    const config = { host: "127.0.0.1", port: (server.address() as { port: number }).port, secure: false, user: "u", password: "p", allowInsecure: true };
    const started = performance.now();
    const error = await sendOverSmtp(config, payload(), undefined, { sockets: nodeMailSockets(), buildRaw: portable, timeouts: { greetingMs: 300 } }).catch((e: unknown) => e);
    expect(error).toMatchObject({ retryable: true, network: true, ambiguous: false });
    expect(performance.now() - started).toBeLessThan(800);
  });
});

describe("verified TLS is a condition of a session (revision 3, the Node adapter)", () => {
  it.each(["wrong name on the upgraded connection", "STARTTLS refused"] as const)("%s: no credential is written", async (fault) => {
    const fixture = await startSmtpFixture({ ...certificates, cert: fault === "wrong name on the upgraded connection" ? certificates.wrongCert : certificates.cert }, () => (fault === "STARTTLS refused" ? { upgrade: "refuse" } : {}));
    closes.push(() => fixture.close());
    const config: SmtpConfig = { host: "127.0.0.1", port: fixture.port, secure: false, user: "synthetic-user", password: "synthetic-password" };
    const error = await verifyOverSmtp(config, { sockets: nodeMailSockets({ ca: certificates.ca }) }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: fault === "STARTTLS refused" ? "ETLS" : "ESOCKET" });
    if (fault !== "STARTTLS refused") expect(error).toMatchObject({ originalCode: "ERR_TLS_CERT_ALTNAME_INVALID" });
    const session = fixture.sessions[0]!;
    await session.closed;
    expect(session.credentials).toEqual([]);
    expect(session.events.map((e) => e.command).filter((c) => /^(AUTH|MAIL|RCPT|DATA)/.test(c))).toEqual([]);
  });

  it("the adapter's opened never resolves with an unverified certificate", async () => {
    const fixture = await startSmtpFixture({ ...certificates, cert: certificates.wrongCert }, () => ({ implicit: true }));
    closes.push(() => fixture.close());
    const socket = nodeMailSockets({ ca: certificates.ca }).open({ host: "127.0.0.1", port: fixture.port, secure: true });
    await expect(socket.opened).rejects.toMatchObject({ code: "ERR_TLS_CERT_ALTNAME_INVALID" });
    const trusted = nodeMailSockets().open({ host: "127.0.0.1", port: fixture.port, secure: true });
    await expect(trusted.opened).rejects.toMatchObject({ code: expect.stringMatching(/UNABLE_TO_VERIFY|SELF_SIGNED|ALTNAME/) });
  });
});

it.each(["LOGIN", "CRAM-MD5"])("revocation while waiting for the %s challenge suppresses the credential response", async (method) => {
  let live = true;
  const s = await scripted((line, socket) => {
    if (line.startsWith("EHLO")) socket.write("250-test\r\n250 AUTH " + method + "\r\n");
    else if (line.startsWith("AUTH")) { live = false; socket.write("334 VXNlcm5hbWU6\r\n"); }
    else socket.write("535 stop\r\n");
  });
  const sockets = recording(nodeMailSockets());
  await expect(sendOverSmtp({ ...s.config, senderLive: () => live }, payload(), undefined, { sockets: sockets.api, buildRaw: portable })).rejects.toThrow();
  expect(sockets.writes.at(-1)).toBe("AUTH " + method + "\r\n");
});
