/**
 * Plan 320 §4.7, the code review (Codex Astra and Gemini 4 Neon): what the first tests masked, on real backends against
 * the real Worker. A first device signed in hours before; N's sign-in too old to join, then a code; a quit between a
 * hidden message's write and its hiding, on either side; a device that takes the root and never says it's done; a
 * sign-out mid-join; a mixed connection on an account not set up yet.
 */
import { cleanup, rootName } from "@terno/backend/sync-testing";
import { readJoinMessage } from "@terno/core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { cloudMac, joinBoxes, settle, type Mac } from "./share-macs";
import { email, objectSql } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 20_000 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** a session signed in long enough ago that it isn't fresh, and no code verified for it (§4.7 item 2) */
const aged = (installId: string, accountId: string) => h.db.prepare("UPDATE sessions SET step_up_at = NULL, created_at = created_at - 3 * 60 * 60000 WHERE install_id = ? AND account_id = ?").bind(installId, accountId).run();

async function kept(m: Pick<Mac, "store">, accountId: string): Promise<{ phase: string; mode: string; ptr?: unknown } | null> {
  const raw = await m.store.syncRecords.state.get(accountId, "join");
  return raw ? JSON.parse(raw) : null;
}

/** every Mac joins: the members knocked as the sign-in mail would, and a code shown anywhere typed where it's for */
async function joinAll(members: Mac[], ns: Pick<Mac, "devices" | "last">[], o: { wake?: boolean } = {}): Promise<void> {
  const until = Date.now() + 60_000;
  const typed = new Set<string>();
  while (ns.some((n) => n.last().status !== "paired")) {
    if (Date.now() > until) throw new Error(`not joined: ${JSON.stringify([ns.map((n) => [n.last().status, n.last().joining]), members.map((m) => m.last().pairing)])}`);
    const shown = members.map((m) => m.last().pairing).find((p) => p?.role === "opener" && p.phase === "showing");
    for (const n of ns) {
      const j = n.last().joining;
      if (n.last().status !== "paired" && j?.phase === "code" && j.codeShowing && shown?.code && !typed.has(shown.code)) {
        typed.add(shown.code);
        await n.devices.enterCode(shown.code).catch(() => {});
      }
    }
    for (const m of members) m.devices.knock({ wait: false });
    if (o.wake) for (const n of ns) n.devices.wake();
    await sleep(250);
  }
}

/** the hidden messages in the account's mailbox, by kind, and how many aren't hidden */
function mailbox(address: string): { request: number; answer: number; shown: number } {
  const out = { request: 0, answer: 0, shown: 0 };
  for (const m of joinBoxes.get(address.toLowerCase())?.values() ?? []) {
    const j = readJoinMessage(m.raw, address);
    if (j) out[j.kind]++;
    if (!m.hidden) out.shown++;
  }
  return out;
}

describe("plan 320 §4.7, the code review: step-up", () => {
  it("G2, A3: a first device signed in hours before (no fresh sign-in, no code) sets the account up for N's join with nothing typed", async () => {
    const address = email("old-first");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, beforeStart: aged });
    const N = await cloudMac(h, { email: address, name: "Air", store: "idb" });
    await N.devices.signedIn();
    await joinAll([O], [N]);
    expect(O.net.heard.filter((r) => r.route === "bootstrap").map((r) => r.status)).toEqual([200]);
    expect(O.net.sent).not.toContain("pair/open");
    expect(N.net.sent).not.toContain("pair/join");
  }, 90_000);

  it("A4, G3: N's sign-in too old to join asks for a code; once it checks out, the same join asks again and N joins", async () => {
    const address = email("old-n");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const M = await cloudMac(h, { email: address, name: "Book", store: "idb" });
    await M.devices.signedIn();
    await joinAll([O], [M]);
    const N = await cloudMac(h, { email: address, name: "Air", store: "sqlite", beforeStart: aged });
    await settle(() => N.last().joining?.phase === "stepUp", () => N.last().joining);
    const join = (await kept(N, N.accountId)) as unknown as { joinId: string };
    expect(mailbox(address)).toMatchObject({ request: 1, shown: 0 });
    await N.stepUp();
    await joinAll([O, M], [N]);
    // the same join, its request written once, asked again after the code
    expect(N.net.heard.filter((r) => r.route === "join/ask").map((r) => r.status)).toEqual([403, 200]);
    expect(N.net.heard.filter((r) => r.route === "join/done").map((r) => r.status)).toEqual([200]);
    expect(await objectSql(h, O.accountId, "SELECT id FROM joins WHERE id = ?", join.joinId)).toEqual([]);
  }, 90_000);
});

