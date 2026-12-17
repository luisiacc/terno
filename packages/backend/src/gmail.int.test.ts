/**
 * Gmail provider against a fake Google (OAuth + Gmail REST), driven through the
 * real Backend: PKCE/state, token refresh, sync, history, ops and send.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage as Req, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeText } from "@terno/core";
import { breadcrumbs, installDiag, setDiagSink, type DiagEntry } from "@terno/core/diag";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createGmailTokenBroker, createRegistry, gmailReconnect, type ProviderRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { sqlDb } from "@terno/db";
import type { GoogleClients } from "./oauth-clients";

const TEST_GOOGLE: GoogleClients = { preferred: "client-123.apps.googleusercontent.com", clients: [{ clientId: "client-123.apps.googleusercontent.com", clientSecret: "" }] };

interface FakeMsg {
  id: string;
  threadId: string;
  labelIds: string[];
  raw: string;
  internalDate: number;
}

const b64 = (s: string) => Buffer.from(s).toString("base64url");

function rawMail(o: { subject: string; from?: string; replyTo?: string; id: string; body?: string; inReplyTo?: string }) {
  return [
    `From: ${o.from ?? "Ana <ana@example.com>"}`,
    ...(o.replyTo ? [`Reply-To: ${o.replyTo}`] : []),
    "To: Luis <luis@gmail.com>",
    `Subject: ${o.subject}`,
    `Message-ID: <${o.id}>`,
    ...(o.inReplyTo ? [`In-Reply-To: <${o.inReplyTo}>`] : []),
    "Content-Type: text/plain; charset=utf-8",
    "",
    o.body ?? "hola",
  ].join("\r\n");
}

class FakeGoogle {
  messages = new Map<string, FakeMsg>();
  history: { id: number; added?: string[]; deleted?: string[]; labels?: string[] }[] = [];
  historyId = 1000;
  challenges = new Map<string, string>(); // code → code_challenge
  refreshCalls = 0;
  /** plan 293: the PKCE verifiers the token endpoint was sent (so a test can look for them where they mustn't be) */
  verifiers: string[] = [];
  /** plan 293: while set, every refresh answers this status (with invalid_grant's body, which only a 400 means) */
  refreshStatus: number | null = null;
  validTokens = new Set<string>();
  calls: { method: string; path: string; query: URLSearchParams; body: unknown }[] = [];
  rateLimitNext = 0;
  quotaReasonNext: string | null = null;
  failMinimalOnce = false;
  expiredBefore: number | null = null;
  expireHistory() { this.expiredBefore = ++this.historyId; }
  listSnapshot: string[] | null = null;
  disappearOnRaw = new Set<string>();
  failRawOnce: { id: string; status: number } | null = null;
  historyPageSize: number | null = null;
  expireHistoryPage: string | null = null;
  sent: { raw: string; threadId?: string }[] = [];
  aliases: { sendAsEmail: string; displayName: string; verificationStatus: string; replyToAddress: string }[] = [];
  truncateSendResponse = false;
  /** the Google account the consent screen signs in with */
  email = "luis@gmail.com";
  loginHints: (string | null)[] = [];
  /** while set, API requests with that token wait for it, then are checked against the tokens valid then */
  gate: { token: string; until: Promise<void> } | null = null;
  /** requests the gate held */
  held = 0;
  refreshTokens = new Set<string>();
  /** consent screens a "manual" browser opened and hasn't approved yet: approve(i) sends the user back */
  consents: { approve(): Promise<void> }[] = [];
  private tokenSeq = 0;
  url = "";
  private server = createServer((req, res) => void this.handle(req, res));

  async start() {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
    return this;
  }
  stop() {
    // a connection still kept alive by a client would hold this up for seconds
    this.server.closeAllConnections();
    return new Promise<void>((r) => this.server.close(() => r()));
  }
  endpoints() {
    return { auth: `${this.url}/auth`, token: `${this.url}/token`, api: `${this.url}/gmail`, userinfo: `${this.url}/userinfo` };
  }

  add(m: Omit<FakeMsg, "raw" | "internalDate"> & { raw: string; internalDate?: number }, recordHistory = true) {
    this.messages.set(m.id, { ...m, raw: b64(m.raw), internalDate: m.internalDate ?? Date.now() });
    if (recordHistory) this.history.push({ id: ++this.historyId, added: [m.id] });
  }
  relabel(id: string, add: string[], remove: string[]) {
    const m = this.messages.get(id)!;
    m.labelIds = [...new Set([...m.labelIds.filter((l) => !remove.includes(l)), ...add])];
    this.history.push({ id: ++this.historyId, labels: [id] });
  }
  remove(id: string) {
    this.messages.delete(id);
    this.history.push({ id: ++this.historyId, deleted: [id] });
  }
  expireTokens() {
    this.validTokens.clear();
  }

  issue() {
    const t = `tok-${++this.tokenSeq}`;
    this.validTokens.add(t);
    return t;
  }

  private async handle(req: Req, res: ServerResponse) {
    const url = new URL(req.url ?? "/", this.url);
    let body = "";
    for await (const c of req) body += c;
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (url.pathname === "/token") {
      const p = new URLSearchParams(body);
      if (p.get("grant_type") === "authorization_code") {
        const challenge = this.challenges.get(p.get("code") ?? "");
        const verifier = p.get("code_verifier") ?? "";
        this.verifiers.push(verifier);
        const computed = createHash("sha256").update(verifier).digest("base64url");
        if (!challenge || computed !== challenge) return json(400, { error: "invalid_grant" });
        // each consent grants its own refresh token (refresh-1, refresh-2 …); every one stays valid, as with Google
        const refresh = `refresh-${this.refreshTokens.size + 1}`;
        this.refreshTokens.add(refresh);
        return json(200, { access_token: this.issue(), refresh_token: refresh, expires_in: 3600, token_type: "Bearer" });
      }
      if (p.get("grant_type") === "refresh_token") {
        this.refreshCalls++;
        await new Promise((r) => setTimeout(r, 30)); // make concurrent refreshes overlap
        if (this.refreshStatus !== null) return json(this.refreshStatus, { error: "invalid_grant" });
        if (!this.refreshTokens.has(p.get("refresh_token") ?? "")) return json(400, { error: "invalid_grant" });
        return json(200, { access_token: this.issue(), expires_in: 3600, token_type: "Bearer" });
      }
      return json(400, { error: "unsupported_grant_type" });
    }
    const token = (req.headers.authorization ?? "").replace("Bearer ", "");
    if (this.gate?.token === token) {
      this.held++;
      await this.gate.until;
    }
    if (!this.validTokens.has(token)) return json(401, { error: { code: 401 } });
    if (url.pathname === "/userinfo") return json(200, { name: "Luis Cordero", sub: `sub-${this.email}`, email: this.email, email_verified: true });
    this.calls.push({ method: req.method!, path: url.pathname, query: new URLSearchParams(url.searchParams), body: body ? JSON.parse(body) : null });
    if (this.rateLimitNext > 0) {
      this.rateLimitNext--;
      return json(429, { error: { code: 429, message: "rate limited" } });
    }
    if (this.quotaReasonNext) {
      const reason = this.quotaReasonNext;
      this.quotaReasonNext = null;
      return json(403, { error: { code: 403, errors: [{ reason }] } });
    }
    const path = url.pathname.replace(/^\/gmail/, "");
    if (path === "/settings/sendAs") return json(200, { sendAs: [{ sendAsEmail: this.email, isPrimary: true }, ...this.aliases] });
    if (path === "/profile") return json(200, { emailAddress: this.email, historyId: String(this.historyId) });
    if (path === "/messages" && req.method === "GET") {
      const all = this.listSnapshot ?? [...this.messages.keys()];
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const page = all.slice(start, start + 2); // tiny pages exercise pagination
      return json(200, { messages: page.map((id) => ({ id })), nextPageToken: start + 2 < all.length ? String(start + 2) : undefined });
    }
    const m = /^\/messages\/([^/]+)(\/(trash|untrash))?$/.exec(path);
    if (m && req.method === "GET") {
      if (url.searchParams.get("format") === "raw") {
        if (this.disappearOnRaw.delete(m[1]!)) this.remove(m[1]!);
        const failure = this.failRawOnce;
        if (failure && failure.id === m[1]) {
          const { status } = failure;
          this.failRawOnce = null;
          return json(status, { error: { code: status } });
        }
      }
      const msg = this.messages.get(m[1]!);
      if (!msg) return json(404, { error: { code: 404 } });
      if (url.searchParams.get("format") === "minimal" && this.failMinimalOnce) {
        this.failMinimalOnce = false;
        return json(503, { error: { code: 503 } });
      }
      const base = { id: msg.id, threadId: msg.threadId, labelIds: msg.labelIds, internalDate: String(msg.internalDate) };
      return json(200, url.searchParams.get("format") === "raw" ? { ...base, raw: msg.raw } : base);
    }
    if (m && m[3] && req.method === "POST") {
      const msg = this.messages.get(m[1]!)!;
      if (m[3] === "trash") this.relabel(msg.id, ["TRASH"], ["INBOX"]);
      else this.relabel(msg.id, [], ["TRASH"]);
      return json(200, { id: msg.id });
    }
    if (path === "/messages/batchModify") {
      const b = JSON.parse(body) as { ids: string[]; addLabelIds: string[]; removeLabelIds: string[] };
      for (const id of b.ids) this.relabel(id, b.addLabelIds, b.removeLabelIds);
      return json(204, null);
    }
    if (path === "/messages/send") {
      const b = JSON.parse(body) as { raw: string; threadId?: string };
      this.sent.push({ raw: Buffer.from(b.raw, "base64url").toString(), threadId: b.threadId });
      if (this.truncateSendResponse) {
        // accepted, but the connection dies while the body is in flight
        res.writeHead(200, { "content-type": "application/json", "content-length": "500" });
        res.write('{"id":"sen');
        res.destroy();
        return;
      }
      const id = `sent-${this.sent.length}`;
      this.add({ id, threadId: b.threadId ?? id, labelIds: ["SENT"], raw: Buffer.from(b.raw, "base64url").toString() });
      return json(200, { id, threadId: b.threadId ?? id });
    }
    if (path === "/history") {
      if ((this.expiredBefore !== null && Number(url.searchParams.get("startHistoryId")) < this.expiredBefore) || (this.expireHistoryPage !== null && url.searchParams.get("pageToken") === this.expireHistoryPage)) return json(404, { error: { code: 404, message: "history expired" } });
      const start = Number(url.searchParams.get("startHistoryId"));
      const entries = this.history.filter((h) => h.id > start);
      const offset = Number(url.searchParams.get("pageToken") ?? 0);
      const size = this.historyPageSize ?? entries.length;
      return json(200, {
        historyId: String(this.historyId),
        nextPageToken: offset + size < entries.length ? String(offset + size) : undefined,
        history: entries.slice(offset, offset + size).map((h) => ({
          id: String(h.id),
          messagesAdded: h.added?.map((id) => ({ message: { id } })),
          messagesDeleted: h.deleted?.map((id) => ({ message: { id } })),
          labelsAdded: h.labels?.map((id) => ({ message: { id } })),
        })),
      });
    }
    return json(404, { error: { code: 404, message: `no route ${path}` } });
  }
}

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** Acts as the user's browser: approves (or denies) the consent screen. */
function browser(google: FakeGoogle, behaviour: "approve" | "deny" | "forge-then-approve" | "manual" = "approve") {
  return async (authUrl: string) => {
    const u = new URL(authUrl);
    const redirect = u.searchParams.get("redirect_uri")!;
    const state = u.searchParams.get("state")!;
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("access_type")).toBe("offline");
    google.loginHints.push(u.searchParams.get("login_hint"));
    if (behaviour === "manual") {
      // the user comes back later (or never: a newer sign-in replaces this one)
      const challenge = u.searchParams.get("code_challenge")!;
      google.consents.push({
        approve: async () => {
          google.challenges.set("auth-code", challenge);
          await fetch(`${redirect}?code=auth-code&state=${state}`).catch(() => {});
        },
      });
      return;
    }
    google.challenges.set("auth-code", u.searchParams.get("code_challenge")!);
    setTimeout(async () => {
      if (behaviour === "forge-then-approve") {
        const forged = await fetch(`${redirect}?code=evil&state=wrong`);
        expect(forged.status).toBe(400);
      }
      await fetch(behaviour === "deny" ? `${redirect}?error=access_denied&state=${state}` : `${redirect}?code=auth-code&state=${state}`);
    }, 10);
  };
}

