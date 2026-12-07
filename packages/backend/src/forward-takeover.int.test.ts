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
import { FORWARD_DELAY_MS, type DevicesStatus, type ForwardSyncState } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createGmailProvider, parseRaw, type ProviderRegistry } from "@terno/mail";
import type { IncomingMessage, SyncRecord } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import type { HomesSetBody } from "./sync/engine";
import { HOME_RETRY_MS } from "./sync/homes";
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
  /** the home a take or move replaced, kept with it (a resent take answers it again) */
  previous?: Previous | null;
  /** the row's revision: the object's counter, bumped by every change to any home */
  rev?: number;
}

type Previous = { installId: string; homeSeenAt: number | null; sentThrough: number | null; released: boolean };

/** the share object's homes, as apps/cloud/src/share/homes.ts keeps them (one clock, the test's) */
class FakeObject {
  readonly rows = new Map<string, Row>();
  readonly members = new Set([STUDIO, LAPTOP]);
  private revs = 0;
  constructor(readonly clock: { now: number }) {}
  view(token: string): HomeView | null {
    const r = this.rows.get(token);
    return r ? { token, installId: r.installId, released: r.released, homeSeenAt: r.homeSeenAt, sentThrough: r.sentThrough, activeAfter: r.activeAfter, rev: r.rev ?? 0 } : null;
  }
  set(me: string, req: HomesSetBody): ShareResult<HomesSetResponse> {
    const now = this.clock.now;
    const row = this.rows.get(req.token);
    const isHome = !!row && row.installId === me && !row.released;
    const rev = () => ++this.revs;
    let previous: Previous | null = null;
    if (req.op === "confirm" && isHome) Object.assign(row!, { homeSeenAt: now, sentThrough: req.sentThrough, rev: rev() });
    if (req.op === "release" && isHome) Object.assign(row!, { released: true, homeSeenAt: now, rev: rev() });
    if (req.op === "move" && isHome) {
      previous = { installId: me, homeSeenAt: now, sentThrough: row!.sentThrough, released: true };
      Object.assign(row!, { installId: req.to, released: false, homeSeenAt: now, activeAfter: now, rev: rev() });
    }
    if (req.op === "take") {
      if (!row) this.rows.set(req.token, { installId: me, released: false, homeSeenAt: now, sentThrough: null, activeAfter: now, rev: rev() });
      else if (isHome) {
        // a resend whose answer was lost: the home replaced as the first take set it
        Object.assign(row, { homeSeenAt: now, rev: rev() });
        previous = row.previous ?? null;
      } else {
        const takeable = row.released || row.installId === null || !this.members.has(row.installId) || row.homeSeenAt === null ? 0 : row.homeSeenAt + HOME_STALE_MS;
        if (req.replaces !== row.installId || takeable > now) return { ok: false, failure: { kind: "homeActive", until: Math.max(takeable, now) } };
        previous = row.installId === null ? null : { installId: row.installId, homeSeenAt: row.homeSeenAt, sentThrough: row.sentThrough, released: row.released };
        const activeAfter = row.released ? now : Math.max(now, (row.homeSeenAt ?? 0) + HOME_HOLD_MS);
        this.rows.set(req.token, { installId: me, released: false, homeSeenAt: now, sentThrough: null, activeAfter, previous, rev: rev() });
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
  /** the next `homes/set` of this op reaches the object, and its answer is lost on the way back */
  loseAnswer: HomesSetBody["op"] | null = null;
  readonly calls: HomesSetBody[] = [];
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
    this.calls.push(req);
    if (this.unreachable) return { ok: false, failure: { kind: "unreachable" } };
    const res = this.object.set(this.installId, req);
    if (this.loseAnswer === req.op) {
      this.loseAnswer = null;
      return { ok: false, failure: { kind: "unreachable" } };
    }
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
  const engine = new FakeEngine(installId, object);
  /** where this Mac stands with its devices, and whether its syncing is on (the records engine runs only while both) */
  let standing: DevicesStatus = "paired";
  let syncing = true;
  /** a backend on the Mac's database, as the app starts it; the records engine and approvals as plan 321's records leave them */
  const boot = async () => {
    const backend = new Backend({ googleClients: TEST_GOOGLE, dbPath: join(dir, "mail.db"), providers, version: "test", cipher: plaintextCipher, autoSync: false, instantSearch: false, iconTransport: null, now: () => clock.now, log: () => {} });
    await backend.store.ready;
    await backend.ready;
    const [a, b] = createMemoryTransportPair();
    backend.connect(b, { clientId: "renderer", origin: "renderer" });
    const client = new RpcClient(a);
    vi.spyOn(backend.devices, "records").mockImplementation(() => (standing === "paired" && syncing ? (engine as never) : null));
    vi.spyOn(backend.devices, "standing").mockImplementation(() => standing);
    // a lapse's light link: the same object, confirmations only
    vi.spyOn(backend.devices, "homesLink").mockImplementation(async () => ((standing === "paired" || standing === "lapsed") && syncing ? (engine as never) : null));
    // the forward's approvals are plan 321's records' (categories.test.ts): here it's approved for the account everywhere
    vi.spyOn(backend.categorySync, "unapproved").mockResolvedValue([]);
    return { backend, client };
  };
  let { backend, client } = await boot();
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
  const cat = await client.call("categories.create", { name: "Facturas", color: "amber" });
  await client.call("filters.save", { name: "Facturas", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "Factura" }], actions: [{ type: "addCategory", categoryId: cat.id }] } });
  await client.call("categories.setForward", { categoryId: cat.id, forward: { addresses: [ANA], enabled: true } });
  // the rule's forwarding `since` travels with its record: the same on both Macs
  await backend.store.forwards.setSince({ kind: "category", id: cat.id }, NOW - 10 * 24 * H);
  await backend.forwards.rules();
  const accountId = account.id;
  const m = {
    get backend() {
      return backend;
    },
    get client() {
      return client;
    },
    engine,
    accountId,
    cat,
    delivered,
    /** where this Mac stands now (Pro lapsed, sharing gone, syncing off, removed); what depends on it looks again */
    async stand(next: DevicesStatus) {
      standing = next;
      backend.forwardHomes.standingChanged();
      await settle();
    },
    /** "Sync settings, categories and filters" off here, as Devices turns it off (leaving sync releases this Mac's homes) */
    async syncOff() {
      await backend.forwardHomes.leaveSync();
      syncing = false;
      backend.forwardHomes.standingChanged();
      await settle();
    },
    /**
     * The app quits and starts again on the same database (its first look, as Forwarding's start makes it). `late`: the
     * records engine starts after that look, as Devices starts it, and its first pull comes then.
     */
    async restart(o: { late?: boolean } = {}) {
      client.close();
      await backend.stop();
      const was = syncing;
      if (o.late) syncing = false;
      ({ backend, client } = await boot());
      await backend.forwards.start();
      await settle();
      if (!o.late) return;
      syncing = was;
      await m.pull();
    },
    /** a pull: the homes as the object has them now, taken in */
    async pull() {
      backend.forwardHomes.pulled(engine.pull());
      await backend.forwardHomes.refresh();
      await settle();
    },
    /** an invoice arriving live here now, received by its server at `receivedAt` (`bare`: its body still on its way) */
    async arrive(subject: string, receivedAt: number, o: { file?: boolean; bare?: boolean } = {}) {
      const message: IncomingMessage = {
        accountId, providerMsgId: `m-${subject}`, providerThreadId: `t-${subject}`, rfcMessageId: `${subject.replace(/\W/g, "")}@shop.test`, inReplyTo: null, references: [],
        from: { name: "Tienda", email: "facturas@shop.test" }, to: [{ name: "Me", email: ADDRESS }], cc: [], bcc: [],
        subject: o.file === false ? `Pedido ${subject}` : `Factura ${subject}`, date: receivedAt, receivedAt, snippet: "", bodyText: o.bare ? null : "Total: 10", bodyHtml: null, bodyState: o.bare ? "none" : "full", listId: null,
        isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 200,
      };
      const { inserted } = await backend.ingestSliced([message], true, undefined, undefined, undefined, undefined, undefined, true);
      await settle();
      return inserted[0]!;
    },
    /** the 10 s pass and the ops worker: what's due goes */
    async send() {
      clock.now += FORWARD_DELAY_MS;
      backend.forwards.poke();
      await settle();
      await backend.runWorker();
      await settle();
    },
    state: (): Promise<ForwardSyncState> => client.call("forwards.syncState", {}),
    threadOf: async (messageId: number) => (await backend.store.debug.snapshot()).messages.find((x) => x.id === messageId)!.threadId,
  };
  return m;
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

describe("plan 321's code review: a synced forward goes from its home alone, whatever happens to syncing", () => {
  const token = (m: Awaited<ReturnType<typeof mac>>) => m.engine.addressToken(ADDRESS);

  it("A1, G1: through a Pro lapse only the home sends, confirming over its light link; the other Mac stays off, across a restart", async () => {
    const { clock, object, studio, laptop } = await pairOf();
    for (const m of [studio, laptop]) await m.stand("lapsed");
    // two hours on: the home confirms before its mail, as a pass does (no Pro needed), and forwards
    clock.now += 2 * H;
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    expect(object.rows.get(token(studio))!.homeSeenAt).toBe(clock.now);
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 1000);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual(["Factura 1"]);
    expect(laptop.delivered).toEqual([]);
    await laptop.restart();
    await laptop.arrive("2", clock.now - 500);
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
  }, 30_000);

  it("A1: after share_gone only the last home goes on, locally, past its hour; the other Mac sends nothing", async () => {
    const { clock, studio, laptop } = await pairOf();
    for (const m of [studio, laptop]) await m.stand("gone");
    clock.now += 3 * H;
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 1000);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual(["Factura 1"]);
    expect(laptop.delivered).toEqual([]);
  }, 30_000);

