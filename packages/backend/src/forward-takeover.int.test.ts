/**
 * Plan 321 §5, taking a forward home over, between two real backends (the studio and the laptop, one Gmail mailbox each
 * through the real Gmail provider, its server stood in for over HTTP) and one stand-in for the share object's homes (the
 * real Worker's run is apps/cloud/test/share-homes.test.ts): accepted only against a day-old confirmation, a release or a
 * removal; the mail split by the server's receive time against the old home's last contact and sent-through time; the
 * stretch between put to the person, never sent on its own; past plan 116's live-only gates; a planned move by the home.
 * Every message goes once across both Macs, or is put to the person.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_HOLD_MS, HOME_STALE_MS, type HomeView, type HomesSetResponse } from "@terno/cloud-protocol";
import { FORWARD_DELAY_MS, type ForwardSyncState } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createGmailProvider, parseRaw, type ProviderRegistry } from "@terno/mail";
import type { IncomingMessage, SyncRecord } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import type { HomesSetBody } from "./sync/engine";
import type { ShareResult } from "./sync/transport";

const TEST_GOOGLE = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };
const H = 3_600_000;
const NOW = Date.UTC(2026, 10, 2, 12);
const ADDRESS = "synthetic@example.test";
const ANA = { name: "Ana", email: "ana@books.test" };
const STUDIO = "mac-studio";
const LAPTOP = "mac-laptop";
const NAMES: Record<string, string> = { [STUDIO]: "Studio", [LAPTOP]: "Laptop" };

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});

interface Row {
  installId: string | null;
  released: boolean;
  homeSeenAt: number | null;
  sentThrough: number | null;
  activeAfter: number;
}

/** the share object's homes, as apps/cloud/src/share/homes.ts keeps them (one clock, the test's) */
class FakeObject {
  readonly rows = new Map<string, Row>();
  readonly members = new Set([STUDIO, LAPTOP]);
  constructor(readonly clock: { now: number }) {}
  view(token: string): HomeView | null {
    const r = this.rows.get(token);
    return r ? { token, ...r } : null;
  }
  set(me: string, req: HomesSetBody): ShareResult<HomesSetResponse> {
    const now = this.clock.now;
    const row = this.rows.get(req.token);
    const isHome = !!row && row.installId === me && !row.released;
    let previous: { installId: string; homeSeenAt: number | null; sentThrough: number | null } | null = null;
    if (req.op === "confirm" && isHome) Object.assign(row!, { homeSeenAt: now, sentThrough: req.sentThrough });
    if (req.op === "release" && isHome) Object.assign(row!, { released: true, homeSeenAt: now });
    if (req.op === "move" && isHome) {
      previous = { installId: me, homeSeenAt: now, sentThrough: row!.sentThrough };
      Object.assign(row!, { installId: req.to, released: false, homeSeenAt: now, activeAfter: now });
    }
    if (req.op === "take") {
      if (!row) this.rows.set(req.token, { installId: me, released: false, homeSeenAt: now, sentThrough: null, activeAfter: now });
      else if (!isHome) {
        const takeable = row.released || row.installId === null || !this.members.has(row.installId) || row.homeSeenAt === null ? 0 : row.homeSeenAt + HOME_STALE_MS;
        if (req.replaces !== row.installId || takeable > now) return { ok: false, failure: { kind: "homeActive", until: Math.max(takeable, now) } };
        previous = row.installId === null ? null : { installId: row.installId, homeSeenAt: row.homeSeenAt, sentThrough: row.sentThrough };
        const activeAfter = row.released ? now : Math.max(now, (row.homeSeenAt ?? 0) + HOME_HOLD_MS);
        this.rows.set(req.token, { installId: me, released: false, homeSeenAt: now, sentThrough: null, activeAfter });
      }
    }
    const home = this.view(req.token) ?? { token: req.token, installId: null, released: false, homeSeenAt: null, sentThrough: null, activeAfter: now };
    return { ok: true, value: { time: now, seq: 0, epoch: 1, gen: 0, home, previous, activeAfter: home.activeAfter } };
  }
}