describe("plan 320 §4.7, the code review: a quit at each phase", () => {
  it("A10, G6: a quit after a message's pointer is kept and before it's hidden: N hides it when it starts again (no second request); O hides its answer before posting it", async () => {
    const address = email("quit-hide");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const N = await cloudMac(h, { email: address, name: "Air", store: "idb", faults: { quitAfterKept: true } });
    await vi.waitFor(async () => expect(await kept(N, N.accountId)).toMatchObject({ phase: "writing", ptr: expect.anything() }), SLOW);
    expect(mailbox(address)).toEqual({ request: 1, answer: 0, shown: 1 });
    N.faults.quitAfterKept = false;
    const N2 = N.again();
    // O quits the same way on its answer: written, its pointer kept, not hidden
    O.faults.quitAfterKept = true;
    await N2.devices.start();
    O.devices.knock({ wait: false });
    // N's request hidden when it started again, never written twice; O's answer written, not hidden
    await vi.waitFor(() => expect(mailbox(address)).toEqual({ request: 1, answer: 1, shown: 1 }), SLOW);
    await vi.waitFor(async () => expect([...(await O.store.syncRecords.state.all(O.accountId)).keys()].some((k) => k.startsWith("answer:"))).toBe(true), SLOW);
    O.faults.quitAfterKept = false;
    const O2 = O.again();
    await O2.devices.start();
    await joinAll([O2 as unknown as Mac], [N2]);
    // N, a member, removed both (the memory mailbox deletes as Graph and IMAP do); nothing was suspect
    expect(mailbox(address)).toEqual({ request: 0, answer: 0, shown: 0 });
    expect(N.net.sent.filter((r) => r === "join/cancel")).toEqual([]);
  }, 90_000);

  it("A1: a device that takes the root and never says it's done is still announced, by the server's event", async () => {
    const address = email("took-root");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const M = await cloudMac(h, { email: address, name: "Book", store: "idb" });
    await M.devices.signedIn();
    await joinAll([O], [M]);
    await vi.waitFor(async () => expect((await O.devices.state()).added.map((a) => a.installId)).toContain(M.id), SLOW);
    await O.devices.dismissAdded(M.id);
    // a mailbox reader's device opens the answer and stops (join/done never sent)
    const R = await cloudMac(h, { email: address, name: "Reader", store: "sqlite" });
    R.net.lose = (route) => route === "join/done";
    await R.devices.signedIn();
    await settle(() => R.net.sent.includes("join/done"), () => R.net.sent);
    expect(R.last().status).not.toBe("paired");
    await vi.waitFor(async () => {
      O.devices.wake();
      expect((await O.devices.state()).added.map((a) => a.installId)).toEqual([R.id]);
    }, SLOW);
    // a member that was asleep hears of it on wake too
    M.devices.wake();
    await vi.waitFor(() => expect(M.last().added.map((a) => a.installId)).toContain(R.id), SLOW);
  }, 90_000);
});

describe("plan 320 §4.7, the code review: accounts and connections", () => {
  it("A2: N signing out mid-join ends its join while its session still holds; nothing of it is kept, and signing in to another Terno account starts clean", async () => {
    const address = email("leave-a");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const N = await cloudMac(h, { email: address, name: "Air", store: "idb" });
    // O hears nothing: N waits
    O.net.lose = (route, at) => route === "join/pending" && at === "request";
    await N.devices.signedIn();
    await vi.waitFor(async () => expect(await kept(N, N.accountId)).toMatchObject({ phase: "waiting" }), SLOW);
    await N.signOut();
    expect(await objectSql(h, O.accountId, "SELECT id FROM joins")).toEqual([]);
    expect(await kept(N, N.accountId)).toBeNull();
    expect((await N.store.secrets.names()).filter((n) => n.startsWith("share:"))).toEqual([]);
    expect(N.last().joining).toBeNull();
  }, 90_000);

  it("G10: on an account not set up, a first device on another kind of connection declines unsigned; N moves to a code and the first device shows it", async () => {
    const address = email("first-mixed");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, mailbox: "imap" });
    const N = await cloudMac(h, { email: address, name: "Air", store: "idb" });
    await N.devices.signedIn();
    O.devices.knock({ wait: false });
    await vi.waitFor(async () => expect((await kept(N, N.accountId)) as { declinedAt?: number } | null).toMatchObject({ declinedAt: expect.any(Number) }), SLOW);
    expect(O.net.heard.filter((r) => r.route === "join/decline").map((r) => r.status)).toEqual([200]);
    N.clock.skew = 61_000;
    await vi.waitFor(async () => expect(await kept(N, N.accountId)).toMatchObject({ mode: "code" }), SLOW);
    await joinAll([O], [N]);
    expect(O.net.heard.filter((r) => r.route === "pair/commit").map((r) => r.status)).toEqual([200]);
    expect(await N.store.secrets.names()).toEqual([rootName(N.accountId, 1)]);
  }, 90_000);
});