async function setup(behaviour?: Parameters<typeof browser>[1], options: { cipher?: typeof plaintextCipher; googleClients?: GoogleClients | null } = {}) {
  const google = await new FakeGoogle().start();
  cleanups.push(() => google.stop());
  const dir = mkdtempSync(join(tmpdir(), "terno-gmail-"));
  const backend = new Backend({
    dbPath: join(dir, "u.db"),
    version: "t",
    cipher: options.cipher ?? plaintextCipher,
    providers: createRegistry({ gmail: { endpoints: google.endpoints(), unitsPerSecond: Infinity } }),
    openExternal: browser(google, behaviour),
    autoSync: false,
    // plan 123: only Terno's own client exists; the fake Google answers to this one
    googleClients: options.googleClients === undefined ? TEST_GOOGLE : options.googleClients,
  });
  let closed = false;
  const stopBackend = async () => { if (!closed) { closed = true; await backend.stop(); } };
  cleanups.push(async () => {
    await stopBackend();
    rmSync(dir, { recursive: true, force: true });
  });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c, { defaultTimeoutMs: 20_000 });
  return { google, backend, client, dir, stopBackend };
}

function seed(google: FakeGoogle) {
  google.add({ id: "g1", threadId: "t1", labelIds: ["INBOX", "UNREAD"], raw: rawMail({ subject: "Viaje a Oaxaca", id: "a@x" }) }, false);
  google.add({ id: "g2", threadId: "t1", labelIds: ["INBOX"], raw: rawMail({ subject: "Re: Viaje a Oaxaca", id: "b@x", inReplyTo: "a@x" }) }, false);
  google.add({ id: "g3", threadId: "t2", labelIds: ["INBOX", "STARRED"], raw: rawMail({ subject: "Factura octubre", id: "c@x", body: "Adjunto la factura" }) }, false);
  google.add({ id: "g4", threadId: "t3", labelIds: ["SPAM", "UNREAD"], raw: rawMail({ subject: "Gana dinero", id: "d@x" }) }, false);
  google.add({ id: "g5", threadId: "t4", labelIds: ["SENT"], raw: rawMail({ subject: "Hola mamá", id: "e@x", from: "Luis <luis@gmail.com>" }) }, false);
}

async function freshMailbox() {
  const ctx = await setup();
  ctx.google.refreshTokens.add("mailbox-fixture");
  const { account } = await ctx.backend.store.accounts.create({ kind: "gmail", email: ctx.google.email, displayName: "Mail", color: "brown", providerConfig: {}, secret: { key: "refreshToken", blob: await plaintextCipher.encrypt("mailbox-fixture") }, now: Date.now() });
  return { ...ctx, account };
}

function attachmentRaw(id: string, inline = false) {
  return [
    "From: Sender <sender@example.com>", "To: Luis <luis@gmail.com>", `Subject: Attachment ${id}`, `Message-ID: <${id}@example.com>`,
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="asset-boundary"', "", "--asset-boundary", "Content-Type: text/plain", "", "downloaded body",
    "--asset-boundary", "Content-Type: application/octet-stream", `Content-Disposition: ${inline ? "inline" : "attachment"}; filename="exact.bin"`,
    "Content-ID: <image@example.com>", "Content-Transfer-Encoding: base64", "", "AP+ADQo=", "--asset-boundary--", "",
  ].join("\r\n");
}

