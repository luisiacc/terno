/**
 * Plan 320 §4.7: the join's state machine on real backends (the app's Devices, Joiner and Responder, each Mac with its
 * own store and secrets) against the real Worker: restarts at each kept state, lost responses, two new devices at once,
 * mixed connections, the added notice, the recovery lock, and a lone device's silence.
 */
import { cleanup, rootName } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { cloudMac, routesLogged, settle, type Mac } from "./share-macs";
import { email, objectSql } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 15_000 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** what a joining Mac is to these tests: a Mac, or the same Mac after a quit (`again()`) */
type Joining = Pick<Mac, "devices" | "last" | "store">;

/** N's kept join (sync_state's `join`), as the Joiner wrote it */
async function kept(n: Joining, accountId: string): Promise<{ phase: string; mode: string; declinedAt?: number } | null> {
  const raw = await n.store.syncRecords.state.get(accountId, "join");
  return raw ? JSON.parse(raw) : null;
}

/** N signs in (another device is) and joins by itself, O knocked as its sign-in mail would */
async function signIn(O: Mac, ...ns: Mac[]): Promise<void> {
  await Promise.all(ns.map((n) => n.devices.signedIn()));
  await joinAll(O, ns);
}

/** loses the first `route` request or response on this Mac's network (each further one goes through) */
function loseOnce(m: Mac, route: string, at: "request" | "response"): void {
  let left = 1;
  m.net.lose = (r, a) => r === route && a === at && left-- > 0;
}

/**
 * Every Mac in `ns` joins: O is knocked (as the sign-in mail would) and each code it shows is typed on the Mac whose join
 * it serves (its join/wait says so); `wake`: each Mac also wakes (its kept join resumes, as on start or the window to
 * the front).
 */
async function joinAll(O: Mac, ns: Joining[], o: { wake?: boolean; members?: Mac[] } = {}): Promise<void> {
  const typed = new Map<Joining, string>();
  const until = Date.now() + 60_000;
  while (ns.some((n) => n.last().status !== "paired")) {
    if (Date.now() > until) throw new Error(`not joined: ${JSON.stringify([ns.map((n) => [n.last().status, n.last().joining]), O.last().pairing])}`);
    // the code shows on whichever member opened it first (§4.7 item 5), one that joined just now included (A5)
    const shown = [O, ...(o.members ?? []), ...ns.filter((n) => n.last().status === "paired")].map((m) => m.last().pairing).find((p) => p?.role === "opener" && p.phase === "showing");
    for (const n of ns) {
      const j = n.last().joining;
      if (n.last().status === "paired" || j?.phase !== "code" || !j.codeShowing) continue;
      if (shown?.role === "opener" && shown.phase === "showing" && shown.code && typed.get(n) !== shown.code) {
        typed.set(n, shown.code);
        await n.devices.enterCode(shown.code).catch(() => {});
      }
    }
    // knocked only while a join waits for an answer (an empty answer has the member ask again in 10 s, A7)
    const [open] = await objectSql(h, O.accountId, "SELECT COUNT(*) AS n FROM joins WHERE json ->> '$.state' = 'open'");
    if (open?.n) O.devices.knock({ wait: false });
    if (o.wake) for (const n of ns) n.devices.wake();
    await sleep(250);
  }
}

// first: the Worker's log is shared by the file, and another test's held waits may still be ending after it
describe("Decision 7: a lone device", () => {
  it("Decision 7: a lone device sends nothing on start, wake, a sync pass with no knock, or Devices opening", async () => {
    const from = h.logs.length;
    const O = await cloudMac(h, { email: email("lone"), name: "Studio", store: "sqlite", first: true });
    O.devices.wake();
    await O.devices.beforeIngest();
    expect((await O.devices.state()).status).toBe("off");
    await sleep(200);
    expect(O.net.sent).toEqual([]);
    expect(routesLogged(h, from)).toEqual([]);
  });
});

