/**
 * Plan 320 §5: the records layer as the object keeps it. One value per record, newest clock wins per id; a pull reads
 * one index range per `holds` cursor (records_holds_seq, never `holds IN (…)`, which sorts in a temporary B-tree).
 */
import { compareHlc, hlcTooFar, liveRecord, isCalendarKind, PULL_PAGE_BYTES, PULL_PAGE_RECORDS, RECORD_MAX_BYTES, SHARE_BOUNDS, type PullCursor, type WireRecord } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { homeViews } from "./homes";
import { pullQuery } from "./queries";
import { b64, blob, ok, requireEpoch, requireMember, type Core, type ShareCall, type ShareReply } from "./core";

interface RecordRow extends Record<string, SqlStorageValue> {
  id: ArrayBuffer;
  kind: string;
  holds: ArrayBuffer;
  hlc: string;
  seq: number;
  expires: number | null;
  thread: number;
  ct: ArrayBuffer;
}


/**
 * A page across the cursors named, at most PULL_PAGE_RECORDS records and PULL_PAGE_BYTES of ciphertext (one record
 * always, so a page moves). A cursor whose records are exhausted moves to the object's `seq`, so another account's
 * newer `seq` doesn't make the device pull again and again.
 */
export function pull(core: Core, call: ShareCall): ShareReply {
  requireMember(core, call.installId);
  const body = call.body as { kinds: string[]; cursors: PullCursor[]; addrs?: string[] };
  const seq = core.meta.num("seq");
  const query = pullQuery(body.kinds.length);
  const records: Omit<WireRecord, never>[] = [];
  const cursors: PullCursor[] = [];
  let left = PULL_PAGE_RECORDS;
  let bytes = PULL_PAGE_BYTES;
  let more = false;
  for (const cursor of body.cursors) {
    if (left === 0 || bytes <= 0) {
      cursors.push(cursor);
      more = true;
      continue;
    }
    let after = cursor.after;
    let exhausted = true;
    let taken = 0;
    for (const r of core.sql.exec<RecordRow>(query, blob(cursor.holds), cursor.after, ...body.kinds, left + 1)) {
      if (taken === left || (r.ct.byteLength > bytes && records.length > 0)) {
        exhausted = false;
        break;
      }
      records.push({
        id: b64(r.id),
        kind: r.kind,
        holds: cursor.holds,
        hlc: r.hlc,
        ct: b64(r.ct),
        ...(r.expires === null ? {} : { expires: r.expires }),
        ...(r.thread ? { thread: r.thread as 1 | 2 } : {}),
      });
      after = r.seq;
      bytes -= r.ct.byteLength;
      taken++;
    }
    left -= taken;
    if (exhausted) after = Math.max(after, seq);
    else more = true;
    cursors.push({ holds: cursor.holds, after });
  }
  const requested = new Set(body.cursors.map((c) => c.holds));
  const listening = new Set<string>();
  const pushEligible = !!call.pro;
  if (!pushEligible) return ok(core, { records, cursors, more, homes: homeViews(core, body.addrs ?? []), pushEligible });
  let renewMail = 0;
  // plan 540 stage 3: the other phones that want alerts, and for which of these mailboxes
  const alerting: { install: string; holds: string[] }[] = [];
  for (const phone of core.sql.exec<{ install: string; mail: string; alerts: string }>("SELECT install,mail,alerts FROM phones WHERE expires>? AND (mail!='[]' OR alerts!='[]')", core.now())) {
    const wants = phone.install === call.installId ? [] : (JSON.parse(phone.alerts) as string[]).filter((h) => requested.has(h));
    if (wants.length) alerting.push({ install: phone.install, holds: wants });
    if (phone.mail === "[]") continue;
    if (phone.install === call.installId) {
      renewMail = core.meta.num("mail_renew");
      continue;
    }
    for (const h of JSON.parse(phone.mail) as string[]) if (requested.has(h)) listening.add(h);
  }
  return ok(core, { records, cursors, more, homes: homeViews(core, body.addrs ?? []), pushEligible, ...(listening.size && { listening: [...listening] }), ...(alerting.length && { alerting }), ...(renewMail && { renewMail }) });
}