async function legacyAttachment(ctx: Awaited<ReturnType<typeof freshMailbox>>, id: string, inline = false) {
  const date = Date.now() - 400 * 86400000;
  ctx.google.add({ id, threadId: id, labelIds: ["INBOX"], raw: attachmentRaw(id, inline), internalDate: date }, false);
  await ctx.backend.ingestSliced([{
    accountId: ctx.account.id, providerMsgId: id, providerThreadId: id, rfcMessageId: `${id}@example.com`, inReplyTo: null, references: [],
    from: { name: "Sender", email: "sender@example.com" }, to: [], cc: [], bcc: [], subject: `Attachment ${id}`, date,
    snippet: "", bodyText: "old cached body", bodyHtml: null, bodyState: "full", listId: null,
    isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: !inline, size: 5,
  }]);
  await ctx.backend.store.accounts.setCursor(ctx.account.id, { historyId: String(ctx.google.historyId) });
  return (await ctx.backend.store.providerStore(ctx.account.id).messageByProviderId(id))!.id;
}

async function receivedAttachment(ctx: Awaited<ReturnType<typeof freshMailbox>>, messageId: number) {
  const thread = (await ctx.client.call("threads.list", { view: "inbox", limit: 100 })).items.find((t) => t.messageCount === 1 && t.id > 0);
  expect(thread).toBeDefined();
  const messages = (await ctx.client.call("threads.get", { threadId: thread!.id })).messages;
  const message = messages.find((m) => m.id === messageId)!;
  expect(message).toBeDefined();
  expect(message.attachments).toHaveLength(1);
  const assetId = message.attachments[0]!.assetId;
  expect(assetId).toEqual(expect.any(String));
  expect(await ctx.client.call("attachments.read", { accountId: ctx.account.id, assetId: assetId!, index: 0 })).toEqual({ dataBase64: "AP+ADQo=" });
}

describe("Gmail attachment capture", () => {
  it.each([false, true])("recovers bytes for cached full mail older than the sync window, including inline-only mail (%s)", async (inline) => {
    const ctx = await freshMailbox();
    const id = await legacyAttachment(ctx, "legacy", inline);
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([{ id, providerMsgId: "legacy" }]);
    await ctx.backend.syncAccount(ctx.account.id);
    await receivedAttachment(ctx, id);
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([]);
    const afterCapture = ctx.google.calls.length;
    await ctx.backend.syncAccount(ctx.account.id);
    expect(ctx.google.calls.slice(afterCapture).filter((c) => c.path === "/gmail/messages/legacy")).toEqual([]);
  });

  it("captures fresh raw attachments without leaving recovery work", async () => {
    const ctx = await freshMailbox();
    ctx.google.add({ id: "fresh", threadId: "fresh", labelIds: ["INBOX"], raw: attachmentRaw("fresh") });
    await ctx.backend.syncAccount(ctx.account.id);
    const id = (await ctx.backend.store.providerStore(ctx.account.id).messageByProviderId("fresh"))!.id;
    await receivedAttachment(ctx, id);
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([]);
  });

  it.each([403, 503])("a raw capture HTTP %i keeps durable pending work for a later pass", async (status) => {
    const ctx = await freshMailbox();
    const id = await legacyAttachment(ctx, "retry");
    ctx.google.failRawOnce = { id: "retry", status };
    await ctx.backend.syncAccount(ctx.account.id);
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([{ id, providerMsgId: "retry" }]);
    expect((await ctx.backend.store.accounts.get(ctx.account.id))?.syncState.status).not.toBe("idle");
    await ctx.backend.syncAccount(ctx.account.id);
    await receivedAttachment(ctx, id);
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([]);
  });

  it("a confirmed raw-message 404 retires the known cached message", async () => {
    const ctx = await freshMailbox();
    await legacyAttachment(ctx, "gone");
    ctx.google.messages.delete("gone");
    await ctx.backend.syncAccount(ctx.account.id);
    expect(await ctx.backend.store.providerStore(ctx.account.id).messageByProviderId("gone")).toBeNull();
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([]);
  });

  it("a failed byte capture remains owned after a real backend restart", async () => {
    const ctx = await freshMailbox();
    const id = await legacyAttachment(ctx, "restart");
    ctx.google.failRawOnce = { id: "restart", status: 403 };
    await ctx.backend.syncAccount(ctx.account.id);
    await ctx.stopBackend();
    ctx.client.close();
    const backend = new Backend({ dbPath: join(ctx.dir, "u.db"), version: "test", cipher: plaintextCipher, providers: createRegistry({ gmail: { endpoints: ctx.google.endpoints(), unitsPerSecond: Infinity } }), autoSync: false, googleClients: TEST_GOOGLE });
    cleanups.push(() => backend.stop());
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "restarted", origin: "renderer" });
    const client = new RpcClient(c);
    cleanups.push(() => client.close());
    const resumed = { ...ctx, backend, client };
    expect(await backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([{ id, providerMsgId: "restart" }]);
    await backend.syncAccount(ctx.account.id);
    await receivedAttachment(resumed, id);
    expect(await backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([]);
  });

  it("captures at most fifty legacy messages in a pass and resumes from durable remaining work", async () => {
    const ctx = await freshMailbox();
    for (let i = 0; i < 51; i++) await legacyAttachment(ctx, `legacy-${i}`);
    const start = ctx.google.calls.length;
    await ctx.backend.syncAccount(ctx.account.id);
    expect(ctx.google.calls.slice(start).filter((c) => c.path.startsWith("/gmail/messages/"))).toHaveLength(50);
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toHaveLength(1);
    await ctx.backend.syncAccount(ctx.account.id);
    expect(await ctx.backend.store.providerStore(ctx.account.id).pendingAttachmentBodies(50)).toEqual([]);
  });
});

describe("Gmail OAuth (installed app)", () => {
  it("completes PKCE + state, ignores a forged redirect, and stores the refresh token", async () => {
    const { client, backend } = await setup("forge-then-approve");
    const account = await client.call("accounts.connectGmail", {});
    expect(account).toMatchObject({ kind: "gmail", email: "luis@gmail.com" });
    expect(await backend.getSecret(`account:${account.id}:refreshToken`)).toBe("refresh-1");
  });

  it("reports a denied consent clearly", async () => {
    const { client } = await setup("deny");
    await expect(client.call("accounts.connectGmail", {})).rejects.toThrow(/denied/i);
  });

  it("a build without Terno's Google client can't connect Google", async () => {
    const { client } = await setup(undefined, { googleClients: null });
    await expect(client.call("accounts.connectGmail", {})).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("can’t connect Google accounts") });
  });
});

describe("Gmail and the owner identity", () => {
  it("connecting the first Gmail account makes it the owner, with Google's subject as evidence", async () => {
    const { client, backend } = await setup();
    const account = await client.call("accounts.connectGmail", {});
    expect(await client.call("identity.get", {})).toMatchObject({ email: "luis@gmail.com", displayName: "Luis Cordero", provider: "gmail", verifiedBy: "google_oauth", accountId: account.id });
    expect(JSON.parse(sqlDb(backend.store).get<{ e: string }>("SELECT evidence_json AS e FROM owner")!.e)).toEqual({ googleSub: "sub-luis@gmail.com", emailVerified: true });
  });

  it("changing the owner re-runs OAuth for that address; a different Google account leaves the owner unchanged", async () => {
    const { client, google } = await setup();
    await client.call("accounts.addImap", { email: "a@b.dev", displayName: "A", imap: { host: "127.0.0.1", port: 1, secure: true, user: "a" }, smtp: { host: "127.0.0.1", port: 1, secure: true, user: "a" }, password: "x", verify: false });
    const gmail = await client.call("accounts.connectGmail", {});
    const owner = await client.call("identity.get", {});
    expect(owner).toMatchObject({ email: "luis@gmail.com" }); // the unverified IMAP add did not claim
    await expect(client.call("identity.changeOwner", { accountId: gmail.id })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/is already your Terno account/) });

    google.email = "other@gmail.com";
    const second = await client.call("accounts.connectGmail", {});
    google.email = "someone-else@gmail.com"; // the user picks the wrong account on the consent screen
    await expect(client.call("identity.changeOwner", { accountId: second.id })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/not other@gmail.com/) });
    expect(google.loginHints.at(-1)).toBe("other@gmail.com");
    expect(await client.call("identity.get", {})).toEqual(owner);

    google.email = "other@gmail.com";
    await expect(client.call("identity.changeOwner", { accountId: second.id })).resolves.toMatchObject({ userId: owner!.userId, email: "other@gmail.com", accountId: second.id });
  });
});