describe("plan 320 §4.7 item 3: N's kept states", () => {
  it("N quits after its request is written, after join/ask, and once the answer is opened (staged): each time the same Mac started again resumes and joins", async () => {
    const address = email("restart");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, notes: { theme: "dark" } });

    // 1. the request written, join/ask never sent (the network down): kept `asking`; the restarted Mac asks and joins
    const A = await cloudMac(h, { email: address, name: "Air", store: "sqlite" });
    A.net.lose = (route, at) => route === "join/ask" && at === "request";
    await A.devices.signedIn();
    await settle(() => A.net.sent.includes("join/ask"), () => A.net.sent);
    await vi.waitFor(async () => expect(await kept(A, A.accountId)).toMatchObject({ phase: "asking", mode: "mailbox" }));
    expect(await objectSql(h, O.accountId, "SELECT id FROM joins")).toEqual([]);
    const A2 = A.again();
    A.net.lose = null;
    await A2.devices.start();
    await joinAll(O, [A2]);
    expect(A.net.heard.filter((r) => r.route === "join/ask").map((r) => r.status)).toEqual([200]);

    // 2. after join/ask, waiting: the restarted Mac waits again for the same join, which O answers
    const B = await cloudMac(h, { email: address, name: "Book", store: "idb" });
    // O hears nothing until B has quit (a member's share responses would knock it)
    O.net.lose = (route, at) => route === "join/pending" && at === "request";
    await B.devices.signedIn();
    await vi.waitFor(async () => expect(await kept(B, B.accountId)).toMatchObject({ phase: "waiting", mode: "mailbox" }), SLOW);
    const B2 = B.again();
    await B2.devices.start();
    O.net.lose = null;
    await joinAll(O, [B2]);
    expect(B.net.sent.filter((r) => r === "join/ask")).toHaveLength(1);
    expect(B.net.heard.filter((r) => r.route === "join/done")).toEqual([{ route: "join/done", status: 200 }]);
    expect(await kept(B2, B.accountId)).toBeNull();

    // 3. the answer opened and R kept (`staged`), join/done never sent: the restarted Mac sends only join/done
    const C = await cloudMac(h, { email: address, name: "Mini", store: "sqlite" });
    C.net.lose = (route, at) => route === "join/done" && at === "request";
    await C.devices.signedIn();
    O.devices.knock({ wait: false });
    await vi.waitFor(async () => expect(await kept(C, C.accountId)).toMatchObject({ phase: "staged" }), SLOW);
    expect(await C.store.secrets.names()).toEqual([rootName(C.accountId, 1)]);
    const C2 = C.again();
    C.net.lose = null;
    const before = C.net.sent.length;
    await C2.devices.start();
    await settle(() => C2.last().status === "paired", () => C2.last());
    expect(C.net.sent.slice(before).filter((r) => r.startsWith("join/"))).toEqual(["join/done"]);
    await vi.waitFor(async () => expect((await O.devices.state()).devices.map((d) => d.installId).sort()).toEqual([O.id, A.id, B.id, C.id].sort()), SLOW);
  }, 90_000);
});