  it("A1: syncing off on a Mac that isn't the home keeps it off until the person turns it on here, from then on only", async () => {
    const { clock, studio, laptop } = await pairOf();
    await laptop.syncOff();
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 1000);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual(["Factura 1"]);
    expect(laptop.delivered).toEqual([]);
    // the dialog says so and offers it, with the warning
    expect((await laptop.state()).accounts).toMatchObject([{ accountId: laptop.accountId, notHere: true }]);
    expect(await laptop.client.call("forwards.forwardHere", { accountId: laptop.accountId })).toEqual({ ok: true });
    await laptop.backend.forwards.sweep();
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
    await laptop.arrive("2", clock.now - 500);
    await laptop.send();
    expect(laptop.delivered).toEqual(["Factura 2"]);
    expect((await laptop.state()).accounts).toEqual([]);
  }, 30_000);

  it("A1: syncing off on the home releases it and stops it; the other Mac is offered it at once and sends", async () => {
    const { clock, object, studio, laptop } = await pairOf();
    await studio.syncOff();
    expect(object.rows.get(token(studio))).toMatchObject({ installId: STUDIO, released: true });
    await laptop.pull();
    expect((await laptop.state()).accounts[0]!.away).toMatchObject({ device: "Studio" });
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    clock.now += 60_000;
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 1000);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual([]);
    expect(laptop.delivered).toEqual(["Factura 1"]);
  }, 30_000);

  it("A1: a home removed from the account's devices stops at once and drops what it queued", async () => {
    const { clock, object, studio } = await pairOf();
    const id = await studio.arrive("1", clock.now - 1000);
    expect((await studio.client.call("forwards.list", {})).items[0]).toMatchObject({ messageId: id, status: "waiting" });
    object.members.delete(STUDIO);
    await studio.stand("removed");
    await studio.send();
    expect(studio.delivered).toEqual([]);
    expect((await studio.client.call("forwards.list", {})).items[0]).toMatchObject({ status: "cancelled", reason: "forward.reason.otherDevice" });
  }, 30_000);

  it("G4: a home restarted with no mail confirms twice a day from the server's last confirmation, so no other Mac is offered it", async () => {
    const { clock, object, studio, laptop } = await pairOf();
    clock.now += 16 * 60_000;
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const t0 = clock.now;
    expect(object.rows.get(token(studio))!.homeSeenAt).toBe(t0);
    clock.now = t0 + 11 * H;
    await studio.restart({ late: true });
    expect(studio.backend.forwardHomes.nextAt).toBe(t0 + 12 * H);
    clock.now = t0 + 12 * H;
    await studio.backend.forwardHomes.due();
    expect(object.rows.get(token(studio))!.homeSeenAt).toBe(t0 + 12 * H);
    clock.now = t0 + 24 * H + 60_000;
    await laptop.pull();
    expect((await laptop.state()).accounts[0]!.away).toBeNull();
  }, 30_000);

  it("A14: a home offline makes one request per backoff, never a loop", async () => {
    const { clock, studio } = await pairOf();
    studio.engine.unreachable = true;
    clock.now += 13 * H;
    const before = studio.engine.calls.length;
    await studio.backend.forwardHomes.due();
    expect(studio.engine.calls.length - before).toBe(1);
    expect(studio.backend.forwardHomes.nextAt).toBe(clock.now + HOME_RETRY_MS);
    for (let i = 0; i < 5; i++) await studio.backend.forwardHomes.due();
    expect(studio.engine.calls.length - before).toBe(1);
    clock.now += HOME_RETRY_MS;
    await studio.backend.forwardHomes.due();
    expect(studio.engine.calls.length - before).toBe(2);
    expect(studio.backend.forwardHomes.nextAt).toBe(clock.now + 2 * HOME_RETRY_MS);
  }, 30_000);

  it("A13: a first home whose take couldn't go is taken when it can", async () => {
    const clock = { now: NOW };
    const object = new FakeObject(clock);
    const studio = await mac(STUDIO, object);
    studio.engine.unreachable = true;
    await studio.pull();
    await vi.waitFor(() => expect(studio.engine.calls.some((c) => c.op === "take")).toBe(true));
    expect(object.rows.size).toBe(0);
    studio.engine.unreachable = false;
    clock.now += HOME_RETRY_MS;
    await studio.backend.forwardHomes.due();
    expect(object.rows.get(token(studio))?.installId).toBe(STUDIO);
  }, 30_000);

  it("A5, G2: a take whose answer was lost holds, and its replay (here at the next start) splits the mail as the answer would have", async () => {
    const { clock, object, studio, laptop } = await pairOf();
    const t0 = clock.now;
    for (const m of [studio, laptop]) await m.arrive("1", t0 - 60_000);
    await studio.send();
    // the studio confirms what it sent (its sent-through time), then goes quiet
    clock.now += 16 * 60_000;
    await studio.backend.forwardHomes.passDone(studio.accountId, t0 + 15 * 60_000, false);
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    const contact = clock.now;
    clock.now = contact + HOME_STALE_MS + 60_000;
    // the stretch the take can't be sure of (in the old home's hour), and one after it
    await laptop.arrive("2", contact + 20 * 60_000);
    await laptop.arrive("3", contact + 3 * H);
    await laptop.pull();
    laptop.engine.loseAnswer = "take";
    expect(await laptop.backend.takeover.take(laptop.accountId)).toMatchObject({ ok: false, failure: { kind: "unreachable" } });
    expect(object.rows.get(token(laptop))?.installId).toBe(LAPTOP);
    // a pull says this Mac is the home: nothing goes until the take is heard
    await laptop.pull();
    await laptop.backend.forwards.sweep();
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
    await laptop.restart();
    await laptop.send();
    expect(laptop.delivered).toEqual(["Factura 3"]);
    expect((await laptop.state()).accounts[0]!.unsure).toMatchObject({ device: "Studio", count: 1, from: contact + 20 * 60_000 });
    expect(studio.delivered).toEqual(["Factura 1"]);
  }, 30_000);

  it("A4: a move whose answer was lost holds the old home; its replay learns the home moved and drops its queue", async () => {
    const { clock, studio, laptop } = await pairOf();
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 2000);
    await studio.send();
    studio.engine.loseAnswer = "move";
    expect(await studio.backend.forwardHomes.move(studio.accountId, LAPTOP)).toEqual({ ok: false });
    await laptop.pull();
    for (const m of [studio, laptop]) await m.arrive("2", clock.now - 500);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual(["Factura 1"]);
    expect(laptop.delivered).toEqual(["Factura 2"]);
    clock.now += HOME_RETRY_MS;
    await studio.backend.forwardHomes.due();
    expect(studio.backend.forwardHomes.home(ADDRESS)).toMatchObject({ self: false, installId: LAPTOP });
    await studio.send();
    expect(studio.delivered).toEqual(["Factura 1"]);
  }, 30_000);

  it("A4: mail that comes while a move drains its queue is the new home's (the hand-off boundary), never lost", async () => {
    const { clock, studio, laptop } = await pairOf();
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 2000);
    const moved = studio.client.call("forwards.moveHome", { accountId: studio.accountId, to: LAPTOP });
    await settle();
    for (const m of [studio, laptop]) await m.arrive("2", clock.now - 500);
    await studio.send();
    expect(await moved).toEqual({ ok: true });
    await laptop.pull();
    await laptop.backend.forwards.sweep();
    await laptop.send();
    await studio.send();
    expect(studio.delivered).toEqual(["Factura 1"]);
    expect(laptop.delivered).toEqual(["Factura 2"]);
  }, 30_000);

  it("G3: a home held past its hour reports no sent-through time past what it didn't plan, so an outage then a take-over loses nothing", async () => {
    const { clock, object, studio, laptop } = await pairOf();
    const contact = clock.now;
    // two hours on, Terno out of reach: the home holds; a pass takes in an invoice received half an hour before it
    clock.now = contact + 2 * H;
    studio.engine.unreachable = true;
    const pass = clock.now;
    for (const m of [studio, laptop]) await m.arrive("1", pass - 30 * 60_000);
    await studio.backend.forwardHomes.passDone(studio.accountId, pass, true);
    // Terno answers one confirmation, and the studio goes dark before it plans what it held
    studio.engine.unreachable = false;
    vi.spyOn(studio.backend.forwards, "sweep").mockResolvedValue();
    await studio.backend.forwardHomes.beforeIngest(studio.accountId);
    studio.engine.unreachable = true;
    expect(object.rows.get(token(studio))!.sentThrough).toBeLessThan(pass - 30 * 60_000);
    // a day on, the laptop takes over: the invoice is put to the person, never lost
    clock.now = pass + HOME_STALE_MS + 60_000;
    await laptop.pull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    expect((await laptop.state()).accounts[0]!.unsure).toMatchObject({ count: 1, from: pass - 30 * 60_000 });
    expect(studio.delivered).toEqual([]);
  }, 30_000);

  it("G12: a Mac that lost the home again neither shows the take-over's question nor forwards on its answer", async () => {
    const { clock, object, studio, laptop } = await pairOf();
    const contact = clock.now;
    clock.now = contact + HOME_STALE_MS + 60_000;
    await laptop.arrive("1", contact + 20 * 60_000);
    await laptop.pull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    expect((await laptop.state()).accounts[0]!.unsure).toMatchObject({ count: 1 });
    // the studio is the home again (it took it back while the laptop was away): the question goes with the home
    object.rows.set(token(studio), { installId: STUDIO, released: false, homeSeenAt: clock.now, sentThrough: null, activeAfter: clock.now, rev: 1_000_000 });
    await laptop.pull();
    expect((await laptop.state()).accounts[0]!.unsure).toBeNull();
    expect(await laptop.client.call("forwards.answerTakeOver", { accountId: laptop.accountId, forward: true })).toEqual({ planned: 0 });
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
  }, 30_000);

  it("A3: after Leave them, filing one of those conversations by hand into another category sends nothing of the forward left", async () => {
    const { clock, laptop } = await pairOf();
    const contact = clock.now;
    clock.now = contact + HOME_STALE_MS + 60_000;
    const id = await laptop.arrive("1", contact + 20 * 60_000);
    await laptop.pull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    expect(await laptop.client.call("forwards.answerTakeOver", { accountId: laptop.accountId, forward: false })).toEqual({ planned: 0 });
    const other = await laptop.client.call("categories.create", { name: "Otros", color: "cyan" });
    await laptop.client.call("categories.addThreads", { categoryId: other.id, threadIds: [await laptop.threadOf(id)], source: "picker" });
    await settle();
    await laptop.send();
    expect(laptop.delivered).toEqual([]);
  }, 30_000);
});