describe("Gmail sync", () => {
  it("retains multiple Reply-To addresses from Gmail raw mail through the public reader", async () => {
    const { google, backend, client, account } = await freshMailbox();
    google.add({ id: "ticket", threadId: "ticket", labelIds: ["INBOX"], raw: rawMail({ subject: "Support ticket", id: "ticket@example.com", from: "No Reply <noreply@example.com>", replyTo: '"Support, Team" <tickets@example.com>, Other <other@example.com>' }) }, false);
    await backend.syncAccount(account.id);
    const thread = (await client.call("threads.list", { view: "inbox" })).items[0]!;
    expect((await client.call("threads.get", { threadId: thread.id })).messages[0]?.replyTo).toEqual([{ name: "Support, Team", email: "tickets@example.com" }, { name: "Other", email: "other@example.com" }]);
  });

  it("initial enumeration tolerates a vanished raw message and catches up from its original watermark", async () => {
    const { google, backend, client, account } = await freshMailbox();
    for (let i = 0; i < 9; i++) google.add({ id: `race-${i}`, threadId: `race-${i}`, labelIds: ["INBOX"], raw: rawMail({ subject: `Race ${i}`, id: `race-${i}@example.com` }) }, false);
    google.listSnapshot = [...google.messages.keys()];
    google.disappearOnRaw.add("race-0");
    const watermark = String(google.historyId);
    await backend.syncAccount(account.id);
    expect((await backend.store.accounts.get(account.id))?.syncState.status).toBe("idle");
    expect((await client.call("threads.list", { view: "inbox" })).items.map((t) => t.subject).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `Race ${i + 1}`));
    expect(google.calls.filter((c) => c.path === "/gmail/history").map((c) => c.query.get("startHistoryId"))).toEqual([watermark]);
    expect((await backend.store.accounts.config<{ cursor: { historyId: string } }>(account.id))?.config.cursor).toEqual({ historyId: String(google.historyId) });
    google.listSnapshot = null;
    google.add({ id: "later", threadId: "later", labelIds: ["INBOX"], raw: rawMail({ subject: "After enumeration", id: "later@example.com" }) });
    await backend.syncAccount(account.id);
    expect((await client.call("threads.list", { view: "inbox" })).items.map((t) => t.subject)).toContain("After enumeration");
  });

  it("incremental raw-message 404s continue every fetch worker without starting full reconciliation", async () => {
    const { google, backend, client, account } = await freshMailbox();
    seed(google);
    await backend.syncAccount(account.id);
    for (let i = 0; i < 12; i++) {
      google.add({ id: `delta-${i}`, threadId: `delta-${i}`, labelIds: ["INBOX"], raw: rawMail({ subject: `Delta ${i}`, id: `delta-${i}@example.com` }) });
      if (i < 6) google.disappearOnRaw.add(`delta-${i}`);
    }
    const watermark = String(google.historyId);
    const start = google.calls.length;
    await backend.syncAccount(account.id);
    expect(google.calls.slice(start).filter((c) => c.path === "/gmail/messages" || c.path === "/gmail/profile")).toEqual([]);
    expect((await backend.store.accounts.config<{ cursor: { historyId: string } }>(account.id))?.config.cursor).toEqual({ historyId: watermark });
    const subjects = (await client.call("threads.list", { view: "inbox" })).items.map((t) => t.subject);
    expect(subjects.filter((s) => s.startsWith("Delta ")).sort()).toEqual(["Delta 10", "Delta 11", "Delta 6", "Delta 7", "Delta 8", "Delta 9"]);
    google.add({ id: "after-delta", threadId: "after-delta", labelIds: ["INBOX"], raw: rawMail({ subject: "After delta", id: "after-delta@example.com" }) });
    await backend.syncAccount(account.id);
    expect((await client.call("threads.list", { view: "inbox" })).items.map((t) => t.subject)).toContain("After delta");
  });

  it.each([403, 503])("raw-message %i retains its checkpoint and never starts full reconciliation", async (status) => {
    const { google, backend, client, account } = await freshMailbox();
    seed(google);
    await backend.syncAccount(account.id);
    const cursor = (await backend.store.accounts.config<{ cursor: { historyId: string } }>(account.id))?.config.cursor;
    google.add({ id: "raw-failure", threadId: "raw-failure", labelIds: ["INBOX"], raw: rawMail({ subject: "Retry raw", id: "raw-failure@example.com" }) });
    google.failRawOnce = { id: "raw-failure", status };
    const start = google.calls.length;
    await backend.syncAccount(account.id);
    expect((await backend.store.accounts.config<{ cursor: { historyId: string } }>(account.id))?.config.cursor).toEqual(cursor);
    expect(google.calls.slice(start).filter((c) => c.path === "/gmail/messages" || c.path === "/gmail/profile")).toEqual([]);
    await backend.syncAccount(account.id);
    expect((await client.call("threads.list", { view: "inbox" })).items.map((t) => t.subject)).toContain("Retry raw");
  });

  it("history expiry on a continuation page reconciles cached flags and deletions before replacing its watermark", async () => {
    const { google, backend, client, account } = await freshMailbox();
    seed(google);
    await backend.syncAccount(account.id);
    google.relabel("g1", [], ["UNREAD"]);
    google.remove("g2");
    google.add({ id: "after-expiry", threadId: "after-expiry", labelIds: ["INBOX"], raw: rawMail({ subject: "Continuation expiry", id: "after-expiry@example.com" }) });
    google.historyPageSize = 1;
    google.expireHistoryPage = "1";
    const watermark = String(google.historyId);
    await backend.syncAccount(account.id);
    const inbox = await client.call("threads.list", { view: "inbox" });
    const trip = inbox.items.find((t) => t.subject === "Viaje a Oaxaca")!;
    expect(trip).toMatchObject({ unread: false, messageCount: 1 });
    expect(inbox.items.map((t) => t.subject)).toContain("Continuation expiry");
    expect((await backend.store.accounts.config<{ cursor: { historyId: string } }>(account.id))?.config.cursor).toEqual({ historyId: watermark });
    expect((await backend.store.accounts.get(account.id))?.syncState.status).toBe("idle");
  });

  async function connected() {
    const ctx = await setup();
    seed(ctx.google);
    const account = await ctx.client.call("accounts.connectGmail", {});
    await ctx.backend.syncAccount(account.id);
    return { ...ctx, account };
  }

  it("does a paginated initial sync with Gmail threads and labels mapped to state", async () => {
    const { client, backend } = await connected();
    const inbox = await client.call("threads.list", { view: "inbox" });
    expect(inbox.items.map((t) => [t.subject, t.messageCount, t.unread, t.starred]).sort()).toEqual([
      ["Factura octubre", 1, false, true],
      ["Viaje a Oaxaca", 2, true, false],
    ]);
    expect((await client.call("threads.list", { view: "spam" })).items).toHaveLength(1);
    expect((await client.call("threads.list", { view: "sent" })).items).toHaveLength(1);
    expect((await client.call("threads.search", { query: "factura" })).items).toHaveLength(1);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM messages")).toEqual({ c: 5 });
  });

  it("applies history: new mail, label changes and deletions", async () => {
    const { google, backend, client, account } = await connected();
    google.add({ id: "g6", threadId: "t1", labelIds: ["INBOX", "UNREAD"], raw: rawMail({ subject: "Re: Viaje a Oaxaca", id: "f@x", inReplyTo: "b@x" }) });
    google.relabel("g1", [], ["UNREAD"]);
    google.relabel("g3", [], ["INBOX"]); // archived elsewhere
    google.remove("g4");
    await backend.syncAccount(account.id);
    const inbox = await client.call("threads.list", { view: "inbox" });
    expect(inbox.items.map((t) => [t.subject, t.messageCount])).toEqual([["Viaje a Oaxaca", 3]]);
    expect((await client.call("threads.list", { view: "archive" })).items.map((t) => t.subject)).toContain("Factura octubre");
    expect((await client.call("threads.list", { view: "spam" })).items).toHaveLength(0);
    expect(sqlDb(backend.store).get("SELECT is_read FROM messages WHERE provider_msg_id = 'g1'")).toEqual({ is_read: 1 });
  });

  it("a resync after history expiry also refreshes labels and deletions of cached mail", async () => {
    const { google, backend, client, account } = await connected();
    google.expireHistory();
    google.messages.get("g1")!.labelIds = ["INBOX"]; // read elsewhere during the gap
    google.messages.get("g3")!.labelIds = []; // archived elsewhere
    google.messages.delete("g2"); // deleted elsewhere
    await backend.syncAccount(account.id);
    expect(sqlDb(backend.store).get("SELECT is_read FROM messages WHERE provider_msg_id = 'g1'")).toEqual({ is_read: 1 });
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM messages WHERE provider_msg_id = 'g2'")).toEqual({ c: 0 });
    expect((await client.call("threads.list", { view: "archive" })).items.map((t) => t.subject)).toContain("Factura octubre");
  });

  it("expiry recovery also checks cached mail older than the window, and retries on transient errors", async () => {
    const { google, backend, account } = await connected();
    sqlDb(backend.store).run("UPDATE messages SET date = ? WHERE provider_msg_id = 'g5'", Date.now() - 2000 * 86_400_000); // ancient cached mail
    google.expireHistory();
    google.messages.delete("g5");
    google.failMinimalOnce = true;
    await backend.syncAccount(account.id); // a transient 503 must not advance the cursor
    // plan 20: a first failure is retried quietly (2 s later), not shown as offline
    expect(sqlDb(backend.store).get<{ s: string; c: unknown }>("SELECT json_extract(sync_state, '$.status') s, json_extract(sync_state, '$.connection') c FROM accounts")).toEqual({ s: "syncing", c: null });
    expect(backend.connectivity.failures(account.id)).toBe(1);
    await backend.syncAccount(account.id);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM messages WHERE provider_msg_id = 'g5'")).toEqual({ c: 0 });
  });

  it("falls back to a full resync when history has expired, without duplicates", async () => {
    const { google, backend, account } = await connected();
    google.expireHistory();
    google.add({ id: "g7", threadId: "t9", labelIds: ["INBOX"], raw: rawMail({ subject: "Nuevo tras expirar", id: "g@x" }) }, false);
    await backend.syncAccount(account.id);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM messages")).toEqual({ c: 6 });
    expect(sqlDb(backend.store).get("SELECT subject FROM messages WHERE provider_msg_id = 'g7'")).toEqual({ subject: "Nuevo tras expirar" });
  });
});