describe("plan 320 §4.7 item 9: lost responses", () => {
  it("a lost join/ask, join/answer or join/done response: the repeat is the same success (or nothing more is needed), and N joins", async () => {
    const address = email("lost");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });

    // join/ask: the object took it; N asks again with the same body when it wakes, and is answered
    const A = await cloudMac(h, { email: address, name: "Air", store: "sqlite" });
    loseOnce(A, "join/ask", "response");
    await A.devices.signedIn();
    await joinAll(O, [A], { wake: true });
    expect(A.net.sent.filter((r) => r === "join/ask")).toHaveLength(2);
    expect(A.net.heard.filter((r) => r.route === "join/ask").map((r) => r.status)).toEqual([200]);

    // join/answer: the object took the answer, so the join is no longer the members' to hear; N reads it and joins (A,
    // a member now, hears `joins` in its own responses' meta and may be the one that answers: the code review, A5)
    const B = await cloudMac(h, { email: address, name: "Book", store: "idb" });
    const answersOf = () => [...O.net.sent, ...A.net.sent].filter((r) => r === "join/answer").length;
    const answers = answersOf();
    loseOnce(O, "join/answer", "response");
    loseOnce(A, "join/answer", "response");
    await B.devices.signedIn();
    await joinAll(O, [B]);
    expect(answersOf()).toBe(answers + 1);

    // join/done: N was added; the repeat (on wake, `staged` kept) is the same success
    const C = await cloudMac(h, { email: address, name: "Mini", store: "sqlite" });
    loseOnce(C, "join/done", "response");
    await C.devices.signedIn();
    await joinAll(O, [C], { wake: true });
    expect(C.net.sent.filter((r) => r === "join/done")).toHaveLength(2);
    expect(C.net.heard.filter((r) => r.route === "join/done").map((r) => r.status)).toEqual([200]);
    expect(await objectSql(h, O.accountId, "SELECT id FROM joins")).toEqual([]);
    expect(await objectSql(h, O.accountId, "SELECT COUNT(*) AS n FROM devices")).toEqual([{ n: 4 }]);
  }, 90_000);
});

describe("plan 320 §4.7 items 3 and 5: several at once, mixed connections", () => {
  it("two new devices at once through the mailbox, then two with no mailbox (one code at a time): all four join", async () => {
    const address = email("twice");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const [A, B] = [await cloudMac(h, { email: address, name: "Air", store: "sqlite" }), await cloudMac(h, { email: address, name: "Book", store: "idb" })];
    await Promise.all([A.devices.signedIn(), B.devices.signedIn()]);
    await joinAll(O, [A, B]);
    expect(O.net.heard.filter((r) => r.route === "bootstrap").map((r) => r.status)).toEqual([200]);
    expect(O.net.heard.filter((r) => r.route === "join/answer").map((r) => r.status)).toEqual([200, 200]);

    const [C, D] = [await cloudMac(h, { email: address, name: "Mini", store: "sqlite", mailbox: null }), await cloudMac(h, { email: address, name: "Desk", store: "idb", mailbox: null })];
    await Promise.all([C.devices.signedIn(), D.devices.signedIn()]);
    // A and B, members now, hear the joins in their own responses' meta (A5) and may be the ones showing the code
    await joinAll(O, [C, D], { members: [A, B] });
    // whichever member showed each code committed it (C, once in, may show D's)
    expect([...O.net.heard, ...A.net.heard, ...B.net.heard, ...C.net.heard, ...D.net.heard].filter((r) => r.route === "pair/commit").map((r) => r.status)).toEqual([200, 200]);
    expect(await objectSql(h, O.accountId, "SELECT COUNT(*) AS n FROM devices")).toEqual([{ n: 5 }]);
    // no stray join was left by a joiner hearing its own join end at the commit
    expect(await objectSql(h, O.accountId, "SELECT id FROM joins")).toEqual([]);
  }, 90_000);

  it("G8: a member holding the mailbox another way (Gmail's API here, IMAP there) declines; N moves to a code after the grace, and joins with the code the member shows", async () => {
    const address = email("mixed");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const M = await cloudMac(h, { email: address, name: "Book", store: "idb" });
    await signIn(O, M);
    const N = await cloudMac(h, { email: address, name: "Air", store: "sqlite", mailbox: "imap" });
    await N.devices.signedIn();
    O.devices.knock({ wait: false });
    await vi.waitFor(async () => expect((await kept(N, N.accountId))?.declinedAt).toBeTypeOf("number"), SLOW);
    expect([...O.net.heard, ...M.net.heard].filter((r) => r.route === "join/decline").map((r) => r.status)).toContain(200);
    // its first minute reads as adding (the staging run: the wait line flashed before joins that worked)
    expect(N.last().joining).toMatchObject({ phase: "adding" });
    // the grace (60 s, past the 40 s polls) runs out on N's clock: its mailbox join ends, a code join takes its place
    N.clock.skew = 61_000;
    await vi.waitFor(async () => expect(await kept(N, N.accountId)).toMatchObject({ mode: "code", phase: "waiting" }), SLOW);
    expect(N.net.heard.filter((r) => r.route === "join/cancel")).toEqual([{ route: "join/cancel", status: 200 }]);
    await joinAll(O, [N], { members: [M] });
    expect(N.net.sent).not.toContain("join/done");
  }, 90_000);
});

