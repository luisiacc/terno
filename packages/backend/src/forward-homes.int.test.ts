/**
 * Plan 321 §5, on one Mac through the real backend and the real Gmail provider (its server stood in for over HTTP):
 * only an account's forward home sends its synced forwards, within an hour of confirming; a send that may not go is
 * parked without spinning while the account's other sends go, and goes when the home confirms; a home that learns it
 * isn't the home any more takes its undispatched sends back; the sent-through time it reports stops before what isn't
 * finished. The records engine is played by the test (its pulls and `homes/set` answers); the two-Mac run against the
 * real Worker is apps/cloud/test/share-homes.test.ts.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_HOLD_MS, type HomeView, type HomesSetResponse } from "@terno/cloud-protocol";
import { FORWARD_DELAY_MS } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createGmailProvider, parseRaw, type ProviderRegistry } from "@terno/mail";
import { AWAITING_HOME, type IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import type { HomesSetBody } from "./sync/engine";
import { HOME_IDLE_CONFIRM_MS, HOME_SETTLE_MS, RECEIVE_SLACK_MS, type HomesEngine } from "./sync/homes";
import type { ShareResult } from "./sync/transport";

const TEST_GOOGLE = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };
const NOW = Date.UTC(2026, 10, 1, 12);
const ADDRESS = "synthetic@example.test";
const ANA = { name: "Ana", email: "ana@books.test" };
const LUIS = { name: "Luis", email: "luis@books.test" };
const ME = "mac-studio";
const OTHER = "mac-laptop";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

/** the records engine as the homes see it: what pulls said, and `homes/set` answered as the share object would */
class FakeEngine implements HomesEngine {
  readonly installId = ME;
  readonly views = new Map<string, HomeView>();
  readonly calls: HomesSetBody[] = [];
  /** `homes/set` can't reach Terno */
  unreachable = false;
  constructor(private readonly clock: { now: number }) {}
  // plan 321's records (the categories' own tests play them): nothing recorded, nothing in the mirror
  readonly acct = "acct";
  async change(): Promise<null> {
    return null;
  }
  changed(): void {}
  async current(): Promise<null> {
    return null;
  }
  async recordMaker(): Promise<null> {
    return null;
  }
  homes(): readonly HomeView[] {
    return [...this.views.values()];
  }
  addressToken(address: string): string {
    return `token:${address.trim().toLowerCase()}`;
  }
  serverNow(): number {
    return this.clock.now;
  }
  async settled(): Promise<void> {}
  /** what the next pull says of the address's home */
  pull(o: Partial<HomeView>): void {
    const token = this.addressToken(ADDRESS);
    this.views.set(token, { token, installId: ME, released: false, homeSeenAt: this.clock.now, sentThrough: null, activeAfter: 0, ...o });
  }
  async setHome(req: HomesSetBody): Promise<ShareResult<HomesSetResponse> | null> {
    this.calls.push(req);
    if (this.unreachable) return { ok: false, failure: { kind: "unreachable" } };
    const v = this.views.get(req.token);
    const mine = v?.installId === ME && !v.released;
    if (req.op === "confirm" && mine) this.views.set(req.token, { ...v!, homeSeenAt: this.clock.now, sentThrough: req.sentThrough });
    if (req.op === "release" && mine) this.views.set(req.token, { ...v!, released: true, homeSeenAt: this.clock.now });
    const home = this.views.get(req.token) ?? { token: req.token, installId: null, released: false, homeSeenAt: null, sentThrough: null, activeAfter: this.clock.now };
    return { ok: true, value: { time: this.clock.now, seq: 0, epoch: 1, gen: 0, home, previous: null, activeAfter: home.activeAfter } };
  }
}