/**
 * Signed. Newest clock wins per id; an older or equal one is dropped quietly (it arrives in a pull). A clock past the
 * object's time + CLOCK_SKEW_MAX_MS refuses the whole push (`409 clock` with `time`). With `seedFamily`, the records
 * and the family's mark in one transaction, or nothing (`409 already_seeded`). Past the account's totals, thread
 * records go to make room: machine decisions first, then the person's oldest; a write is never refused for them.
 * Answers with how many records were `written` (each moved `seq` on), so a device knows its push didn't account for
 * every new `seq`: a dropped record's winner is one to pull.
 *
 * Plan 475 stage 5: the Terno calendar's records are counted apart (`cal_records`, `cal_bytes`) and never in the totals
 * above, so they never make room by evicting thread records: past their own bound the whole push is refused (`413
 * calendar_full`), before any eviction, with nothing written.
 */
export function push(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; records: WireRecord[]; seedFamily?: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const now = core.now();
  if (body.records.some((r) => hlcTooFar(r.hlc, now))) throw new Refusal("clock", 409, undefined, now);
  let expiring = false;
  let written = 0;
  let notify = false;
  core.storage.transactionSync(() => {
    if (body.seedFamily !== undefined && core.meta.get(`seeded:${body.seedFamily}`) !== null) throw new Refusal("already_seeded", 409);
    const main = { count: core.meta.num("records"), bytes: core.meta.num("record_bytes") };
    const calWas = { count: core.meta.num("cal_records"), bytes: core.meta.num("cal_bytes") };
    const cal = { ...calWas };
    let seq = core.meta.num("seq");
    for (const r of body.records) {
      const id = blob(r.id);
      const old = core.sql.exec<{ hlc: string; n: number; kind: string }>("SELECT hlc, length(ct) AS n, kind FROM records WHERE id = ?", id).toArray()[0];
      if (old && compareHlc(old.hlc, r.hlc) >= 0) continue;
      const ct = blob(r.ct);
      // the schema bounds the text; this, the bytes exactly
      if (ct.byteLength > RECORD_MAX_BYTES) throw new Refusal("too_large", 413);
      seq++;
      written++;
      if (liveRecord(r.kind)) notify = true;
      const values = [r.kind, blob(r.holds), r.hlc, seq, r.expires ?? null, r.thread ?? 0, ct] as const;
      if (old) {
        core.sql.exec("UPDATE records SET kind = ?, holds = ?, hlc = ?, seq = ?, expires = ?, thread = ?, ct = ? WHERE id = ?", ...values, id);
        const was = isCalendarKind(old.kind) ? cal : main;
        was.count--;
        was.bytes -= old.n;
      } else core.sql.exec("INSERT INTO records (kind, holds, hlc, seq, expires, thread, ct, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", ...values, id);
      const is = isCalendarKind(r.kind) ? cal : main;
      is.count++;
      is.bytes += ct.byteLength;
      if (r.expires !== undefined) expiring = true;
    }
    // the calendar's own bound, before anything is evicted for the totals (a refusal rolls the whole push back)
    if (cal.count > SHARE_BOUNDS.calendarRecords || cal.bytes > SHARE_BOUNDS.calendarBytes) throw new Refusal("calendar_full", 413);
    const [count, bytes] = evictThreads(core, main.count, main.bytes);
    core.meta.set("records", count);
    core.meta.set("record_bytes", bytes);
    // written only when the calendar's records moved (each meta row written is billed)
    if (cal.count !== calWas.count || cal.bytes !== calWas.bytes) {
      core.meta.set("cal_records", cal.count);
      core.meta.set("cal_bytes", cal.bytes);
    }
    core.meta.set("seq", seq);
    if (body.seedFamily !== undefined) core.meta.set(`seeded:${body.seedFamily}`, now);
  });
  if (expiring) core.armAlarm();
  if (notify) core.recordsChanged(call.installId, core.meta.num("seq"));
  return ok(core, { written });
}

const over = (count: number, bytes: number) => count > SHARE_BOUNDS.records || bytes > SHARE_BOUNDS.recordBytes;

/** §3.2's order by records_thread_seq: machine decisions (1), then the person's thread records (2), oldest first */
function evictThreads(core: Core, count: number, bytes: number): [number, number] {
  for (const thread of [1, 2]) {
    while (over(count, bytes)) {
      const oldest = core.sql.exec<{ rowid: number; n: number }>("SELECT rowid, length(ct) AS n FROM records WHERE thread > 0 AND thread = ? ORDER BY seq LIMIT 256", thread).toArray();
      if (oldest.length === 0) break;
      for (const r of oldest) {
        core.sql.exec("DELETE FROM records WHERE rowid = ?", r.rowid);
        count--;
        bytes -= r.n;
        if (!over(count, bytes)) break;
      }
    }
  }
  // only lasting account-wide values left over the totals: the app's own per-kind limits keep this from happening
  if (over(count, bytes)) throw new Refusal("too_large", 413);
  return [count, bytes];
}