describe("plan 320 §4.7 items 7 and 8: the added notice, the recovery lock, a lone device", () => {
  it("a member says {device} was added by name until dismissed; one with both switches off learns of the next on wake, with one request", async () => {
    const address = email("added");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb" });
    await signIn(O, N);
    // named once N's own record reaches O
    await vi.waitFor(async () => {
      await O.devices.records()?.pull();
      expect((await O.devices.state()).added).toEqual([{ installId: N.id, name: "Laptop", at: expect.any(Number) }]);
    }, SLOW);
    expect(N.last().added).toEqual([]);
    expect((await O.devices.dismissAdded(N.id)).added).toEqual([]);

    await N.devices.setSwitch("syncSettings", false);
    await N.devices.setSwitch("shareAiWork", false);
    const P = await cloudMac(h, { email: address, name: "Air", store: "sqlite" });
    await signIn(O, P);
    expect(N.last().added).toEqual([]);
    const before = N.net.sent.length;
    N.devices.wake();
    await settle(() => N.last().added.some((a) => a.installId === P.id), () => N.last().added);
    expect(N.net.sent.slice(before)).toEqual(["devices/list"]);
  }, 90_000);

  it("after a lost-or-stolen removal, the removed Mac signing in under a fresh install is held to a code (code_only), while a previous member rejoins through the mailbox by itself (G4)", async () => {
    const address = email("lock");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb" });
    const P = await cloudMac(h, { email: address, name: "Air", store: "sqlite" });
    await signIn(O, N, P);
    await O.stepUp();
    const asked = P.net.heard.length;
    await O.devices.remove(N.id, true);
    expect(await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'epoch'")).toEqual([{ v: "2" }]);

    // the thief: a fresh install of the removed Mac, still reading the mailbox, signs in again
    const X = await cloudMac(h, { email: address, name: "Laptop", store: "idb" });
    await X.devices.signedIn();
    await vi.waitFor(async () => expect(await kept(X, X.accountId)).toMatchObject({ mode: "code" }), SLOW);
    expect(X.net.heard.filter((r) => r.route === "join/ask").map((r) => r.status)).toEqual([403, 200]);
    expect(X.last().joining).toMatchObject({ phase: "code" });
    // a member in front shows the code for it: nothing joins it without the code
    O.devices.knock({ wait: false });
    await settle(() => O.last().pairing?.phase === "showing", () => O.last().pairing);
    expect(await objectSql(h, O.accountId, "SELECT json ->> '$.state' AS state FROM joins WHERE install_id = ?", X.id)).toEqual([{ state: "open" }]);
    O.devices.cancelPairing();

    // P, a previous member that wasn't removed, rejoins epoch 2 through the mailbox by itself once it hears the new
    // epoch (G4): nothing typed, no sign-in by hand
    P.devices.wake();
    await joinAll(O, [P]);
    expect(P.net.heard.slice(asked).filter((r) => r.route.startsWith("join/")).map((r) => [r.route, r.status])).toEqual(expect.arrayContaining([["join/ask", 200], ["join/done", 200]]));
    expect(await P.store.secrets.names()).toEqual([rootName(P.accountId, 2)]);
    expect(X.last().status).not.toBe("paired");
  }, 90_000);
});