/** a backend with a Gmail account whose server is stood in for, on a clock the test moves, with synced forwards and a home */
async function homed(o: { synced?: boolean; paired?: boolean } = {}) {
  const delivered: { to: string[]; subject: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") res.end(JSON.stringify({ access_token: "synthetic-access", token_type: "Bearer", expires_in: 3600 }));
    else if (req.url === "/gmail/profile") res.end(JSON.stringify({ emailAddress: ADDRESS, historyId: "1" }));
    else if (req.url === "/gmail/messages/send") {
      const parsed = await parseRaw(Buffer.from((JSON.parse(Buffer.concat(chunks).toString()) as { raw: string }).raw, "base64url"));
      delivered.push({ to: parsed.to.map((a) => a.email), subject: parsed.subject });
      res.end(JSON.stringify({ id: `sent-${delivered.length}`, threadId: "thread-synthetic" }));
    } else {
      res.statusCode = 404;
      res.end("{}");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const providers: ProviderRegistry = { create: (ctx) => createGmailProvider(ctx, { endpoints: { token: `${origin}/token`, api: `${origin}/gmail` } }), async verifyImap() {}, async connectGmail() { throw new Error("unused"); } };
  const clock = { now: NOW };
  const dir = mkdtempSync(join(tmpdir(), "terno-forward-homes-"));
  const backend = new Backend({ googleClients: TEST_GOOGLE, dbPath: join(dir, "mail.db"), providers, version: "test", cipher: plaintextCipher, autoSync: false, instantSearch: false, iconTransport: null, now: () => clock.now });
  const [a, b] = createMemoryTransportPair();
  backend.connect(b, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(a);
  cleanup.push(async () => {
    client.close();
    await backend.stop();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  });
  const { account } = await backend.store.accounts.create({ kind: "gmail", email: ADDRESS, displayName: "Synthetic", color: "brown", providerConfig: {}, now: 1 });
  await backend.setSecret(`account:${account.id}:refreshToken`, "synthetic-refresh");
  await (await backend.provider(account.id))!.verify();
  const engine = new FakeEngine(clock);
  if (o.paired !== false) vi.spyOn(backend.devices, "records").mockReturnValue(engine as never);
  if (o.synced !== false) backend.forwardHomes.useSyncedForwards(() => true);
  // the forward approvals are plan 321's records' (categories.test.ts): here every rule is approved
  vi.spyOn(backend.categorySync, "unapproved").mockResolvedValue([]);
  const cat = await client.call("categories.create", { name: "Facturas", color: "amber" });
  await client.call("filters.save", { name: "Facturas", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "Factura" }], actions: [{ type: "addCategory", categoryId: cat.id }] } });
  await client.call("categories.setForward", { categoryId: cat.id, forward: { addresses: [ANA], enabled: true } });
  await backend.forwards.rules();
  return { backend, client, accountId: account.id, clock, delivered, engine };
}

type T = Awaited<ReturnType<typeof homed>>;

const turn = () => new Promise((r) => setImmediate(r));
async function settle() {
  for (let i = 0; i < 30; i++) await turn();
}

/** an invoice arriving live (the filter files it into the forwarding category); `receivedAt`: its server's receive time */
async function arrive(t: T, subject: string, receivedAt?: number): Promise<number> {
  const message: IncomingMessage = {
    accountId: t.accountId, providerMsgId: `invoice-${subject}`, providerThreadId: null, rfcMessageId: `${subject.replace(/\W/g, "")}@shop.test`, inReplyTo: null, references: [],
    from: { name: "Tienda", email: "facturas@shop.test" }, to: [{ name: "Me", email: ADDRESS }], cc: [], bcc: [],
    subject, date: t.clock.now - 60_000, ...(receivedAt !== undefined && { receivedAt }), snippet: "Total: 10", bodyText: "Total: 10", bodyHtml: null, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 200,
  };
  const { inserted } = await t.backend.ingestSliced([message], true, undefined, undefined, undefined, undefined, undefined, true);
  await settle();
  return inserted[0]!;
}

/** the 10 s pass and the queue looks: a forward due now is queued as a send op */
async function queue(t: T): Promise<void> {
  t.clock.now += FORWARD_DELAY_MS;
  t.backend.forwards.poke();
  await settle();
}