describe("Gmail operations", () => {
  it("restoring from trash updates the real mailbox labels and remains in Inbox after sync", async () => {
    const { google, backend, client, account } = await freshMailbox();
    google.add({ id: "restore", threadId: "restore", labelIds: ["TRASH", "UNREAD", "STARRED", "custom"], raw: rawMail({ subject: "Restore this", id: "restore@example.com" }) }, false);
    await backend.syncAccount(account.id);
    const thread = (await client.call("threads.list", { view: "trash" })).items[0]!;
    await client.call("threads.act", { threadIds: [thread.id], action: "moveToInbox" });
    const start = google.calls.length;
    await backend.runWorker();
    expect(google.calls.slice(start).filter((c) => c.method === "POST").map((c) => c.path)).toEqual(["/gmail/messages/batchModify"]);
    expect(google.messages.get("restore")?.labelIds.sort()).toEqual(["INBOX", "STARRED", "UNREAD", "custom"]);
    await backend.syncAccount(account.id);
    expect((await client.call("threads.list", { view: "inbox" })).items.map((t) => t.id)).toContain(thread.id);
    expect((await client.call("threads.list", { view: "trash" })).items).toEqual([]);
    expect((await client.call("ops.list", {}))[0]).toMatchObject({ state: "succeeded" });
  });

  it.each(["rateLimitExceeded", "userRateLimitExceeded"])("a %s response leaves an operation retryable without disconnecting its account", async (reason) => {
    const { google, backend, client, account } = await freshMailbox();
    seed(google);
    await backend.syncAccount(account.id);
    const thread = (await client.call("threads.list", { view: "inbox" })).items.find((t) => t.subject === "Factura octubre")!;
    await client.call("threads.act", { threadIds: [thread.id], action: "archive" });
    google.quotaReasonNext = reason;
    await backend.runWorker();
    expect((await client.call("ops.list", {}))[0]).toMatchObject({ state: "queued" });
    expect((await backend.store.accounts.get(account.id))?.syncState.authRequired).not.toBe(true);
    expect(google.messages.get("g3")?.labelIds).toContain("INBOX");
  });

  async function connected() {
    const ctx = await setup();
    seed(ctx.google);
    const account = await ctx.client.call("accounts.connectGmail", {});
    await ctx.backend.syncAccount(account.id);
    const thread = (subject: string) => sqlDb(ctx.backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE subject = ?", subject)!.thread_id;
    return { ...ctx, account, thread };
  }

  it("archives by removing INBOX from exactly the captured messages, trashes via the trash endpoint", async () => {
    const { google, backend, client, thread } = await connected();
    await client.call("threads.act", { threadIds: [thread("Viaje a Oaxaca")], action: "archive" });
    await client.call("threads.act", { threadIds: [thread("Factura octubre")], action: "trash" });
    await backend.runWorker();
    const modify = google.calls.find((c) => c.path.endsWith("/batchModify"))!;
    expect(modify.body).toEqual({ ids: ["g1", "g2"], addLabelIds: [], removeLabelIds: ["INBOX"] });
    expect(google.calls.some((c) => c.path.endsWith("/messages/g3/trash"))).toBe(true);
    expect(google.messages.get("g1")!.labelIds).not.toContain("INBOX");
    expect(google.messages.get("g3")!.labelIds).toContain("TRASH");
  });

  it("refreshes an expired token once even when many calls fail at the same time", async () => {
    const { google, backend, client, thread } = await connected();
    const before = google.refreshCalls;
    google.expireTokens();
    await client.call("threads.act", { threadIds: [thread("Viaje a Oaxaca")], action: "star" });
    await client.call("threads.act", { threadIds: [thread("Factura octubre")], action: "markUnread" });
    await client.call("threads.act", { threadIds: [thread("Hola mamá")], action: "star" });
    // ops for one account run sequentially; force parallel API calls through a sync too
    await Promise.all([backend.runWorker(), backend.syncAccount(sqlDb(backend.store).get<{ id: number }>("SELECT id FROM accounts")!.id)]);
    // threads.act kicks the worker itself: on a busy machine it may already hold the ops, and runWorker() then
    // returns at once; wait for them to settle rather than for that call
    await vi.waitFor(() => expect(sqlDb(backend.store).all("SELECT state FROM ops WHERE kind != 'send'").map((r) => (r as { state: string }).state)).toEqual(["succeeded", "succeeded", "succeeded"]), { timeout: 10_000 });
    expect(google.refreshCalls - before).toBe(1);
  });

  it("a revoked sign-in suspends actions without spending attempts; signing in again resumes them", async () => {
    const { google, backend, client, thread, account } = await connected();
    const refresh = await backend.store.secrets.get(`account:${account.id}:refreshToken`);
    await backend.store.secrets.delete(`account:${account.id}:refreshToken`);
    google.expireTokens();
    await client.call("threads.act", { threadIds: [thread("Viaje a Oaxaca")], action: "star" });
    for (let i = 0; i < 10; i++) await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state, attempts FROM ops WHERE kind = 'star'")).toEqual({ state: "queued", attempts: 0 });
    await backend.store.secrets.put(`account:${account.id}:refreshToken`, refresh!);
    // a sync's success never proves a refused credential recovered (account-status owner): it stays held
    await backend.syncAccount(account.id);
    await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state, attempts FROM ops WHERE kind = 'star'")).toEqual({ state: "queued", attempts: 0 });
    await backend.signedIn(account.id);
    await backend.syncAccount(account.id);
    await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state FROM ops WHERE kind = 'star'")).toEqual({ state: "succeeded" });
  });

  it("treats 429 as retryable", async () => {
    const { google, backend, client, thread } = await connected();
    google.rateLimitNext = 1;
    await client.call("threads.act", { threadIds: [thread("Viaje a Oaxaca")], action: "markRead" });
    await backend.runWorker();
    const [op] = await client.call("ops.list", {});
    expect(op).toMatchObject({ state: "queued", lastError: expect.stringContaining("429") });
  });

  it("plan 487: discovers a verified Gmail identity, sends through the same account and refuses a revoked retry", async () => {
    const { google, backend, client, account } = await freshMailbox();
    const sendAs = "support@example.test";
    google.aliases = [{ sendAsEmail: sendAs, displayName: "Support", verificationStatus: "accepted", replyToAddress: "desk@example.test" }];
    await backend.syncAccount(account.id);
    await client.call("accounts.refreshSendAs", { id: account.id });
    expect((await backend.store.accounts.get(account.id))?.sendAs?.[0]?.email).toBe(sendAs);
    const valid = google.aliases;
    google.aliases = [{ ...valid[0]!, verificationStatus: "unexpected" }];
    await expect(backend.refreshSendAs(account.id)).rejects.toBeDefined();
    expect((await backend.store.accounts.get(account.id))?.sendAs?.[0]?.email).toBe(sendAs);
    google.aliases = valid;
    const params = { accountId: account.id, sendAs, to: [{ name: "", email: "ana@example.com" }], subject: "Hello", bodyText: "Hi" };
    await client.call("compose.send", params);
    await backend.runWorker();
    expect(google.sent[0]?.raw).toMatch(/^From: Support <support@example\.test>/m);
    expect(google.sent[0]?.raw).toMatch(/^Reply-To: desk@example\.test/m);
    google.aliases = [];
    const draft = (await client.call("drafts.save", params))!;
    const { opId } = await client.call("compose.send", { ...params, draftId: draft.id, draftGeneration: draft.generation, draftRevision: draft.revision });
    await backend.runWorker();
    expect((await backend.store.ops.get(opId))?.state).toBe("failed");
    expect((await backend.store.accounts.get(account.id))?.sendAs).toEqual([]);
    expect(await client.call("drafts.list", {})).toMatchObject([{ sendAs, bodyText: params.bodyText }]);
    await expect(client.call("compose.send", params)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(google.sent).toHaveLength(1);
  });

  it("keeps Bcc recipients in the message Gmail receives", async () => {
    const { google, backend, client, account } = await connected();
    await client.call("compose.send", { accountId: account.id, to: [{ name: "", email: "ana@example.com" }], bcc: [{ name: "", email: "oculto@example.com" }], subject: "Bcc", bodyText: "." });
    await backend.runWorker();
    expect(google.sent[0]!.raw).toMatch(/^Bcc: oculto@example\.com/m);
  });

  it("an accepted send whose response is cut off becomes unknown, never resent", async () => {
    const { google, backend, client, account } = await connected();
    google.truncateSendResponse = true;
    const { opId } = await client.call("compose.send", { accountId: account.id, to: [{ name: "", email: "ana@example.com" }], subject: "x", bodyText: "y" });
    await backend.runWorker();
    await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state FROM ops WHERE id = ?", opId)).toEqual({ state: "unknown" });
    expect(google.sent).toHaveLength(1);
  });

  it("a new conversation adopts its Gmail thread id so replies join it", async () => {
    const { google, backend, client, account } = await connected();
    const sent = await client.call("compose.send", { accountId: account.id, to: [{ name: "", email: "ana@example.com" }], subject: "Nuevo hilo", bodyText: "hola" });
    await backend.runWorker();
    const gmailThread = sqlDb(backend.store).get<{ provider_thread_id: string }>("SELECT provider_thread_id FROM threads WHERE id = ?", sent.threadId)!.provider_thread_id;
    expect(gmailThread).toBe("sent-1");
    google.add({ id: "reply-1", threadId: gmailThread, labelIds: ["INBOX", "UNREAD"], raw: rawMail({ subject: "Re: Nuevo hilo", id: "r1@x" }) });
    await backend.syncAccount(account.id);
    expect((await client.call("threads.get", { threadId: sent.threadId })).messages).toHaveLength(2);
  });

  it("sends a reply in the Gmail thread and adopts the server copy from history", async () => {
    const { google, backend, client, account, thread } = await connected();
    const original = (await client.call("threads.get", { threadId: thread("Viaje a Oaxaca") })).messages.at(-1)!;
    await client.call("compose.send", { accountId: account.id, to: [{ name: "Ana", email: "ana@example.com" }], subject: "Re: Viaje a Oaxaca", bodyText: "¡Vamos!", inReplyToMessageId: original.id });
    await backend.runWorker();
    expect(google.sent).toHaveLength(1);
    expect(google.sent[0]!.threadId).toBe("t1");
    expect(google.sent[0]!.raw).toMatch(/In-Reply-To: <b@x>/);
    await backend.syncAccount(account.id);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM messages WHERE is_sent = 1 AND subject = 'Re: Viaje a Oaxaca'")).toEqual({ c: 1 });
    expect((await client.call("threads.get", { threadId: thread("Viaje a Oaxaca") })).messages).toHaveLength(3);
  });
});

describe("Gmail on the web (Google's token model, no refresh token)", () => {
  async function webSetup(now?: () => number) {
    const google = await new FakeGoogle().start();
    cleanups.push(() => google.stop());
    const broker = createGmailTokenBroker({ endpoints: google.endpoints(), now });
    const providers: ProviderRegistry = {
      gmailTokens: broker,
      create: (ctx) => broker.provider(ctx),
      verifyImap: async () => Promise.reject(new Error("desktop only")),
      connectGmail: async () => Promise.reject(new Error("token model only")),
    };
    const dir = mkdtempSync(join(tmpdir(), "terno-gmail-web-"));
    const backend = new Backend({ dbPath: join(dir, "u.db"), version: "t", cipher: plaintextCipher, providers, autoSync: false, now });
    cleanups.push(async () => {
      await backend.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "r", origin: "renderer" });
    return { google, backend, client: new RpcClient(c, { defaultTimeoutMs: 20_000 }) };
  }

  it("connects the mailbox a page-provided token opens (owner, sync); the same mailbox again only renews the token", async () => {
    const { google, backend, client } = await webSetup();
    seed(google);
    const account = await client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600 });
    expect(account).toMatchObject({ kind: "gmail", email: "luis@gmail.com" });
    expect(await client.call("identity.get", {})).toMatchObject({ email: "luis@gmail.com", verifiedBy: "google_oauth" });
    await backend.syncAccount(account.id);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM messages")).toEqual({ c: 5 });
    // no secret is stored: the token lives in memory only
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM secrets")).toEqual({ c: 0 });
    const again = await client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600 });
    expect(again.id).toBe(account.id);
    expect((await client.call("app.bootstrap", {})).accounts).toHaveLength(1);
    await expect(client.call("accounts.connectGmailToken", { accessToken: "not-a-token", expiresIn: 3600 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("without a live token, actions wait for the user however long it takes (no attempts spent), then go through on reconnect", async () => {
    let now = Date.UTC(2026, 9, 23, 12);
    const { google, backend, client } = await webSetup(() => now);
    seed(google);
    const account = await client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600 });
    await backend.syncAccount(account.id);
    // the hour is up: Google's token expires and Terno's copy with it
    now += 3_700_000;
    google.expireTokens();
    const thread = sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE subject = 'Viaje a Oaxaca'")!.thread_id;
    await client.call("threads.act", { threadIds: [thread], action: "archive" });
    // far longer than the 8 backoff attempts would take (~127 s): nothing is spent, nothing fails
    for (let i = 0; i < 20; i++) {
      await backend.runWorker();
      now += 60_000;
    }
    expect(sqlDb(backend.store).get("SELECT state, attempts, last_error FROM ops")).toEqual({ state: "queued", attempts: 0, last_error: encodeText(gmailReconnect()) });
    expect((await client.call("ops.list", {}))[0]).toMatchObject({ lastError: gmailReconnect().message, lastErrorI18n: { key: "errors.gmail.reconnectWeb" } });
    expect(await backend.store.ops.nextAttemptAt()).toBeNull();
    await backend.syncAccount(account.id);
    expect((await client.call("app.bootstrap", {})).accounts[0]!.syncState).toMatchObject({ status: "error", lastError: gmailReconnect().message, lastErrorI18n: { key: "errors.gmail.reconnectWeb" } });
    // reconnecting resumes it right away
    await client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600 });
    await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state FROM ops")).toEqual({ state: "succeeded" });
    expect(google.messages.get("g1")!.labelIds).not.toContain("INBOX");
  });

  it("sends through the API with the portable MIME builder (UTF-8 subject and names, Bcc kept for Gmail)", async () => {
    const { google, backend, client } = await webSetup();
    const account = await client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600 });
    await client.call("compose.send", { accountId: account.id, to: [{ name: "Ana Pérez", email: "ana@example.com" }], bcc: [{ name: "", email: "oculto@example.com" }], subject: "Reunión mañana", bodyText: "¿Nos vemos?\nSaludos" });
    await backend.runWorker();
    const raw = google.sent[0]!.raw;
    expect(raw).toMatch(/^Bcc: oculto@example\.com/m);
    const { parseRaw } = await import("@terno/mail");
    const parsed = await parseRaw(raw);
    expect(parsed).toMatchObject({ subject: "Reunión mañana", to: [{ name: "Ana Pérez", email: "ana@example.com" }], text: expect.stringMatching(/^¿Nos vemos\?\r?\nSaludos$/) });
    expect(sqlDb(backend.store).get("SELECT state FROM ops WHERE kind = 'send'")).toEqual({ state: "succeeded" });
  });

  it("plan 25: signing an account in again with another Google account's token changes nothing (no account added)", async () => {
    const { google, client } = await webSetup();
    const account = await client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600 });
    google.email = "someone-else@gmail.com";
    await expect(client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600, accountId: account.id })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Google connected someone-else@gmail.com, not luis@gmail.com. Choose that account in the Google window.",
    });
    expect((await client.call("app.bootstrap", {})).accounts.map((a) => a.email)).toEqual(["luis@gmail.com"]);
    // the right one renews it, and it stops asking at once
    google.email = "luis@gmail.com";
    await expect(client.call("accounts.connectGmailToken", { accessToken: google.issue(), expiresIn: 3600, accountId: account.id })).resolves.toMatchObject({ id: account.id });
    expect((await client.call("app.bootstrap", {})).accounts[0]!.syncState).toMatchObject({ authRequired: false });
  });

  it("plan 25 (Codex review #5): a request refused with the old token after a renew keeps the new one", async () => {
    const { google, backend, client } = await webSetup();
    seed(google);
    const old = google.issue();
    const account = await client.call("accounts.connectGmailToken", { accessToken: old, expiresIn: 3600 });
    await backend.syncAccount(account.id);
    // a sync leaves with the old token and is held at Google; meanwhile that token dies and the page renews
    let release!: () => void;
    google.gate = { token: old, until: new Promise<void>((r) => (release = r)) };
    const pass = backend.syncAccount(account.id);
    await new Promise((r) => setTimeout(r, 50));
    google.expireTokens();
    const fresh = google.issue();
    await client.call("accounts.connectGmailToken", { accessToken: fresh, expiresIn: 3600, accountId: account.id });
    google.gate = null;
    release();
    await pass;
    // the 401 for the old token didn't drop the new one: the pass retried with it, and the account works
    expect((await client.call("app.bootstrap", {})).accounts[0]!.syncState).toMatchObject({ status: "idle", authRequired: false });
    await backend.syncAccount(account.id);
    expect((await client.call("app.bootstrap", {})).accounts[0]!.syncState).toMatchObject({ status: "idle", authRequired: false });
  });
});