/** a Mac's records engine as the homes and the take-over see it: the object's homes, device names, nothing else synced */
class FakeEngine {
  readonly acct = "acct";
  /** what the last pull said (a Mac learns a change only by reaching Terno) */
  private pulledViews: HomeView[] = [];
  unreachable = false;
  constructor(readonly installId: string, private readonly object: FakeObject) {}
  addressToken(address: string): string {
    return `token:${address.trim().toLowerCase()}`;
  }
  serverNow(): number {
    return this.object.clock.now;
  }
  homes(): readonly HomeView[] {
    return this.pulledViews;
  }
  /** a pull: what the object has now */
  pull(): readonly HomeView[] {
    const v = this.object.view(this.addressToken(ADDRESS));
    this.pulledViews = v ? [v] : [];
    return this.pulledViews;
  }
  /** the pull an engine makes as it starts (Forwarding's first look waits for it) */
  async settled(): Promise<void> {
    this.pull();
  }
  async setHome(req: HomesSetBody): Promise<ShareResult<HomesSetResponse> | null> {
    if (this.unreachable) return { ok: false, failure: { kind: "unreachable" } };
    const res = this.object.set(this.installId, req);
    if (res.ok) this.pulledViews = [res.value.home];
    return res;
  }
  async current(kind: string, key: string): Promise<SyncRecord | null> {
    return kind === "device" && NAMES[key] ? ({ kind, key, value: JSON.stringify({ name: NAMES[key], addedAt: 1 }), deleted: false } as SyncRecord) : null;
  }
  async writeLocal(): Promise<void> {}
  async change(): Promise<null> {
    return null;
  }
  changed(): void {}
  async recordMaker(): Promise<null> {
    return null;
  }
}

/** one Mac: a backend with the mailbox, a forwarding category its filter files invoices into, and its engine */
async function mac(installId: string, object: FakeObject) {
  const delivered: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") res.end(JSON.stringify({ access_token: "synthetic-access", token_type: "Bearer", expires_in: 3600 }));
    else if (req.url === "/gmail/profile") res.end(JSON.stringify({ emailAddress: ADDRESS, historyId: "1" }));
    else if (req.url === "/gmail/messages/send") {
      const parsed = await parseRaw(Buffer.from((JSON.parse(Buffer.concat(chunks).toString()) as { raw: string }).raw, "base64url"));
      delivered.push(parsed.subject.replace(/^Fwd: /, ""));
      res.end(JSON.stringify({ id: `sent-${installId}-${delivered.length}`, threadId: "thread-synthetic" }));
    } else {
      res.statusCode = 404;
      res.end("{}");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const providers: ProviderRegistry = { create: (ctx) => createGmailProvider(ctx, { endpoints: { token: `${origin}/token`, api: `${origin}/gmail` } }), async verifyImap() {}, async connectGmail() { throw new Error("unused"); } };
  const clock = object.clock;
  const dir = mkdtempSync(join(tmpdir(), "terno-takeover-"));
  const backend = new Backend({ googleClients: TEST_GOOGLE, dbPath: join(dir, "mail.db"), providers, version: "test", cipher: plaintextCipher, autoSync: false, instantSearch: false, iconTransport: null, now: () => clock.now, log: () => {} });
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
  const engine = new FakeEngine(installId, object);
  vi.spyOn(backend.devices, "records").mockReturnValue(engine as never);
  // the forward's approvals are plan 321's records' (categories.test.ts): here it's approved for the account everywhere
  vi.spyOn(backend.categorySync, "unapproved").mockResolvedValue([]);
  const cat = await client.call("categories.create", { name: "Facturas", color: "amber" });
  await client.call("filters.save", { name: "Facturas", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "Factura" }], actions: [{ type: "addCategory", categoryId: cat.id }] } });
  await client.call("categories.setForward", { categoryId: cat.id, forward: { addresses: [ANA], enabled: true } });
  // the rule's forwarding `since` travels with its record: the same on both Macs
  await backend.store.forwards.setSince({ kind: "category", id: cat.id }, NOW - 10 * 24 * H);
  await backend.forwards.rules();
  const accountId = account.id;
  /** a pull: the homes as the object has them now, taken in */
  const pull = async () => {
    backend.forwardHomes.pulled(engine.pull());
    await backend.forwardHomes.refresh();
    await settle();
  };
  /** an invoice arriving live here now, received by its server at `receivedAt` */
  const arrive = async (subject: string, receivedAt: number, o: { file?: boolean } = {}) => {
    const message: IncomingMessage = {
      accountId, providerMsgId: `m-${subject}`, providerThreadId: `t-${subject}`, rfcMessageId: `${subject.replace(/\W/g, "")}@shop.test`, inReplyTo: null, references: [],
      from: { name: "Tienda", email: "facturas@shop.test" }, to: [{ name: "Me", email: ADDRESS }], cc: [], bcc: [],
      subject: o.file === false ? `Pedido ${subject}` : `Factura ${subject}`, date: receivedAt, receivedAt, snippet: "", bodyText: "Total: 10", bodyHtml: null, bodyState: "full", listId: null,
      isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 200,
    };
    const { inserted } = await backend.ingestSliced([message], true, undefined, undefined, undefined, undefined, undefined, true);
    await settle();
    return inserted[0]!;
  };
  /** the 10 s pass and the ops worker: what's due goes */
  const send = async () => {
    clock.now += FORWARD_DELAY_MS;
    backend.forwards.poke();
    await settle();
    await backend.runWorker();
    await settle();
  };
  const state = (): Promise<ForwardSyncState> => client.call("forwards.syncState", {});
  const threadOf = async (messageId: number) => (await backend.store.debug.snapshot()).messages.find((m) => m.id === messageId)!.threadId;
  return { backend, client, engine, accountId, cat, delivered, pull, arrive, send, state, threadOf };
}