describe("plan 321's final review: a synced forward is sent by its home alone, nothing twice, nothing lost", () => {
  const sends = (...macs: Awaited<ReturnType<typeof mac>>[]) => macs.flatMap((m) => m.delivered).sort();

  it("G1: a pull begun before a move whose answer was lost, arriving after it, never makes the old home send again", async () => {
    const { clock, studio, laptop } = await pairOf();
    // a pull reads the home (the studio's) and its answer is still on the way
    const stale = studio.engine.pull();
    clock.now += 60_000;
    studio.engine.loseAnswer = "move";
    expect(await studio.backend.forwardHomes.move(studio.accountId, LAPTOP)).toEqual({ ok: false });
    await laptop.pull();
    studio.backend.forwardHomes.pulled(stale);
    await settle();
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 500);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual([]);
    expect(laptop.delivered).toEqual(["Factura 1"]);
  }, 30_000);

  it("G1: …nor one begun before a release whose answer was lost", async () => {
    const { clock, studio, laptop } = await pairOf();
    const stale = studio.engine.pull();
    clock.now += 60_000;
    studio.engine.loseAnswer = "release";
    await studio.backend.forwardHomes.release(studio.accountId);
    await laptop.pull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    studio.backend.forwardHomes.pulled(stale);
    await settle();
    // mail after the release: the laptop's
    clock.now += 60_000;
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 500);
    await studio.send();
    await laptop.send();
    expect(studio.delivered).toEqual([]);
    expect(laptop.delivered).toEqual(["Factura 1"]);
  }, 30_000);

  it("A1: after share_gone, of two Macs that each were the home, only the one the server named last goes on", async () => {
    const { clock, studio, laptop } = await pairOf();
    // the studio, the home, goes quiet for good; a day on, the laptop takes it over
    clock.now += HOME_STALE_MS + 60_000;
    await laptop.pull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    // Pro lapses: the laptop confirms over its light link through the 180 days; the studio hears nothing of it
    await laptop.stand("lapsed");
    for (let d = 0; d < 180; d += 10) {
      clock.now += 10 * 24 * H;
      await laptop.backend.forwardHomes.due();
    }
    for (const m of [studio, laptop]) await m.stand("gone");
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 1000);
    await studio.send();
    await laptop.send();
    expect(sends(studio, laptop)).toEqual(["Factura 1"]);
    expect(laptop.delivered).toEqual(["Factura 1"]);
    // the studio offers to forward from here (with its warning), and only from then on
    expect((await studio.state()).accounts).toMatchObject([{ accountId: studio.accountId, notHere: true }]);
  }, 30_000);

  it("A1: after share_gone with neither Mac sure it was the last home, neither sends until the person turns it on on one", async () => {
    const { clock, studio, laptop } = await pairOf();
    clock.now += HOME_STALE_MS + 60_000;
    await laptop.pull();
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    // both quiet through the lapse (each last saw itself the home), then the object goes
    clock.now += 181 * 24 * H;
    for (const m of [studio, laptop]) await m.stand("gone");
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 1000);
    await studio.send();
    await laptop.send();
    expect(sends(studio, laptop)).toEqual([]);
    for (const m of [studio, laptop]) expect((await m.state()).accounts).toMatchObject([{ notHere: true }]);
    expect(await laptop.client.call("forwards.forwardHere", { accountId: laptop.accountId })).toEqual({ ok: true });
    await laptop.send();
    for (const m of [studio, laptop]) await m.arrive("2", clock.now - 500);
    await studio.send();
    await laptop.send();
    expect(sends(studio, laptop)).toEqual(["Factura 2"]);
    expect(laptop.delivered).toEqual(["Factura 2"]);
  }, 30_000);

  it("A2: a move with an older message waiting for its body while a later one went doesn't happen now; nothing goes twice", async () => {
    const { clock, studio, laptop } = await pairOf();
    // a filter that forwards reads bodies: a message whose body hasn't come isn't finished
    for (const m of [studio, laptop]) {
      await m.client.call("filters.save", { name: "Recibos", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "body", op: "contains", value: "Total" }], actions: [{ type: "forward", to: [{ name: "Luis", email: "luis@books.test" }] }] } });
      await m.backend.forwards.rules();
    }
    const t = clock.now;
    for (const m of [studio, laptop]) await m.arrive("1", t - 2000, { bare: true });
    for (const m of [studio, laptop]) await m.arrive("2", t - 1000);
    await studio.send();
    const before = sends(studio);
    expect(before).toContain("Factura 2");
    expect(await studio.client.call("forwards.moveHome", { accountId: studio.accountId, to: LAPTOP })).toEqual({ ok: false, unfinished: true });
    expect(studio.backend.forwardHomes.home(ADDRESS)).toMatchObject({ self: true });
    await laptop.pull();
    await laptop.backend.forwards.sweep();
    await laptop.send();
    await studio.send();
    expect(laptop.delivered).toEqual([]);
    expect(sends(studio)).toEqual(before);
  }, 30_000);

  it("A3: a Mac that isn't the home starting with Pro lapsed on what an older build kept sends nothing", async () => {
    const { clock, studio, laptop } = await pairOf();
    const seen = laptop.backend.forwardHomes.home(ADDRESS)!.homeSeenAt;
    // what a build before `managed` was kept left: the studio's home, nothing else
    const old = { homes: { [ADDRESS]: { self: false, installId: STUDIO, released: false, homeSeenAt: seen, sentThrough: null, activeAfter: 0 } }, through: {}, pending: {}, unswept: [], takes: {}, moves: {} };
    await laptop.stand("lapsed");
    await laptop.backend.store.syncRecords.state.set("~device", [{ k: "forwardHomes", v: JSON.stringify(old) }]);
    await laptop.restart();
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 500);
    await studio.send();
    await laptop.send();
    expect(sends(studio, laptop)).toEqual(["Factura 1"]);
    expect(studio.delivered).toEqual(["Factura 1"]);
  }, 30_000);

  it("A5: mail taken in while a move's hand-over point is being kept on the new home is the old home's, sent once", async () => {
    const { clock, studio, laptop } = await pairOf();
    const t = clock.now;
    await studio.arrive("1", t - 2000);
    await studio.send();
    expect(await studio.client.call("forwards.moveHome", { accountId: studio.accountId, to: LAPTOP })).toEqual({ ok: true });
    // the laptop keeps its floor slowly; invoice 1 reaches it meanwhile
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const became = laptop.backend.takeover.became.bind(laptop.backend.takeover);
    vi.spyOn(laptop.backend.takeover, "became").mockImplementation(async (a, v) => {
      await gate;
      return became(a, v);
    });
    laptop.backend.forwardHomes.pulled(laptop.engine.pull());
    await settle();
    await laptop.arrive("1", t - 2000);
    open();
    await settle();
    await laptop.backend.forwards.sweep();
    await laptop.send();
    expect(sends(studio, laptop)).toEqual(["Factura 1"]);
    expect(laptop.backend.forwardHomes.home(ADDRESS)).toMatchObject({ self: true });
  }, 30_000);

  it("G8: a take answered after the old home let go splits at the release, as the server says, though this Mac hadn't heard of it", async () => {
    const { clock, studio, laptop } = await pairOf();
    clock.now += HOME_STALE_MS + 60_000;
    await laptop.pull();
    expect((await laptop.state()).accounts[0]!.away).toMatchObject({ device: "Studio" });
    // the studio wakes and lets go (syncing off) before the laptop's take, which hasn't pulled since
    await studio.syncOff();
    const released = clock.now;
    clock.now += 10 * 60_000;
    await laptop.arrive("1", released + 5 * 60_000);
    expect(await laptop.client.call("forwards.takeOver", { accountId: laptop.accountId })).toEqual({ ok: true });
    await settle();
    await laptop.send();
    expect(sends(studio, laptop)).toEqual(["Factura 1"]);
    expect((await laptop.state()).accounts[0]!.unsure).toBeNull();
  }, 30_000);

  it("G9: Pro lapsed with syncing off here: this Mac, not the home, is offered Forward from this Mac too", async () => {
    const { clock, studio, laptop } = await pairOf();
    await laptop.syncOff();
    await laptop.stand("lapsed");
    expect((await laptop.state()).accounts).toMatchObject([{ accountId: laptop.accountId, notHere: true }]);
    for (const m of [studio, laptop]) await m.arrive("1", clock.now - 1000);
    await studio.send();
    await laptop.send();
    expect(sends(studio, laptop)).toEqual(["Factura 1"]);
    expect(await laptop.client.call("forwards.forwardHere", { accountId: laptop.accountId })).toEqual({ ok: true });
    // from then on
    clock.now += 60_000;
    await laptop.arrive("2", clock.now - 500);
    await laptop.send();
    expect(laptop.delivered).toEqual(["Factura 2"]);
  }, 30_000);
});