describe("plan 293 (CASA 2.2.1): a grant Google says is gone deletes its refresh token", () => {
  async function connected() {
    const ctx = await setup();
    seed(ctx.google);
    const account = await ctx.client.call("accounts.connectGmail", {});
    await ctx.backend.syncAccount(account.id);
    const state = async () => (await ctx.client.call("app.bootstrap", {})).accounts[0]!.syncState;
    const secret = () => ctx.backend.getSecret(`account:${account.id}:refreshToken`);
    const entries: DiagEntry[] = [];
    installDiag({ proc: "backend", version: "t", build: "t", channel: "dev" });
    setDiagSink({ write: (e) => void entries.push(e), capture: () => {} });
    return { ...ctx, account, state, secret, entries };
  }

  it("invalid_grant (revoked at Google, expired, a password change): the refused refresh token is deleted, the account asks for sign-in and its work waits; signing in again stores a new one", async () => {
    const { google, backend, client, account, state, secret, entries } = await connected();
    expect(await secret()).toBe("refresh-1");
    // the user revokes Terno at myaccount.google.com (or the grant expires): Google refuses the token for good
    google.refreshTokens.delete("refresh-1");
    google.expireTokens();
    await backend.syncAccount(account.id);
    expect(await secret()).toBeNull();
    expect(await backend.store.secrets.has(`account:${account.id}:refreshToken`)).toBe(false);
    expect(await state()).toMatchObject({ status: "error", authRequired: true, lastErrorI18n: { key: "errors.gmail.revoked" } });
    expect(entries.filter((e) => e.code === "secret.access" && e.fields?.secretOp === "delete").map((e) => e.fields)).toEqual([
      { secretOp: "delete", secretKind: "refreshToken", accountId: account.id, component: "refresh", secretOutcome: "ok" },
    ]);
    // nothing is sent with it again: the account waits for a sign-in, its work is held
    const calls = google.refreshCalls;
    const thread = sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE subject = 'Viaje a Oaxaca'")!.thread_id;
    await client.call("threads.act", { threadIds: [thread], action: "star" });
    await backend.runWorker();
    await backend.syncAccount(account.id);
    expect(google.refreshCalls).toBe(calls);
    expect(sqlDb(backend.store).get("SELECT state FROM ops WHERE kind = 'star'")).toEqual({ state: "queued" });
    // signing in again stores the new grant and resumes the work
    await client.call("accounts.reconnect", { id: account.id });
    expect(google.refreshTokens.has((await secret())!)).toBe(true);
    expect(await state()).toMatchObject({ authRequired: false });
    await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state FROM ops WHERE kind = 'star'")).toEqual({ state: "succeeded" });
  });

  it("plan 293 (CASA 6.5.1): the sign-in logs each step, the request and the answer, every secret value redacted", async () => {
    const entries: DiagEntry[] = [];
    installDiag({ proc: "backend", version: "t", build: "t", channel: "dev" });
    setDiagSink({ write: (e) => void entries.push(e), capture: () => {} });
    const { google, client, backend } = await setup();
    seed(google);
    const account = await client.call("accounts.connectGmail", {});
    await backend.syncAccount(account.id);
    const signIn: Record<string, unknown>[] = entries.filter((e) => /^(signin|token)\./.test(e.code)).map((e) => ({ code: e.code, ...e.fields }));
    const port = signIn[0]?.port;
    expect(port).toEqual(expect.any(Number));
    expect(signIn).toEqual([
      { code: "signin.authorize", provider: "google", pkce: "S256", port, redirectHost: "127.0.0.1" },
      { code: "signin.callback", provider: "google", callback: "code", oauthState: "verified", authCode: "[redacted]" },
      // the fake's endpoint is a loopback URL, so "other"; Google's own is named
      { code: "signin.token_exchange", provider: "google", httpMethod: "POST", endpoint: "other", grantType: "authorization_code", authCode: "[redacted]", codeVerifier: "[redacted]", status: 200, accessToken: "[redacted]", refreshToken: "[redacted]", expiresIn: 3600, tokenType: "Bearer" },
      { code: "signin.stored", provider: "google", encrypted: true, accountId: account.id },
      // the first sync's refresh: the refresh token sent and the access token back, both redacted
      { code: "token.refresh", provider: "google", httpMethod: "POST", endpoint: "other", grantType: "refresh_token", refreshToken: "[redacted]", status: 200, accessToken: "[redacted]", expiresIn: 3600, tokenType: "Bearer" },
    ]);
    const all = JSON.stringify(entries);
    for (const secret of ["auth-code", ...google.verifiers, "tok-1", "tok-2", "refresh-1", "luis@gmail.com", "Luis"]) expect(all).not.toContain(secret);
    // none of it is a breadcrumb: never in a record or a report
    expect(breadcrumbs().filter((c) => /^(signin|token|secret)\./.test(c.code))).toEqual([]);
  });

  it.each([503, 500, 429, 401])("a transient or unproven answer (%i, even with invalid_grant's body) keeps the token", async (status) => {
    const { google, backend, account, secret } = await connected();
    google.refreshStatus = status;
    google.expireTokens();
    await backend.syncAccount(account.id);
    expect(await secret()).toBe("refresh-1");
    google.refreshStatus = null;
  });

  it("a network failure keeps the token", async () => {
    const { google, backend, account, secret } = await connected();
    google.expireTokens();
    await google.stop();
    await backend.syncAccount(account.id);
    expect(await secret()).toBe("refresh-1");
  });
});

