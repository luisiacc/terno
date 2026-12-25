/**
 * Plan 320 §4.7, the join's two halves on a scripted transport (the code review, Codex Astra and Gemini 4 Neon): what a
 * real Worker can't make happen on cue. A wait's late answer for a join already replaced (A9), a limit or Pro's end
 * never looping (A7), a quit mid-read changing nothing and a missing message never counted (G8), membership kept before
 * the staged join goes (A15), the mailbox's failure kept beside the code (G11), the account changing under a wait (A2),
 * and O's secrets kept out of plaintext state and pruned (G13). The meta a transport hears keeps `devicesRev` and `joins`
 * with the route that answered (A5).
 */
import { joinPendingResponse, toBase64Url, type JoinPointerWire } from "@terno/cloud-protocol";
import { buildJoinMessage } from "@terno/core";
import { createMemoryJoinMailbox } from "@terno/mail";
import { deriveShareKeys, joinData, joinPublicKey, newRoot, requestBind, sealHandover, type ShareKeys } from "@terno/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShareAccess } from "../cloud/pro";
import { Joiner, Responder, type JoinBox, type JoiningHost, type JoinScope, type ResponderHost } from "./joining";
import { ShareTransport, TimeSync, type ShareFailure, type ShareResult } from "./transport";

const ACCT = "acct_12345678";
const EMAIL = "ana@example.com";
const b64 = toBase64Url;
const bytes = (n: number, v = 7) => new Uint8Array(n).fill(v);
const nonce = () => b64(crypto.getRandomValues(new Uint8Array(16)));
const meta = (now: number) => ({ time: now, gen: 0, seq: 0, epoch: 1 });

type Reply = (body: Record<string, unknown>, signal: AbortSignal | undefined) => ShareResult<unknown> | Promise<ShareResult<unknown>>;
const stops: (() => void)[] = [];
afterEach(() => {
  for (const s of stops.splice(0)) s();
});

