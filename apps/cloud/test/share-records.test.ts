/** Plan 320 §5: records in the account's share object (Miniflare): push, pull, the clock, seeding, bounds, expiry. */
import { CLOCK_SKEW_MAX_MS, fromBase64Url, PULL_PAGE_RECORDS, SHARE_BOUNDS, toBase64Url } from "@terno/cloud-protocol";
import { signRequest } from "@terno/sync";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorker, type Harness } from "./harness";
import { advance, alarmOf, DAY, objectSql, rand, record, shared } from "./share-kit";
import { pullQuery } from "../src/share/queries";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterAll(() => h.dispose());

const pullAll = { kinds: ["setting", "thread"], cursors: [{ holds: "", after: 0 }] };

describe("plan 320: records", () => {
  it("newest clock wins per id; an older one is dropped quietly; every response carries the seq", async () => {
    const { O, N, keys } = await shared(h, "newest");
    const base = (await O.share("records/pull", pullAll)).body.seq;
    const id = rand();
    const now = Date.now();
    const first = record({ id, wall: now, ct: rand(40) });
    expect((await O.share("records/push", { epoch: 1, records: [first] }, { keys })).body).toMatchObject({ seq: base + 1, written: 1 });
    // `written` says the older one moved no seq on (the review's G8): its winner is one to pull
    const older = record({ id, wall: now - 1000, ct: rand(40) });
    expect((await N.share("records/push", { epoch: 1, records: [older] }, { keys, installId: N.id })).body).toMatchObject({ seq: base + 1, written: 0 });
    const newer = record({ id, wall: now + 1000, ct: rand(40) });
    const another = record({ wall: now, ct: rand(40) });
    expect((await N.share("records/push", { epoch: 1, records: [older, newer, another] }, { keys })).body).toMatchObject({ seq: base + 3, written: 2 });
    const page = await O.share("records/pull", pullAll);
    expect(page.body.records).toEqual([{ id, kind: "setting", holds: "", hlc: newer.hlc, ct: newer.ct }, { id: another.id, kind: "setting", holds: "", hlc: another.hlc, ct: another.ct }]);
    expect(page.body.cursors).toEqual([{ holds: "", after: page.body.seq }]);
    expect(page.body.more).toBe(false);
  });

  it("a clock past the object's time + 5 minutes refuses the push with its time; restamped at it, it's accepted", async () => {
    const { O, keys } = await shared(h, "clock");
    const far = record({ wall: Date.now() + CLOCK_SKEW_MAX_MS + 60_000 });
    const refused = await O.share("records/push", { epoch: 1, records: [record(), far] }, { keys });
    expect(refused).toMatchObject({ status: 409, body: { error: "clock" } });
    expect(refused.body.time).toBeTypeOf("number");
    expect((await O.share("records/pull", pullAll)).body.records).toEqual([]);
    const restamped = { ...far, hlc: record({ wall: refused.body.time as number }).hlc };
    expect((await O.share("records/push", { epoch: 1, records: [restamped] }, { keys })).status).toBe(200);
  });

  it("unsigned or wrongly signed pushes are refused (either half of the hybrid signature); so is a non-member's", async () => {
    const { O, N, keys, email } = await shared(h, "pushsig");
    const body = { epoch: 1, records: [record()] };
    expect(await O.share("records/push", body)).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect(await O.share("records/push", body, { keys, sigRoute: "calls/put" })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect(await O.share("records/push", body, { keys, installId: N.id })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    // post-quantum (2026-12-08): the hybrid signature's Ed25519 half or ML-DSA-65 half wrong is refused, either alone too
    const sig = fromBase64Url(await signRequest(keys.signingKey, "records/push", 1, O.id, new TextEncoder().encode(JSON.stringify(body))))!;
    for (const at of [5, 64 + 2_000]) {
      const flipped = sig.slice();
      flipped[at]! ^= 1;
      expect(await O.share("records/push", body, { sig: toBase64Url(flipped) }), `byte ${at}`).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    }
    expect(await O.share("records/push", body, { sig: toBase64Url(sig.subarray(0, 64)) })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect(await O.share("records/push", body, { sig: toBase64Url(sig.subarray(64)) })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect((await O.share("records/push", body, { sig: toBase64Url(sig) })).status).toBe(200);
    const { another } = await import("./share-kit");
    const stranger = await another(h, O, email);
    expect(await stranger.share("records/push", body, { keys })).toMatchObject({ status: 403, body: { error: "not_member" } });
    expect(await stranger.share("records/pull", pullAll)).toMatchObject({ status: 403, body: { error: "not_member" } });
    expect(await stranger.share("calls/lookup", { key: rand() })).toMatchObject({ status: 403, body: { error: "not_member" } });
  });

  it("seedFamily: one atomic push; a second for a seeded family is refused with nothing written", async () => {
    const { O, N, keys } = await shared(h, "seed");
    const base = (await O.share("records/pull", pullAll)).body.seq;
    const seeded = await O.share("records/push", { epoch: 1, seedFamily: "settings", records: [record(), record()] }, { keys });
    expect(seeded).toMatchObject({ status: 200, body: { seq: base + 2 } });
    const again = await N.share("records/push", { epoch: 1, seedFamily: "settings", records: [record(), record(), record()] }, { keys });
    expect(again).toMatchObject({ status: 409, body: { error: "already_seeded" } });
    expect((await O.share("records/pull", pullAll)).body.records).toHaveLength(2);
    expect((await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'seq'"))[0]!.v).toBe(String(base + 2));
    // another family is its own
    expect((await N.share("records/push", { epoch: 1, seedFamily: "categories", records: [record({ kind: "cat" })] }, { keys })).status).toBe(200);
    // an ordinary push stays at 500 records; a seed may carry more
    const many = Array.from({ length: 501 }, () => record());
    expect((await O.share("records/push", { epoch: 1, records: many }, { keys })).status).toBe(400);
    expect((await O.share("records/push", { epoch: 1, seedFamily: "filters", records: many }, { keys })).status).toBe(200);
  });

  it("a pull: a cursor per holds, the kinds named, exhausted cursors moved to the object's seq, pages of 1,000", async () => {
    const { O, N, keys } = await shared(h, "pull");
    const a = rand();
    const b = rand();
    await O.share("records/push", { epoch: 1, records: [record({ holds: a, kind: "thread" }), record({ holds: b, kind: "thread" }), record({ kind: "future" })] }, { keys });
    // N holds only a: it gets a's records, and its cursor moves past b's and the unknown kind's
    const page = await N.share("records/pull", { kinds: ["setting", "thread"], cursors: [{ holds: a, after: 0 }, { holds: "", after: 0 }] });
    expect(page.body.records.map((r: { holds: string }) => r.holds)).toEqual([a]);
    expect(page.body.cursors).toEqual([
      { holds: a, after: page.body.seq },
      { holds: "", after: page.body.seq },
    ]);
    // teaching a kind is a pull naming only it, from 0
    expect((await N.share("records/pull", { kinds: ["future"], cursors: [{ holds: "", after: 0 }] })).body.records).toHaveLength(1);
    // a device adding b later pulls b from its own cursor
    expect((await N.share("records/pull", { kinds: ["thread"], cursors: [{ holds: b, after: 0 }] })).body.records).toHaveLength(1);
    // paging: 1,200 records on one holds
    for (let i = 0; i < 3; i++) await O.share("records/push", { epoch: 1, records: Array.from({ length: 400 }, () => record({ holds: a, kind: "thread", ct: rand(8) })) }, { keys });
    const first = await N.share("records/pull", { kinds: ["thread"], cursors: [{ holds: a, after: page.body.seq }, { holds: b, after: page.body.seq }] });
    expect(first.body.records).toHaveLength(PULL_PAGE_RECORDS);
    expect(first.body.more).toBe(true);
    const next = await N.share("records/pull", { kinds: ["thread"], cursors: first.body.cursors });
    expect(next.body.records).toHaveLength(200);
    expect(next.body.more).toBe(false);
    expect(next.body.cursors.every((c: { after: number }) => c.after === next.body.seq)).toBe(true);
  });

  it("the pull's query is one index range on records_holds_seq, with no temporary B-tree", async () => {
    const { O, keys } = await shared(h, "plan");
    await O.share("records/push", { epoch: 1, records: [record({ holds: rand(), kind: "thread" }), record()] }, { keys });
    const plan = await objectSql(h, O.accountId, `EXPLAIN QUERY PLAN ${pullQuery(2)}`, new Uint8Array(32).buffer, 0, "setting", "thread", 100);
    const detail = plan.map((r) => r.detail as string).join("\n");
    expect(detail).toMatch(/SEARCH records USING INDEX records_holds_seq \(holds=\? AND seq>\?\)/);
    expect(detail).not.toMatch(/TEMP B-TREE/);
  });

  it("past the account's totals, machine decisions go first, then the person's oldest thread records; a write is never refused for them", async () => {
    const { O, keys } = await shared(h, "bounds");
    const machine = [record({ kind: "thread", thread: 1 }), record({ kind: "thread", thread: 1 })];
    const person = [record({ kind: "thread", thread: 2 }), record({ kind: "thread", thread: 2 })];
    const lasting = record();
    await O.share("records/push", { epoch: 1, records: [...machine, ...person, lasting] }, { keys });
    // as if the account were at its record cap
    await objectSql(h, O.accountId, "UPDATE meta SET v = ? WHERE k = 'records'", String(SHARE_BOUNDS.records));
    expect((await O.share("records/push", { epoch: 1, records: [record(), record(), record()] }, { keys })).status).toBe(200);
    const ids = (await O.share("records/pull", pullAll)).body.records.map((r: { id: string }) => r.id);
    expect(ids).not.toContain(machine[0]!.id);
    expect(ids).not.toContain(machine[1]!.id);
    expect(ids).not.toContain(person[0]!.id);
    expect(ids).toContain(person[1]!.id);
    expect(ids).toContain(lasting.id);
    expect((await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'records'"))[0]!.v).toBe(String(SHARE_BOUNDS.records));
    // a sealed record past 128 KB is refused, and nothing of its push written
    const seq = (await O.share("records/pull", pullAll)).body.seq;
    expect((await O.share("records/push", { epoch: 1, records: [record(), record({ ct: rand(128 * 1024 + 1) })] }, { keys })).status).toBe(413);
    expect((await O.share("records/push", { epoch: 1, records: [record({ ct: rand(128 * 1024 + 3) })] }, { keys })).status).toBe(400);
    expect((await O.share("records/pull", pullAll)).body.seq).toBe(seq);
  });

  it("plan 475 stage 5: the calendar's records have their own bound, refused before any thread record is evicted, and counted apart", async () => {
    const { O, N, keys } = await shared(h, "calbound");
    const meta = async (k: string) => (await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = ?", k))[0]?.v;
    const machine = record({ kind: "thread", thread: 1 });
    const event = record({ kind: "calEvent", ct: rand(100) });
    await O.share("records/push", { epoch: 1, records: [machine, record(), event, record({ kind: "calAck", ct: rand(40) })] }, { keys });
    // the calendar's own count and bytes; the totals hold the others alone
    expect([await meta("records"), await meta("cal_records")]).toEqual(["2", "2"]);
    const calBytes = Number(await meta("cal_bytes"));
    expect(calBytes).toBeGreaterThan(0);
    // a revision replaced by a smaller one (a compaction's tombstone) moves the calendar's bytes, never the totals
    const totals = await meta("record_bytes");
    await O.share("records/push", { epoch: 1, records: [record({ id: event.id, kind: "calEvent", wall: Date.now() + 1000, ct: rand(20) })] }, { keys });
    expect([await meta("record_bytes"), await meta("cal_records")]).toEqual([totals, "2"]);
    expect(Number(await meta("cal_bytes"))).toBeLessThan(calBytes);
    // the totals full as well: a calendar push past the calendar's bound is refused whole, and nothing is evicted for it
    await objectSql(h, O.accountId, "UPDATE meta SET v = ? WHERE k = 'records'", String(SHARE_BOUNDS.records));
    await objectSql(h, O.accountId, "UPDATE meta SET v = ? WHERE k = 'cal_records'", String(SHARE_BOUNDS.calendarRecords));
    const seq = (await O.share("records/pull", pullAll)).body.seq;
    const refused = await N.share("records/push", { epoch: 1, records: [record(), record({ kind: "calEvent" })] }, { keys, installId: N.id });
    expect(refused).toMatchObject({ status: 413, body: { error: "calendar_full" } });
    const kinds = { kinds: ["thread", "setting", "calEvent"], cursors: [{ holds: "", after: 0 }] };
    const page = await O.share("records/pull", kinds);
    expect(page.body.seq).toBe(seq);
    expect(page.body.records.map((r: { id: string }) => r.id)).toContain(machine.id);
    // a push of mail's records alone still makes its room by evicting thread records, as before
    expect((await O.share("records/push", { epoch: 1, records: [record()] }, { keys })).status).toBe(200);
    expect((await O.share("records/pull", kinds)).body.records.map((r: { id: string }) => r.id)).not.toContain(machine.id);
    expect(await meta("cal_records")).toBe(String(SHARE_BOUNDS.calendarRecords));
    // by bytes too
    await objectSql(h, O.accountId, "UPDATE meta SET v = ? WHERE k = 'cal_records'", "2");
    await objectSql(h, O.accountId, "UPDATE meta SET v = ? WHERE k = 'cal_bytes'", String(SHARE_BOUNDS.calendarBytes - 10));
    expect(await O.share("records/push", { epoch: 1, records: [record({ kind: "cal", ct: rand(64) })] }, { keys })).toMatchObject({ status: 413, body: { error: "calendar_full" } });
  });

  it("plan 475 stage 5: an expiring calendar record swept leaves the calendar's count, not the totals", async () => {
    const { O, keys } = await shared(h, "calsweep");
    const meta = async (k: string) => (await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = ?", k))[0]?.v;
    const now = (await O.share("records/pull", pullAll)).body.time as number;
    await O.share("records/push", { epoch: 1, records: [record(), record({ kind: "calEvent", expires: now + DAY, wall: now }), record({ kind: "calEvent" })] }, { keys });
    expect([await meta("records"), await meta("cal_records")]).toEqual(["1", "2"]);
    await advance(h, O.accountId, 2 * DAY);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
    expect([await meta("records"), await meta("cal_records")]).toEqual(["1", "1"]);
  });

  it("the one alarm: none for lasting records, armed by an expiring one, which it sweeps, then disarmed", async () => {
    const { O, keys } = await shared(h, "alarm");
    // the bootstrap's pairing armed it; once that's swept, nothing can expire
    await advance(h, O.accountId, 10 * 60_000);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
    expect((await alarmOf(h, O.accountId)).alarmAt).toBeNull();
    await O.share("records/push", { epoch: 1, records: [record(), record()] }, { keys });
    expect((await alarmOf(h, O.accountId)).alarmAt).toBeNull();
    const now = (await O.share("records/pull", pullAll)).body.time as number;
    const done = record({ kind: "done", expires: now + 35 * DAY, wall: now });
    await O.share("records/push", { epoch: 1, records: [done] }, { keys });
    expect((await alarmOf(h, O.accountId)).alarmAt).not.toBeNull();
    await advance(h, O.accountId, 36 * DAY);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
    expect((await O.share("records/pull", { kinds: ["done"], cursors: [{ holds: "", after: 0 }] })).body.records).toEqual([]);
    expect((await alarmOf(h, O.accountId)).alarmAt).toBeNull();
    expect((await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'records'"))[0]!.v).toBe("2");
  });

  it("a device is marked seen at most hourly", async () => {
    const { O, N } = await shared(h, "seen");
    await N.share("records/pull", pullAll);
    const seen = async () => (await objectSql(h, O.accountId, "SELECT seen_at FROM devices WHERE install_id = ?", N.id))[0]!.seen_at as number;
    const first = await seen();
    expect(first).toBeTypeOf("number");
    await advance(h, O.accountId, 30 * 60_000);
    await N.share("records/pull", pullAll);
    expect(await seen()).toBe(first);
    await advance(h, O.accountId, 31 * 60_000);
    await N.share("records/pull", pullAll);
    expect(await seen()).toBeGreaterThan(first);
  });
});