describe("plan 25: signing a Gmail account in again (desktop)", () => {
  async function expired(behaviour?: Parameters<typeof browser>[1]) {
    const ctx = await setup(behaviour);
    seed(ctx.google);
    if (behaviour === "manual") {
      const connecting = ctx.client.call("accounts.connectGmail", {});
      await expect.poll(() => ctx.google.consents.length).toBe(1);
      await ctx.google.consents.shift()!.approve();
      var account = await connecting;
    } else account = await ctx.client.call("accounts.connectGmail", {});
    await ctx.backend.syncAccount(account.id);
    // a week later (a Testing app): Google refuses the refresh token
    await ctx.backend.setSecret(`account:${account.id}:refreshToken`, "expired");
    ctx.google.expireTokens();
    await ctx.backend.syncAccount(account.id);
    const state = async () => (await ctx.client.call("app.bootstrap", {})).accounts[0]!.syncState;
    const secret = () => ctx.backend.getSecret(`account:${account.id}:refreshToken`);
    return { ...ctx, account, state, secret };
  }

  it("an expired grant asks for a sign-in; another Google account is refused by name; the right one clears it at once", async () => {
    const { google, backend, client, account, state, secret } = await expired();
    expect(await state()).toMatchObject({ status: "error", authRequired: true, lastErrorI18n: { key: "errors.gmail.revoked" } });
    const thread = sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE subject = 'Viaje a Oaxaca'")!.thread_id;
    await client.call("threads.act", { threadIds: [thread], action: "star" });
    await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state, attempts FROM ops WHERE kind = 'star'")).toEqual({ state: "queued", attempts: 0 });

    google.email = "someone-else@gmail.com";
    await expect(client.call("accounts.reconnect", { id: account.id })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/someone-else@gmail.com, not luis@gmail.com/) });
    expect(google.loginHints.at(-1)).toBe("luis@gmail.com");
    expect(await state()).toMatchObject({ authRequired: true });
    // plan 293: the refused token was deleted when Google refused it; a sign-in as someone else stores nothing
    expect(await secret()).toBeNull();

    google.email = "luis@gmail.com";
    await client.call("accounts.reconnect", { id: account.id });
    expect(await secret()).toBe("refresh-3");
    // it stops asking at once (the sync the sign-in started may still be running)
    expect(await state()).toMatchObject({ authRequired: false, lastError: null });
    await expect.poll(async () => (await state()).status).toBe("idle");
    await backend.runWorker();
    expect(sqlDb(backend.store).get("SELECT state FROM ops WHERE kind = 'star'")).toEqual({ state: "succeeded" });
  });

  it("Codex review #4: Open again aborts the first flow (its page listener closes); only the second stores a token", async () => {
    const { google, client, account, state, secret } = await expired("manual");
    const first = client.call("accounts.reconnect", { id: account.id });
    await expect.poll(() => google.consents.length).toBe(1);
    const stale = google.consents.shift()!;
    const second = client.call("accounts.reconnect", { id: account.id });
    await expect(first).rejects.toMatchObject({ message: "Sign-in cancelled." });
    await expect.poll(() => google.consents.length).toBe(1);
    // the user finishes the first page anyway: nobody listens there any more
    await stale.approve();
    expect(await secret()).toBeNull();
    await google.consents.shift()!.approve();
    await second;
    expect(await secret()).toBe("refresh-2");
    expect(await state()).toMatchObject({ authRequired: false });
  });

  it("a newer answered flow wins while an old sync and the earlier flow's encryption are pending", async () => {
    let blockEncryption = false;
    let releaseEncryption!: () => void;
    let entered!: () => void;
    const encrypting = new Promise<void>((resolve) => { entered = resolve; });
    const encryptionGate = new Promise<void>((resolve) => { releaseEncryption = resolve; });
    const ctx = await setup("manual", { cipher: { ...plaintextCipher, encrypt: async (plain) => {
      if (blockEncryption) { blockEncryption = false; entered(); await encryptionGate; }
      return plaintextCipher.encrypt(plain);
    } } });
    seed(ctx.google);
    const connecting = ctx.client.call("accounts.connectGmail", {});
    await expect.poll(() => ctx.google.consents.length).toBe(1);
    await ctx.google.consents.shift()!.approve();
    const account = await connecting;
    await ctx.backend.syncAccount(account.id);
    // Removing the old provider must not wait for this network response.
    const [token] = [...ctx.google.validTokens].slice(-1);
    let release!: () => void;
    ctx.google.gate = { token: token!, until: new Promise<void>((r) => (release = r)) };
    const pass = ctx.backend.syncAccount(account.id);
    await expect.poll(() => ctx.google.held).toBe(1);
    blockEncryption = true;
    const first = ctx.client.call("accounts.reconnect", { id: account.id });
    const firstDone = first.then(() => "resolved", (e: Error) => e.message);
    await expect.poll(() => ctx.google.consents.length).toBe(1);
    await ctx.google.consents.shift()!.approve();
    try {
      await encrypting;
      const second = ctx.client.call("accounts.reconnect", { id: account.id });
      await expect.poll(() => ctx.google.consents.length).toBe(1);
      await ctx.google.consents.shift()!.approve();
      await second;
      expect(await ctx.backend.getSecret(`account:${account.id}:refreshToken`)).toBe("refresh-3");
    } finally {
      ctx.google.gate = null;
      release();
      releaseEncryption();
    }
    await pass;
    expect(await firstDone).toBe("Sign-in cancelled.");
    expect(await ctx.backend.getSecret(`account:${account.id}:refreshToken`)).toBe("refresh-3");
  });
});