async function forwardOf(t: T, messageId: number) {
  return (await t.client.call("forwards.list", {})).items.find((f) => f.messageId === messageId);
}

/** the send op a forward queued */
async function opOf(t: T, messageId: number): Promise<string> {
  const row = (await t.backend.store.forwards.list(t.clock.now, 50)).find((r) => r.messageId === messageId)!;
  return row.opIds[0]!;
}

describe("plan 321 §5: a forward's home, on one Mac", () => {
  it("a forward's send this Mac may not make parks without spinning, the account's other sends go, and it goes when the home confirms", async () => {
    const t = await homed();
    t.engine.pull({});
    await t.backend.forwardHomes.refresh();
    const id = await arrive(t, "Factura 1");
    await queue(t);
    const op = await opOf(t, id);
    // an hour on without a confirmation (Terno out of reach): the home holds
    t.clock.now += HOME_HOLD_MS;
    t.engine.unreachable = true;
    const plain = await t.backend.store.compose.queueSend({ accountId: t.accountId, to: [LUIS], cc: [], bcc: [], subject: "Hola", bodyText: "hola", recordReply: false, now: t.clock.now });
    const claims = vi.spyOn(t.backend.store.ops, "claimReady");
    await t.backend.runWorker();
    await settle();
    expect(t.delivered).toEqual([{ to: [LUIS.email], subject: "Hola" }]);
    expect(await t.backend.store.ops.get(op)).toMatchObject({ state: "queued", next_attempt_at: AWAITING_HOME, attempts: 0 });
    expect((await t.backend.store.ops.get(plain.opId))?.state).toBe("succeeded");
    // claimed once, then never again: no loop, no timer
    const claimedForward = async () => (await Promise.all(claims.mock.results.map((r) => r.value as Promise<{ id: string }[]>))).flat().filter((o) => o.id === op).length;
    await t.backend.runWorker();
    await t.backend.runWorker();
    expect(await claimedForward()).toBe(1);
    expect(claims.mock.calls.length).toBeLessThanOrEqual(4);
    expect(await t.backend.store.ops.nextAttemptAt()).toBeNull();
    // Terno answers: the home confirms (before the next mail), and what waited goes
    t.engine.unreachable = false;
    await t.backend.forwardHomes.beforeIngest(t.accountId);
    await settle();
    await t.backend.runWorker();
    await settle();
    expect(t.delivered.map((d) => d.subject)).toEqual(["Hola", "Fwd: Factura 1"]);
    expect((await forwardOf(t, id))?.status).toBe("sent");
  });

  it("the hour rule: past it nothing is planned and no timer waits; the confirmation plans and sends what came meanwhile", async () => {
    const t = await homed();
    t.engine.pull({ homeSeenAt: NOW - HOME_HOLD_MS - 1 });
    await t.backend.forwardHomes.refresh();
    const id = await arrive(t, "Factura 2");
    expect(await forwardOf(t, id)).toBeUndefined();
    expect(t.backend.forwards.nextAt).toBeNull();
    await queue(t);
    await t.backend.runWorker();
    expect(t.delivered).toEqual([]);
    // a confirmation that can't go changes nothing
    t.engine.unreachable = true;
    await t.backend.forwardHomes.beforeIngest(t.accountId);
    await settle();
    expect(await forwardOf(t, id)).toBeUndefined();
    t.engine.unreachable = false;
    await t.backend.forwardHomes.beforeIngest(t.accountId);
    await settle();
    expect((await forwardOf(t, id))?.status).toBe("waiting");
    await queue(t);
    await t.backend.runWorker();
    await settle();
    expect(t.delivered.map((d) => d.to)).toEqual([[ANA.email]]);
  });

  it("a new home holds until its activeAfter; its one timer is that moment, and then it may send", async () => {
    const t = await homed();
    t.engine.pull({ activeAfter: NOW + 60 * 60_000 });
    await t.backend.forwardHomes.refresh();
    expect(await t.backend.forwardHomes.mayForward(t.accountId)).toBe(false);
    // the one timer is the moment it may send
    expect(t.backend.forwardHomes.nextAt).toBe(NOW + 60 * 60_000);
    t.clock.now = NOW + 60 * 60_000;
    t.engine.pull({ activeAfter: NOW + 60 * 60_000 });
    await t.backend.forwardHomes.refresh();
    expect(await t.backend.forwardHomes.mayForward(t.accountId)).toBe(true);
  });

  it("a home that learns another device is the home cancels what waits and takes back its undispatched sends", async () => {
    const t = await homed();
    t.engine.pull({});
    await t.backend.forwardHomes.refresh();
    const sent = await arrive(t, "Factura 3");
    await queue(t);
    const op = await opOf(t, sent);
    const waiting = await arrive(t, "Factura 4");
    expect((await forwardOf(t, waiting))?.status).toBe("waiting");
    // the pull says the laptop took it over
    t.engine.pull({ installId: OTHER });
    t.backend.forwardHomes.pulled(t.engine.homes());
    await settle();
    expect(await t.backend.store.ops.get(op)).toBeNull();
    expect(await forwardOf(t, sent)).toMatchObject({ status: "cancelled", reason: "forward.reason.otherDevice" });
    expect(await forwardOf(t, waiting)).toMatchObject({ status: "cancelled", reason: "forward.reason.otherDevice" });
    await queue(t);
    await t.backend.runWorker();
    expect(t.delivered).toEqual([]);
    // and nothing new is planned for that account here (its marks are still written, for a take-over)
    const later = await arrive(t, "Factura 5");
    expect(await forwardOf(t, later)).toBeUndefined();
    expect(await t.backend.store.forwards.eligiblePage(t.clock.now, 0, 10)).toContain(later);
  });

  it("sends parked while no device was the home are taken back once another device takes it", async () => {
    const t = await homed();
    t.engine.pull({});
    await t.backend.forwardHomes.refresh();
    const id = await arrive(t, "Factura 8");
    await queue(t);
    const op = await opOf(t, id);
    // the home row went (an epoch change it couldn't map): no device is the home, the send parks
    t.engine.views.clear();
    await t.backend.forwardHomes.refresh();
    await t.backend.runWorker();
    expect((await t.backend.store.ops.get(op))?.next_attempt_at).toBe(AWAITING_HOME);
    // the laptop takes it: this Mac's parked send is taken back, never sent
    t.engine.pull({ installId: OTHER });
    await t.backend.forwardHomes.refresh();
    expect(await t.backend.store.ops.get(op)).toBeNull();
    expect(await forwardOf(t, id)).toMatchObject({ status: "cancelled", reason: "forward.reason.otherDevice" });
    // the laptop confirming again changes nothing more here
    const dropped = vi.spyOn(t.backend.store.forwards, "leaveHome");
    t.clock.now += 60_000;
    t.engine.pull({ installId: OTHER });
    await t.backend.forwardHomes.refresh();
    expect(dropped).not.toHaveBeenCalled();
  });

  it("the sent-through time: the last settled pass's start, less the slack, never past the earliest forward not finished", async () => {
    const t = await homed();
    t.engine.pull({});
    await t.backend.forwardHomes.refresh();
    const start = t.clock.now;
    await t.backend.forwardHomes.passDone(t.accountId, start, true);
    // a pass with new mail confirms once its forwards have settled: one timer, 30 s on
    expect(t.backend.forwardHomes.nextAt).toBe(start + HOME_SETTLE_MS);
    const received = start - 2 * RECEIVE_SLACK_MS;
    const id = await arrive(t, "Factura 6", received);
    const confirmed = () => t.engine.calls.filter((c) => c.op === "confirm").map((c) => (c as { sentThrough: number }).sentThrough);
    // the server's last confirmation (as pulled) is fresh: none before this mail; 16 minutes on, one
    await t.backend.forwardHomes.beforeIngest(t.accountId);
    expect(confirmed()).toEqual([]);
    t.clock.now += 16 * 60_000;
    await t.backend.forwardHomes.beforeIngest(t.accountId);
    expect(confirmed()).toEqual([received - 1]);
    // sent: everything up to the pass's start is
    await queue(t);
    await t.backend.runWorker();
    await settle();
    expect((await forwardOf(t, id))?.status).toBe("sent");
    t.clock.now += 16 * 60_000;
    await t.backend.forwardHomes.beforeIngest(t.accountId);
    expect(confirmed()).toEqual([received - 1, start - RECEIVE_SLACK_MS]);
    // idle: twice a day, and only while it's a home
    expect(t.backend.forwardHomes.nextAt).toBe(t.clock.now + HOME_IDLE_CONFIRM_MS);
    t.engine.pull({ installId: OTHER });
    await t.backend.forwardHomes.refresh();
    expect(t.backend.forwardHomes.nextAt).toBeNull();
  });

  it("plan 574: a link whose server time has a fraction still confirms whole milliseconds (the server refuses any other)", async () => {
    const t = await homed();
    t.engine.pull({});
    await t.backend.forwardHomes.refresh();
    vi.spyOn(t.engine, "serverNow").mockImplementation(() => t.clock.now + 0.5);
    const start = t.clock.now;
    await t.backend.forwardHomes.passDone(t.accountId, start, true);
    await queue(t);
    await t.backend.runWorker();
    await settle();
    t.clock.now += 16 * 60_000;
    await t.backend.forwardHomes.beforeIngest(t.accountId);
    const confirmed = t.engine.calls.filter((c) => c.op === "confirm").map((c) => (c as { sentThrough: number }).sentThrough);
    expect(confirmed).toEqual([start - RECEIVE_SLACK_MS]);
  });

  it("another device starting over stops this home; pairing into that epoch, where the object still names this Mac, it's the home again (the staging run)", async () => {
    const t = await homed();
    t.engine.pull({ rev: 5 });
    await t.backend.forwardHomes.refresh();
    expect(t.backend.forwardHomes.home(ADDRESS)?.self).toBe(true);
    // set up again elsewhere: this Mac stops being the home, whatever it knew
    const records = vi.spyOn(t.backend.devices, "records").mockReturnValue(null);
    const standing = vi.spyOn(t.backend.devices, "standing").mockReturnValue("setUpElsewhere");
    t.backend.forwardHomes.standingChanged();
    await settle();
    expect(t.backend.forwardHomes.home(ADDRESS)?.self).toBe(false);
    // added to that epoch: its pull names this Mac the home at the revision it had heard before
    records.mockReturnValue(t.engine as never);
    standing.mockReturnValue("paired");
    t.backend.forwardHomes.standingChanged();
    await t.backend.forwardHomes.refresh();
    expect(t.backend.forwardHomes.home(ADDRESS)?.self).toBe(true);
    expect(await t.backend.forwardHomes.mayForward(t.accountId)).toBe(true);
  });

  it("without a synced forward, or once sharing is gone where it was the home, forwarding is plan 116's", async () => {
    const t = await homed({ synced: false, paired: false });
    const id = await arrive(t, "Factura 7");
    await queue(t);
    await t.backend.runWorker();
    await settle();
    expect((await forwardOf(t, id))?.status).toBe("sent");

    // sharing deleted (410) on the Mac that was the home: it goes on locally, hour or not
    const g = await homed();
    g.engine.pull({ homeSeenAt: NOW - 2 * HOME_HOLD_MS });
    await g.backend.forwardHomes.refresh();
    expect(await g.backend.forwardHomes.mayForward(g.accountId)).toBe(false);
    vi.spyOn(g.backend.devices, "records").mockReturnValue(null);
    vi.spyOn(g.backend.devices, "standing").mockReturnValue("gone");
    expect(await g.backend.forwardHomes.mayForward(g.accountId)).toBe(true);
  });
});
