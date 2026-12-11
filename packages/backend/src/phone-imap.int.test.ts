/**
 * Plan 387: the phone's IMAP path, whole, through the real Backend: the phone's registry (imapflow's phone build, the
 * portable SMTP client, the portable MIME builder in SMTP mode) on a mail socket, against in-process ImapKit and
 * smtp-server. The socket is Node's adapter here (the native modules are tested on their own: socket-apple.test.ts,
 * mail-socket.test.ts); everything above it is what the phone runs.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { nodeMailSockets } from "@terno/mail";
import { mobileRegistry } from "@terno/mail/mobile";
import imapkit from "imapkit";
import { SMTPServer } from "smtp-server";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const STORAGE = { INBOX: {}, "": { separator: "/", folders: {
  Sent: { "special-use": "\\Sent" }, Archive: { "special-use": "\\Archive" }, Junk: { "special-use": "\\Junk" },
  Trash: { "special-use": "\\Trash" }, Drafts: { "special-use": "\\Drafts" },
} } };

const mail = (subject: string, body: string) => [
  "From: Ana Pérez <ana@example.com>", "To: Luis <luis@test.local>", `Subject: ${subject}`, `Message-ID: <${subject}@test.local>`,
  `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", body, "",
].join("\r\n");

async function setup() {
  const imap = imapkit({ plugins: ["IDLE", "MOVE", "UIDPLUS", "SPECIAL-USE", "ENABLE", "CONDSTORE"], storage: structuredClone(STORAGE) });
  const imapPort = await imap.start(0, "127.0.0.1");
  cleanups.push(() => imap.stop());
  const received: { raw: string; rcpt: string[] }[] = [];
  const auths: string[] = [];
  const smtpPassword = { value: "testpass" };
  const smtp = new SMTPServer({
    disabledCommands: ["STARTTLS"], logger: false, size: 25 * 1024 * 1024,
    onAuth(auth, _session, cb) {
      auths.push(auth.method);
      cb(auth.username === "testuser" && auth.password === smtpPassword.value ? null : new Error("Invalid credentials"), { user: "testuser" });
    },
    onData(stream, session, cb) {
      let data = "";
      stream.on("data", (c) => (data += c));
      stream.on("end", () => {
        received.push({ raw: data, rcpt: session.envelope.rcptTo.map((r) => r.address) });
        cb();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => smtp.close(() => r())));
  const smtpPort = (smtp.server.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), "terno-phone-imap-"));
  const backend = new Backend({
    dbPath: join(dir, "u.db"), version: "t", cipher: plaintextCipher, autoSync: false,
    // the fixtures are plaintext: the phone's registry is told so, as the desktop's is in its tests
    providers: mobileRegistry({
      receiver: async () => { throw new Error("no sign-in sheet in this test"); },
      mailSockets: nodeMailSockets({ allowInsecure: true }),
      imap: { allowInsecure: true },
    }),
  });
  cleanups.push(async () => { await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(() => client.close());
  const add = (password: string) => client.call("accounts.addImap", {
    email: "luis@test.local", displayName: "Luis",
    imap: { host: "127.0.0.1", port: imapPort, secure: false, user: "testuser" },
    smtp: { host: "127.0.0.1", port: smtpPort, secure: false, user: "testuser" },
    password, verify: true,
  });
  return { imap, received, auths, smtpPassword, backend, client, add };
}

describe("plan 387: an IMAP account on the phone's registry", () => {
  it("a wrong password is refused when adding, through IMAP's LOGIN", async () => {
    const t = await setup();
    await expect(t.add("wrong")).rejects.toMatchObject({ message: expect.stringMatching(/password|sign in|user name/i) });
  });

  it("adds (both servers checked), syncs, reads a body, hears a push, acts, and sends with Bcc on the envelope only and the same bytes in Sent", async () => {
    const t = await setup();
    t.imap.control.addMessage("INBOX", { raw: mail("hola", "Primera línea\r\nsegunda") });
    const account = await t.add("testpass");
    // the add's check logged in to both: IMAP's LOGIN, then SMTP's AUTH
    expect(t.auths).toEqual(["PLAIN"]);
    await t.backend.syncAccount(account.id);
    const inbox = async () => (await t.client.call("threads.list", { view: "inbox" })).items;
    const first = (await inbox()).find((x) => x.subject === "hola")!;
    expect(first).toBeDefined();
    const detail = await t.client.call("threads.get", { threadId: first.id });
    expect(detail.messages[0]!.bodyText).toBe("Primera línea\nsegunda\n");

    // push: IDLE on the phone's imapflow hears the arrival
    (t.backend as unknown as { watchAccount(id: number): void }).watchAccount(account.id);
    await expect.poll(() => t.imap.control.sessions().length, { timeout: 5000 }).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 300));
    t.imap.control.addMessage("INBOX", { raw: mail("pushed", "Llegó") });
    await expect.poll(async () => (await inbox()).map((x) => x.subject), { timeout: 8000 }).toContain("pushed");

    // an action: read on the server
    await t.client.call("threads.act", { threadIds: [first.id], action: "markRead" });
    await t.backend.runWorker();
    const uid = t.imap.control.listMessages("INBOX").find((m: { flags: string[]; uid: number }) => m.uid === 1)!;
    expect(uid.flags).toContain("\\Seen");

    const { opId } = await t.client.call("compose.send", {
      accountId: account.id, to: [{ name: "Ana", email: "ana@example.com" }], bcc: [{ name: "", email: "hidden@example.com" }],
      subject: "Desde el teléfono", bodyText: "Hola Ana.\nAdiós",
    });
    await t.backend.runWorker();
    expect((await t.backend.store.ops.get(opId))?.state).toBe("succeeded");
    expect(t.received).toHaveLength(1);
    expect(t.received[0]!.rcpt).toEqual(["ana@example.com", "hidden@example.com"]);
    expect(t.received[0]!.raw).not.toMatch(/^Bcc:/im);
    // the Sent copy is the bytes that went (APPEND through the phone build's Buffer)
    const copies = t.imap.control.listMessages("Sent", { raw: true }) as { raw: Buffer }[];
    expect(copies).toHaveLength(1);
    expect(copies[0]!.raw.toString()).toBe(t.received[0]!.raw);
  });

  it("Sign In Again (Astra's review, 5): a changed password is typed again on the same account, and the send queued meanwhile goes", async () => {
    const t = await setup();
    const account = await t.add("testpass");
    // the password changed at the provider: both servers refuse the old one
    t.imap.control.updateUser("testuser", { password: "newpass" });
    t.smtpPassword.value = "newpass";
    const { opId } = await t.client.call("compose.send", { accountId: account.id, to: [{ name: "Ana", email: "ana@example.com" }], subject: "Queued", bodyText: "Waits for the password." });
    await t.backend.runWorker();
    await t.backend.syncAccount(account.id);
    const state = async () => (await t.client.call("app.bootstrap", {})).accounts.find((a) => a.id === account.id)!.syncState;
    await expect.poll(async () => (await state()).authRequired).toBe(true);
    expect(t.received).toHaveLength(0);
    expect((await t.backend.store.ops.get(opId))?.state).not.toBe("failed");
    // the old one again is refused; the new one signs the same account in
    await expect(t.client.call("accounts.reconnect", { id: account.id, password: "testpass" })).rejects.toBeTruthy();
    const again = await t.client.call("accounts.reconnect", { id: account.id, password: "newpass" });
    expect(again.id).toBe(account.id);
    expect((await state()).authRequired).toBe(false);
    await t.backend.runWorker();
    await expect.poll(async () => (await t.backend.store.ops.get(opId))?.state).toBe("succeeded");
    expect(t.received.map((r) => r.rcpt)).toEqual([["ana@example.com"]]);
  });
});