const turn = () => new Promise((r) => setImmediate(r));
async function settle() {
  for (let i = 0; i < 40; i++) await turn();
}

/** two Macs on one clock; the studio the home, its first take made by itself once a pull said there was none */
async function pairOf() {
  const clock = { now: NOW };
  const object = new FakeObject(clock);
  const studio = await mac(STUDIO, object);
  const laptop = await mac(LAPTOP, object);
  await studio.pull();
  await vi.waitFor(() => expect(object.rows.get(studio.engine.addressToken(ADDRESS))?.installId).toBe(STUDIO));
  await studio.pull();
  await laptop.pull();
  return { clock, object, studio, laptop };
}

describe("plan 321 §5: a take-over between two Macs", () => {
  it("only after a day without the home's confirmation; split by receive time; the stretch it can't be sure of is put to the person; past the live-only gates", async () => {
    const { clock, studio, laptop } = await pairOf();
    expect(await laptop.backend.forwardHomes.mayForward(laptop.accountId)).toBe(false);
    // both Macs take the morning's invoice in; only the studio forwards it, and confirms (its sent-through time)
    const t0 = clock.now;
    await studio.arrive("1", t0 - 60_000);
    await laptop.arrive("1", t0 - 60_000);
    await studio.send();
    expect(studio.delivered).toEqual(["Factura 1"]);
    clock.now += 16 * 60_000;
    await studio.backend.forwardHomes.passDone(studio.accountId, t0 + 15 * 60_000, false);
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const contact = clock.now;
    // then the studio goes quiet. An invoice comes 20 minutes later (may have gone out from the studio: it was on), another
    // 3 hours on (after its hour), and one the person files by hand on the laptop an hour after it came (a late filing)
    await laptop.pull();
    await laptop.arrive("2", contact + 20 * 60_000);
    await laptop.arrive("3", contact + 3 * H);
    const late = await laptop.arrive("4", contact + 4 * H, { file: false });
    clock.now = contact + 5 * H;
    await laptop.client.call("categories.addThreads", { categoryId: laptop.cat.id, threadIds: [await laptop.threadOf(late)], source: "picker" });
    // not a day yet: nothing offered, and the object refuses a take
    await laptop.pull();
    expect((await laptop.state()).accounts[0]!.away).toBeNull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: false });
    expect(await laptop.backend.forwardHomes.take(laptop.accountId, STUDIO)).toMatchObject({ ok: false, failure: { kind: "homeActive" } });

    // a day after the studio's last confirmation: offered, with the time it went quiet
    clock.now = contact + HOME_STALE_MS + 60_000;
    await laptop.pull();
    expect((await laptop.state()).accounts[0]).toMatchObject({ away: { device: "Studio", since: contact }, home: { self: false, device: "Studio" } });
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    await settle();
    // from the hour after its last contact on, the laptop forwards itself: 3, and 4 though it was filed late by hand
    await laptop.send();
    expect([...laptop.delivered].sort()).toEqual(["Factura 3", "Pedido 4"]);
    // up to the sent-through time was the studio's (1, never again); 20 minutes after its contact is put to the person
    const s = (await laptop.state()).accounts[0]!;
    expect(s).toMatchObject({ home: { self: true }, away: null, unsure: { device: "Studio", count: 1, from: contact + 20 * 60_000, to: contact + 20 * 60_000 } });
    // never on its own: the sweep at start, an hour on (the laptop confirming as a home does), plans nothing of it
    clock.now += H;
    await laptop.backend.forwardHomes.beforeIngest(laptop.accountId);
    await laptop.backend.forwards.sweep();
    await laptop.send();
    expect(laptop.delivered).toHaveLength(2);
    // the person's answer: Forward them
    expect(await laptop.client.call("forwards.answerTakeOver", { accountId: laptop.accountId, forward: true })).toEqual({ planned: 1 });
    await laptop.send();
    expect([...laptop.delivered].sort()).toEqual(["Factura 2", "Factura 3", "Pedido 4"]);
    expect((await laptop.state()).accounts[0]!.unsure).toBeNull();
    expect(studio.delivered).toEqual(["Factura 1"]);
  }, 30_000);

  it("Leave them sends nothing; the studio coming back pulls, learns it isn't the home, and drops what it queued", async () => {
    const { clock, studio, laptop } = await pairOf();
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const contact = clock.now;
    // an invoice in the studio's 10 s as it goes to sleep (the laptop has it too)
    for (const m of [studio, laptop]) await m.arrive("1", contact - 1000);
    expect((await studio.client.call("forwards.list", {})).items[0]).toMatchObject({ status: "waiting" });
    clock.now = contact + HOME_STALE_MS;
    await laptop.pull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    expect((await laptop.state()).accounts[0]!.unsure).toMatchObject({ count: 1 });
    expect(await laptop.client.call("forwards.answerTakeOver", { accountId: laptop.accountId, forward: false })).toEqual({ planned: 0 });
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
    expect((await laptop.state()).accounts[0]!.unsure).toBeNull();
    // the studio wakes: its first look's pull says the laptop is the home, and what it queued drops; nothing goes
    await studio.backend.forwards.start();
    await settle();
    await studio.send();
    expect(studio.delivered).toEqual([]);
    expect((await studio.client.call("forwards.list", {})).items[0]).toMatchObject({ status: "cancelled", reason: "forward.reason.otherDevice" });
  }, 30_000);

  it("a home that woke briefly: its confirmation's sent-through time stayed where its backlog began, so the backlog is put to the person", async () => {
    const { clock, studio, laptop } = await pairOf();
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const first = clock.now;
    // the night's invoices (the studio asleep); the laptop takes them in late, in the morning
    clock.now = first + 10 * H;
    for (const [n, at] of [["1", first + 2 * H], ["2", first + 6 * H]] as const) await laptop.arrive(n, at);
    // the studio wakes for a moment: it confirms (its sent-through time unmoved: it took nothing in) and sleeps again
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const woke = clock.now;
    clock.now = woke + HOME_STALE_MS;
    await laptop.arrive("3", woke + 2 * H);
    await laptop.pull();
    await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId });
    await settle();
    await laptop.send();
    // after the wake's hour: its own; the night's two, received before, put to the person (never sent twice, never lost)
    expect(laptop.delivered).toEqual(["Factura 3"]);
    expect((await laptop.state()).accounts[0]!.unsure).toMatchObject({ count: 2, from: first + 2 * H, to: first + 6 * H });
  }, 30_000);

  it("removing the home device offers the take-over at once; the new home holds until the old one's hour runs out, then sends what comes", async () => {
    const { clock, object, studio, laptop } = await pairOf();
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const contact = clock.now;
    clock.now += 10 * 60_000;
    await laptop.arrive("1", contact + 5 * 60_000);
    // Devices → Remove on the laptop: the studio isn't one of the account's devices any more
    object.members.delete(STUDIO);
    (laptop.backend as unknown as { devicesState: unknown }).devicesState = { status: "paired", switches: { shareAiWork: true, syncSettings: true }, devices: [{ installId: LAPTOP }] };
    await laptop.pull();
    expect((await laptop.state()).accounts[0]!.away).toMatchObject({ device: "Studio" });
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    await settle();
    // within the studio's hour: held (it might still be sending under its own)
    expect(await laptop.backend.forwardHomes.mayForward(laptop.accountId)).toBe(false);
    expect((await laptop.state()).accounts[0]!.holding).toBe(true);
    clock.now = contact + 30 * 60_000;
    await laptop.arrive("2", clock.now - 1000);
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
    // the hour over: it may send, and what comes now goes; what came within the hour is the person's
    clock.now = contact + H + 60_000;
    await laptop.pull();
    await laptop.arrive("3", clock.now - 1000);
    await laptop.send();
    expect(laptop.delivered).toEqual(["Factura 3"]);
    expect((await laptop.state()).accounts[0]!).toMatchObject({ holding: false, unsure: { count: 2, from: contact + 5 * 60_000, to: contact + 30 * 60_000 - 1000 } });
    expect(studio.delivered).toEqual([]);
  }, 30_000);

  it("after days away: the last three days after the old home's hour forward on their own", async () => {
    const { clock, studio, laptop } = await pairOf();
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const contact = clock.now;
    // five days of invoices taken in by the laptop alone as they came, three a day
    for (let d = 0; d < 5; d++) {
      for (let i = 0; i < 3; i++) {
        const at = contact + 2 * H + d * 24 * H + i * H;
        clock.now = at + 30_000;
        await laptop.arrive(`${d}-${i}`, at);
      }
    }
    clock.now = contact + 5 * 24 * H + 30 * 60_000;
    await laptop.pull();
    await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId });
    await settle();
    await laptop.send();
    // three days back from now (older mail is past plan 116's three days: never sent)
    expect([...laptop.delivered].sort()).toEqual(["2-0", "2-1", "2-2", "3-0", "3-1", "3-2", "4-0", "4-1", "4-2"].map((n) => `Factura ${n}`));
    expect((await laptop.state()).accounts[0]!.unsure).toBeNull();
  }, 30_000);

  it("a planned move by the home: it lets its queue finish, the new home takes over from its hand-over point, each message forwarded once", async () => {
    const { clock, studio, laptop } = await pairOf();
    // invoice 1 gone from the studio; invoice 2 in its 10 s as the person moves the home
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 2000);
    await studio.send();
    for (const m of [studio, laptop]) await m.arrive("2", clock.now - 1000);
    const moved = studio.client.call("forwards.moveHome", { accountId: studio.accountId, to: LAPTOP });
    await settle();
    await studio.send();
    expect(await moved).toEqual({ ok: true });
    expect(studio.delivered).toEqual(["Factura 1", "Factura 2"]);
    expect(await studio.backend.forwardHomes.mayForward(studio.accountId)).toBe(false);
    // the laptop sees itself named: it may send at once, from after the studio's hand-over point
    await laptop.pull();
    expect(await laptop.backend.forwardHomes.mayForward(laptop.accountId)).toBe(true);
    await laptop.backend.forwards.sweep();
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
    for (const m of [studio, laptop]) await m.arrive("3", clock.now - 500);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual(["Factura 1", "Factura 2"]);
    expect(laptop.delivered).toEqual(["Factura 3"]);
    // the old home's dialog names the new one
    await studio.pull();
    expect((await studio.state()).accounts[0]!.home).toEqual({ self: false, device: "Laptop" });
  }, 30_000);
});