/** a host over in-memory state, secrets and one memory mailbox, with a scripted transport */
function rig(o: { member?: boolean; box?: "gmail" | null } = {}) {
  const clock = { now: 1_000_000 };
  let scope: JoinScope | null = { accountId: ACCT, email: EMAIL, installId: "inst_nnnnnnnn", session: "s1" };
  const state = new Map<string, string>();
  const secrets = new Map<string, string>();
  const order: string[] = [];
  const calls: { route: string; body: Record<string, unknown> }[] = [];
  const replies: Record<string, Reply> = {};
  const boxes = new Map();
  const box: JoinBox | null = o.box === null ? null : { kind: "gmail", ...createMemoryJoinMailbox(EMAIL, { kind: "gmail", boxes }) };
  let keys: ShareKeys | null = null;
  const root = newRoot();
  const t = {
    call: async (route: string, body: Record<string, unknown>, _schema: unknown, opts: { signal?: AbortSignal } = {}) => {
      calls.push({ route, body });
      const r = replies[route];
      const res = r ? await r(body, opts.signal) : ({ ok: false, failure: { kind: "unreachable" } } as const);
      // the real transport throws once its signal is aborted
      if (opts.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return res;
    },
  } as unknown as ShareTransport;
  const live = (s: JoinScope) => !!scope && scope.accountId === s.accountId && scope.session === s.session;
  const host: ResponderHost = {
    scope: () => scope,
    live,
    transport: async (s) => (live(s) ? t : null),
    state: {
      get: async (s, k) => state.get(`${s.accountId}/${k}`) ?? null,
      set: async (s, k, v) => {
        order.push(`state:${k}:${v === null ? "null" : "set"}`);
        if (v === null) state.delete(`${s.accountId}/${k}`);
        else state.set(`${s.accountId}/${k}`, v);
      },
      keys: async (s, prefix) => [...state.keys()].filter((k) => k.startsWith(`${s.accountId}/${prefix}`)).map((k) => k.slice(s.accountId.length + 1)),
    },
    secret: {
      get: async (n) => secrets.get(n) ?? null,
      put: async (n, v) => void secrets.set(n, v),
      drop: async (n) => void secrets.delete(n),
    },
    mailbox: async () => box,
    keep: async (_s, _epoch, r) => {
      order.push("keep");
      keys = await deriveShareKeys(r);
      return keys;
    },
    keys: async () => keys,
    root: async () => root.slice(),
    admitted: async () => void order.push("admitted"),
    memberEpoch: () => (o.member ? 1 : null),
    localTime: (x) => x,
    sessionEnded: () => void order.push("sessionEnded"),
    changed: () => {},
    now: () => clock.now,
    log: () => {},
    codeJoin: () => {},
    bootstrap: async () => true,
    suspected: () => void order.push("suspected"),
  };
  const ok = (extra: object = {}): ShareResult<unknown> => ({ ok: true, value: { ...meta(clock.now), ...extra } });
  const no = (failure: ShareFailure): ShareResult<unknown> => ({ ok: false, failure });
  return {
    host: host as JoiningHost,
    responderHost: host,
    clock,
    state,
    secrets,
    order,
    calls,
    replies,
    box,
    root,
    ok,
    no,
    setKeys: (k: ShareKeys) => void (keys = k),
    switchTo: (s: JoinScope | null) => void (scope = s),
    kept: () => JSON.parse(state.get(`${ACCT}/join`) ?? "null") as { joinId: string; mode: string; phase: string; retryAt?: number; failures: number } | null,
    seed: (k: object) => state.set(`${ACCT}/join`, JSON.stringify({ joinId: nonce(), nN: nonce(), until: clock.now + 86_400_000, failures: 0, startedAt: clock.now, ...k })),
  };
}

const joinerOf = (r: ReturnType<typeof rig>) => {
  const j = new Joiner(r.host);
  stops.push(() => j.stop());
  return j;
};
const routes = (r: ReturnType<typeof rig>, route: string) => r.calls.filter((c) => c.route === route);
const PTR: JoinPointerWire = { kind: "gmail", id: "join-x" };

describe("plan 320 §4.7, the code review: N's state machine", () => {
  it("A15, G13: join/done's success keeps this Mac's membership before the staged join goes (a quit between them finishes it again)", async () => {
    const r = rig();
    r.setKeys(await deriveShareKeys(r.root));
    r.seed({ mode: "mailbox", phase: "staged", staged: { epoch: 1, answerPtr: PTR } });
    r.replies["join/done"] = () => r.ok();
    await joinerOf(r).wake();
    await vi.waitFor(() => expect(r.kept()).toBeNull());
    expect(r.order.indexOf("admitted")).toBeGreaterThanOrEqual(0);
    expect(r.order.indexOf("admitted")).toBeLessThan(r.order.indexOf("state:join:null"));
  });

  it("A9: a wait for the mailbox join that ends after Use a code instead replaced it is nothing to the code join", async () => {
    const r = rig();
    r.seed({ mode: "mailbox", phase: "waiting", ptr: PTR });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    r.replies["join/wait"] = async (body, signal) => {
      if (r.calls.filter((c) => c.route === "join/wait").length === 1) await held;
      // held, as the object holds a wait (never a spin)
      else await new Promise<void>((resolve) => (signal?.aborted ? resolve() : (setTimeout(resolve, 200), signal?.addEventListener("abort", () => resolve()))));
      return r.ok({ state: body.joinId === r.kept()?.joinId ? "waiting" : "ended", until: r.clock.now + 60_000 });
    };
    r.replies["join/cancel"] = () => r.ok();
    r.replies["join/ask"] = () => r.ok({ until: r.clock.now + 86_400_000 });
    const j = joinerOf(r);
    await j.wake();
    await vi.waitFor(() => expect(routes(r, "join/wait")).toHaveLength(1));
    const use = j.useCode();
    release();
    await use;
    await vi.waitFor(() => expect(routes(r, "join/ask").length).toBeGreaterThanOrEqual(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    j.stop();
    // one cancel (the mailbox join's), one code join: the late "ended" never ended the code join
    expect(routes(r, "join/cancel")).toHaveLength(1);
    expect(new Set(routes(r, "join/ask").map((c) => c.body.joinId)).size).toBe(1);
    expect(r.kept()).toMatchObject({ mode: "code", joinId: routes(r, "join/ask")[0]!.body.joinId });
  });

  it("A7: share_busy keeps the same join until its time (no new join at once); Pro ended stops the join, nothing new", async () => {
    const r = rig({ box: null });
    r.seed({ mode: "code", phase: "asking" });
    const first = r.kept()!.joinId;
    r.replies["join/ask"] = () => r.no({ kind: "busy", until: r.clock.now + 3 * 60 * 60_000 });
    const j = joinerOf(r);
    await j.wake();
    await vi.waitFor(() => expect(r.kept()?.retryAt).toBe(r.clock.now + 3 * 60 * 60_000));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(routes(r, "join/ask")).toHaveLength(1);
    expect(r.kept()?.joinId).toBe(first);

    const p = rig({ box: null });
    p.seed({ mode: "code", phase: "asking" });
    p.replies["join/ask"] = () => p.no({ kind: "notPro" });
    p.replies["join/cancel"] = () => p.ok();
    const k = joinerOf(p);
    await k.wake();
    await vi.waitFor(() => expect(p.kept()).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(routes(p, "join/ask")).toHaveLength(1);
    expect(k.standing()).toBeNull();
  });

  it("A7: a code join ended by the other side is started again a bounded number of times, then said", async () => {
    const r = rig({ box: null });
    r.seed({ mode: "code", phase: "asking" });
    r.replies["join/ask"] = () => r.ok({ until: r.clock.now + 86_400_000 });
    r.replies["join/wait"] = () => r.ok({ state: "ended", until: r.clock.now });
    r.replies["join/cancel"] = () => r.ok();
    const j = joinerOf(r);
    await j.wake();
    await vi.waitFor(() => expect(j.standing()).toMatchObject({ phase: "failed", failure: "ended" }));
    expect(routes(r, "join/ask")).toHaveLength(3);
  });

  it("the staging run: a join a member refused (That's not me) starts no other by itself, so the members aren't prompted again", async () => {
    const r = rig({ box: null });
    r.seed({ mode: "code", phase: "asking" });
    r.replies["join/ask"] = () => r.ok({ until: r.clock.now + 86_400_000 });
    r.replies["join/wait"] = () => r.ok({ state: "ended", refused: true, until: r.clock.now });
    const j = joinerOf(r);
    await j.wake();
    await vi.waitFor(() => expect(j.standing()).toMatchObject({ phase: "failed", failure: "ended" }));
    expect(routes(r, "join/ask")).toHaveLength(1);
    expect(r.kept()).toBeNull();
    // the Codex review: the same Mac started again (or its window to the front) under the same session starts none
    const again = joinerOf(r);
    await again.wake({ fresh: true });
    expect(routes(r, "join/ask")).toHaveLength(1);
    expect(again.standing()).toMatchObject({ phase: "failed", failure: "ended" });
    // the person's Try again does; so would a new sign-in (another session)
    r.replies["join/wait"] = () => r.ok({ state: "waiting", until: r.clock.now + 86_400_000 });
    await again.again();
    await vi.waitFor(() => expect(routes(r, "join/ask")).toHaveLength(2));
    again.stop();
  });

  it("the real-mailbox run: two wakes at once (a start and the window to the front) begin one join, which writes its request and asks", async () => {
    const r = rig();
    r.replies["join/ask"] = () => r.ok({ until: r.clock.now + 86_400_000 });
    r.replies["join/wait"] = (_b, signal) => new Promise((resolve) => signal?.addEventListener("abort", () => resolve(r.ok({ state: "waiting", until: r.clock.now }))));
    const j = joinerOf(r);
    await Promise.all([j.wake({ fresh: true }), j.wake({ fresh: true })]);
    await vi.waitFor(() => expect(routes(r, "join/ask")).toHaveLength(1));
    expect(r.kept()).toMatchObject({ phase: "waiting", mode: "mailbox" });
    j.stop();
  });

  it("the staging run: a new mailbox join reads as adding for its first minute, then as waiting for the other devices, said once by itself", async () => {
    const r = rig();
    r.seed({ mode: "mailbox", phase: "waiting", ptr: PTR });
    // the burst's waits held: nothing answers
    r.replies["join/wait"] = (_b, signal) => new Promise((resolve) => signal?.addEventListener("abort", () => resolve(r.ok({ state: "waiting", until: r.clock.now }))));
    let changed = 0;
    r.host.changed = () => void changed++;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const j = joinerOf(r);
      await j.wake();
      expect(j.standing()).toMatchObject({ phase: "adding" });
      r.clock.now += 59_000;
      expect(j.standing()).toMatchObject({ phase: "adding" });
      r.clock.now += 1_000;
      const before = changed;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(changed).toBeGreaterThan(before);
      expect(j.standing()).toMatchObject({ phase: "waiting" });
      j.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("G8: a quit while the answer is read again changes nothing; one that never shows ends the join plainly (never suspect), once more by itself", async () => {
    const r = rig();
    r.seed({ mode: "mailbox", phase: "waiting", ptr: PTR });
    r.secrets.set(`share:join:${ACCT}:${r.kept()!.joinId}`, JSON.stringify({ seed: b64(bytes(32)), cN: b64(bytes(32, 3)) }));
    r.replies["join/wait"] = () => r.ok({ state: "answered", until: r.clock.now + 60_000, answer: { installO: "inst_oooooooo", nO: nonce(), ct: b64(bytes(1120)), ptr: { kind: "gmail", id: "nothing" }, sealed: b64(bytes(80)), epoch: 1, verifyKey: b64(bytes(1984)) } });
    r.replies["join/cancel"] = () => r.ok();
    const j = joinerOf(r);
    const before = r.kept();
    await j.wake();
    await new Promise((resolve) => setTimeout(resolve, 50));
    j.stop();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(r.kept()).toEqual(before);
    expect(routes(r, "join/cancel")).toEqual([]);

    // never shows: 2 minutes of reads (the clock moves with each), then a plain end and one new mailbox join
    const box = r.box!;
    const read = box.read.bind(box);
    box.read = async (p, s) => {
      r.clock.now += 61_000;
      return read(p, s);
    };
    await j.wake();
    await vi.waitFor(() => expect(r.kept()).toMatchObject({ mode: "mailbox", failures: 1 }), { timeout: 15_000 });
    expect(routes(r, "join/cancel").every((c) => c.body.suspect !== true)).toBe(true);
    expect(j.standing()?.failure ?? null).toBeNull();
  }, 20_000);

  it("G11: an answer that doesn't open moves to a code with the mailbox's failure still said beside the code field", async () => {
    const r = rig();
    r.seed({ mode: "mailbox", phase: "waiting", ptr: PTR });
    const joinId = r.kept()!.joinId;
    r.secrets.set(`share:join:${ACCT}:${joinId}`, JSON.stringify({ seed: b64(bytes(32)), cN: b64(bytes(32, 3)) }));
    // a well-formed answer in the hidden place whose binding doesn't hold
    const id = Uint8Array.from(atob(joinId.replace(/-/g, "+").replace(/_/g, "/") + "=="), (c) => c.charCodeAt(0));
    const ptr = await r.box!.write(buildJoinMessage({ address: EMAIL, kind: "answer", joinId: id, data: joinData("answer", id, bytes(32, 1), bytes(32, 2), r.clock.now + 86_400_000), subject: "s", body: "b", date: r.clock.now }), async () => {}, new AbortController().signal);
    r.replies["join/wait"] = async (body, signal) => {
      if (body.joinId === joinId) return r.ok({ state: "answered", until: r.clock.now + 60_000, answer: { installO: "inst_oooooooo", nO: nonce(), ct: b64(bytes(1120)), ptr: ptr!, sealed: b64(bytes(80)), epoch: 1, verifyKey: b64(bytes(1984)) } });
      await new Promise<void>((resolve) => (setTimeout(resolve, 200), signal?.addEventListener("abort", () => resolve())));
      return r.ok({ state: "waiting", until: r.clock.now + 60_000 });
    };
    r.replies["join/cancel"] = () => r.ok();
    r.replies["join/ask"] = () => r.ok({ until: r.clock.now + 86_400_000 });
    const j = joinerOf(r);
    await j.wake();
    await vi.waitFor(() => expect(j.standing()).toMatchObject({ phase: "code", failure: "mailbox" }));
    expect(routes(r, "join/cancel")[0]!.body).toMatchObject({ joinId, suspect: true });
  });

  it("A2: the account changes while a wait is out: its answer is applied to nothing, and nothing is kept for either account", async () => {
    const r = rig();
    r.seed({ mode: "mailbox", phase: "waiting", ptr: PTR });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    r.replies["join/wait"] = async () => {
      await held;
      return r.ok({ state: "ended", until: r.clock.now });
    };
    const j = joinerOf(r);
    await j.wake();
    await vi.waitFor(() => expect(routes(r, "join/wait")).toHaveLength(1));
    const writes = r.order.length;
    r.switchTo({ accountId: "acct_otherone", email: "bo@example.com", installId: "inst_nnnnnnnn", session: "s2" });
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(r.order.slice(writes)).toEqual([]);
    expect([...r.state.keys()].filter((k) => k.startsWith("acct_otherone"))).toEqual([]);
  });
});

describe("plan 320 §4.7, the code review: O's answer", () => {
  it("G13: O's mailbox secret and N's proof stay out of plaintext state, and go once answered; rows past their join's day are pruned", async () => {
    const r = rig({ member: true });
    r.setKeys(await deriveShareKeys(r.root));
    // N's request in the hidden place, as N writes it
    const seed = bytes(32, 9);
    const ek = joinPublicKey(seed);
    const id = crypto.getRandomValues(new Uint8Array(16));
    const nN = crypto.getRandomValues(new Uint8Array(16));
    const until = r.clock.now + 86_400_000;
    const bindN = requestBind(ACCT, "inst_nnnnnnnn", id, nN, ek);
    const ptr = await r.box!.write(buildJoinMessage({ address: EMAIL, kind: "request", joinId: id, data: joinData("request", id, bytes(32, 4), bindN, until), subject: "s", body: "b", date: r.clock.now }), async () => {}, new AbortController().signal);
    const view = { joinId: b64(id), installN: "inst_nnnnnnnn", mode: "mailbox" as const, nN: b64(nN), ek: b64(ek), ptr: ptr!, until };
    // a row from a join long over, kept from before
    r.state.set(`${ACCT}/answer:old`, JSON.stringify({ answerId: "x", until: r.clock.now - 3 * 86_400_000, over: true }));
    r.secrets.set(`share:answer:${ACCT}:old`, "{}");
    let seen: string | null = null;
    r.replies["join/pending"] = () => r.ok(joinPendingResponse.parse({ ...meta(r.clock.now), pending: [view] }));
    r.replies["join/answer"] = (body) => {
      seen = r.state.get(`${ACCT}/answer:${view.joinId}`) ?? null;
      expect(body.proof).toBeTypeOf("string");
      return r.ok({ won: true });
    };
    const o = new Responder(r.responderHost);
    stops.push(() => o.stop());
    await o.check();
    expect(seen).not.toBeNull();
    const before = JSON.parse(seen!) as Record<string, unknown>;
    expect(before.proof).toBeUndefined();
    expect(before.m).toBeUndefined();
    expect(JSON.parse(r.state.get(`${ACCT}/answer:${view.joinId}`)!)).toMatchObject({ over: true, until });
    expect([...r.secrets.keys()].filter((k) => k.startsWith("share:answer:"))).toEqual([]);
    expect(r.state.has(`${ACCT}/answer:old`)).toBe(false);
  });

  it("G8, A8: a request that isn't at its pointer ends the join plainly (signed, never suspect); a binding that fails is reported", async () => {
    const r = rig({ member: true });
    r.setKeys(await deriveShareKeys(r.root));
    const view = { joinId: nonce(), installN: "inst_nnnnnnnn", mode: "mailbox" as const, nN: nonce(), ek: b64(joinPublicKey(bytes(32))), ptr: { kind: "gmail" as const, id: "gone" }, until: r.clock.now + 86_400_000 };
    r.replies["join/pending"] = () => r.ok({ pending: [view] });
    r.replies["join/cancel"] = () => r.ok();
    const box = r.box!;
    const read = box.read.bind(box);
    box.read = async (p, s) => {
      r.clock.now += 61_000;
      return read(p, s);
    };
    const o = new Responder(r.responderHost);
    stops.push(() => o.stop());
    await o.check();
    expect(routes(r, "join/cancel").map((c) => c.body.suspect ?? false)).toEqual([false]);
    expect(r.order).not.toContain("suspected");
  }, 20_000);
});

describe("plan 320 §4.7, the code review: what a transport hears", () => {
  it("A5: devicesRev and joins reach the listener, with the route that answered", async () => {
    const heard: unknown[] = [];
    const client = { postText: async () => ({ time: 5, gen: 0, seq: 1, epoch: 1, devicesRev: 3, joins: 2, pending: [] }) };
    const access = { client, accountId: ACCT, email: EMAIL, installId: "inst_nnnnnnnn", session: "s1", pro: true } as unknown as ShareAccess;
    const t = new ShareTransport(access, new TimeSync(), (m, route) => heard.push([m, route]));
    await t.call("join/pending", {}, joinPendingResponse);
    expect(heard).toEqual([[{ time: 5, gen: 0, seq: 1, epoch: 1, devicesRev: 3, joins: 2 }, "join/pending"]]);
  });

  it("plan 551: staged mailbox join interrupted during apply() does not drop its join secret after stop", async () => {
    const r = rig();
    const joinIdBytes = crypto.getRandomValues(new Uint8Array(16));
    const joinId = b64(joinIdBytes);
    const nNBytes = crypto.getRandomValues(new Uint8Array(16));
    const nOBytes = crypto.getRandomValues(new Uint8Array(16));
    const seed = bytes(32, 9);
    const cN = bytes(32, 8);
    const m = bytes(32, 6);
    const ek = joinPublicKey(seed);
    const bindN = requestBind(ACCT, "inst_nnnnnnnn", joinIdBytes, nNBytes, ek);
    const sealed = await sealHandover(
      { accountId: ACCT, installO: "inst_oooooooo", installN: "inst_nnnnnnnn", joinId: joinIdBytes, epoch: 1, nN: nNBytes, nO: nOBytes, ek },
      { cN, bindN, m, root: r.root },
    );
    const keys = await deriveShareKeys(r.root);
    const answerData = joinData("answer", joinIdBytes, m, sealed.bindO, r.clock.now + 86_400_000);
    const answerRaw = buildJoinMessage({ address: EMAIL, kind: "answer", joinId: joinIdBytes, data: answerData, subject: "Terno", body: "Join", date: r.clock.now });
    const answerPtr = await r.box!.write(answerRaw, async () => {}, new AbortController().signal);
    expect(answerPtr).not.toBeNull();

    const secretKey = `share:join:${ACCT}:${joinId}`;
    r.secrets.set(secretKey, JSON.stringify({ seed: b64(seed), cN: b64(cN) }));
    r.seed({ joinId, nN: b64(nNBytes), mode: "mailbox", phase: "waiting", ptr: PTR });
    r.replies["join/wait"] = () =>
      r.ok({
        state: "answered",
        answer: {
          installO: "inst_oooooooo",
          epoch: 1,
          nO: b64(nOBytes),
          ct: b64(sealed.ct),
          sealed: b64(sealed.sealed),
          verifyKey: b64(keys.verifyKey),
          ptr: answerPtr,
        },
      });

    const j = joinerOf(r);
    const origSet = r.host.state.set;
    let stagedHit!: () => void;
    const stagedSeen = new Promise<void>((res) => (stagedHit = res));
    r.host.state.set = async (s, k, v) => {
      await origSet(s, k, v);
      if (k === "join" && v && JSON.parse(v).phase === "staged") {
        // Simulate shutdown arriving while apply() was awaiting state.set()
        j.stop();
        r.switchTo(null);
        stagedHit();
      }
    };
    const dropSpy = vi.spyOn(r.host.secret, "drop");

    await j.wake();
    await stagedSeen;
    await new Promise<void>((res) => setImmediate(res));

    expect(dropSpy).not.toHaveBeenCalled();
    expect(r.secrets.has(secretKey)).toBe(true);
  });

  it("plan 551: resumed done() drops a lingering staged join secret before clearing state, and keeps state intact if interrupted again", async () => {
    const r = rig();
    const keys = await deriveShareKeys(r.root);
    r.setKeys(keys);
    const joinId = nonce();
    const secretKey = `share:join:${ACCT}:${joinId}`;
    r.secrets.set(secretKey, JSON.stringify({ seed: b64(bytes(32, 9)), cN: b64(bytes(32, 8)) }));
    r.seed({ joinId, mode: "mailbox", phase: "staged", ptr: PTR, staged: { epoch: 1, answerPtr: PTR } });
    r.replies["join/done"] = () => r.ok();

    // First resume: shutdown interrupts during admitted() before secret.drop() — neither secret nor join marker may be lost
    const j1 = joinerOf(r);
    const origAdmitted = r.host.admitted;
    let admittedHit!: () => void;
    const admittedSeen = new Promise<void>((res) => (admittedHit = res));
    r.host.admitted = async (s, epoch, k) => {
      await origAdmitted(s, epoch, k);
      j1.stop();
      r.switchTo(null);
      admittedHit();
    };
    const dropSpy = vi.spyOn(r.host.secret, "drop");

    await j1.wake();
    await admittedSeen;
    await new Promise<void>((res) => setImmediate(res));

    expect(dropSpy).not.toHaveBeenCalled();
    expect(r.secrets.has(secretKey)).toBe(true);
    expect(r.kept()?.phase).toBe("staged");

    // Second resume: completes cleanly, dropping the lingering secret and clearing the join state
    r.host.admitted = origAdmitted;
    r.switchTo({ accountId: ACCT, email: EMAIL, installId: "inst_nnnnnnnn", session: "s1" });
    const j2 = joinerOf(r);
    await j2.wake();
    await vi.waitFor(() => expect(r.kept()).toBeNull());
    expect(r.secrets.has(secretKey)).toBe(false);
  });

  it("plan 551: Responder.prune() drops the answer secret before clearing the cleanup marker so shutdown never orphans the secret", async () => {
    const r = rig({ member: true });
    r.setKeys(await deriveShareKeys(r.root));
    const markerKey = `${ACCT}/answer:old`;
    const secretKey = `share:answer:${ACCT}:old`;
    r.state.set(markerKey, JSON.stringify({ answerId: "x", until: r.clock.now - 3 * 86_400_000, over: true }));
    r.secrets.set(secretKey, JSON.stringify({ m: "secret", proof: "proof" }));
    r.replies["join/pending"] = () => r.ok(joinPendingResponse.parse({ ...meta(r.clock.now), pending: [] }));

    // Interrupt prune() right after whichever deletion runs first (marker removal or secret drop):
    // if marker removal runs before secret drop, shutdown orphans the secret forever;
    // if secret drop runs first, shutdown preserves the marker and the next startup finishes cleanup cleanly.
    const o1 = new Responder(r.responderHost);
    stops.push(() => o1.stop());
    const origSet = r.responderHost.state.set;
    const origDrop = r.responderHost.secret.drop;
    let interrupted = false;
    r.responderHost.state.set = async (s, k, v) => {
      await origSet(s, k, v);
      if (!interrupted && k === "answer:old" && v === null) {
        interrupted = true;
        o1.stop();
        r.switchTo(null);
      }
    };
    r.responderHost.secret.drop = async (name) => {
      if (!interrupted && name === secretKey) {
        // Simulate shutdown interrupting prune() right before secret deletion completes
        interrupted = true;
        o1.stop();
        r.switchTo(null);
        return;
      }
      await origDrop(name);
    };

    await o1.check();

    // After interruption before secret deletion, the marker MUST still exist so the next startup retries prune()
    expect(r.secrets.has(secretKey)).toBe(true);
    expect(r.state.has(markerKey)).toBe(true);

    // Next startup restores live scope and completes cleanup
    r.responderHost.state.set = origSet;
    r.responderHost.secret.drop = origDrop;
    r.switchTo({ accountId: ACCT, email: EMAIL, installId: "inst_nnnnnnnn", session: "s1" });
    const o2 = new Responder(r.responderHost);
    stops.push(() => o2.stop());
    await o2.check();

    expect(r.secrets.has(secretKey)).toBe(false);
    expect(r.state.has(markerKey)).toBe(false);
  });
});
