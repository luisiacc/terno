// node scripts/share-sim/config.ts [--seeds N]
// Plan 321 (categories and filters on every device): synced filters and category forwards run on every device, but
// their effects outside the app must happen once per account. Compares three rule sets:
//   today    synced filters, each device acting on its own
//   draft7   plan 320 draft 7: forwards claimed once (rule-scoped), the home device sends after 15 min unreachable
//            (checking a global Sent, as draft 7's simulator did), live mailbox actions everywhere, catch-up checked,
//            an outbox for done-records
//   plan321  one forward identity per (message, address) across rules; a forward record held → sending(op) → done |
//            cancelled | unknown, never taken over once sending; no automatic send while Terno is unreachable (the
//            home device offers Send now after 15 min, which this world presses after an hour); a done-record check
//            before every mailbox action, deferred (not skipped) while Terno is unreachable
//   draft9   the second-opinion round (Fable, Gemini): a forward is sent only by its home device, with plan 116's local
//            once-rule (one per message and address), its notice and Cancel there; no once-records, no Send now. Mailbox
//            actions run at ingest against the done-records this device has already pulled (a catch-up pulls first; a
//            sync pass pulls when the last pull is over 5 minutes old) and write their own done-record (outbox when
//            unreachable); unreachable, they run anyway
//   draft11  Fable's third pass: the home sends only while it's syncing and has confirmed with Terno within the last
//            hour that it's still the home (its pull before new mail does that; it renews twice a day while running, so
//            the server knows it's there); take-over after 24 hours of the server not hearing from it, or at once after
//            the home releases it by leaving sync. The new home forwards on its own only mail that arrived after the old
//            home must have stopped (its last contact plus the hour); mail between the old home's watermark and then is
//            put to the person ("may not have been forwarded"), never sent automatically. A device learns it isn't the
//            home only by reaching Terno (draft 10's simulation let it know instantly)
//   draft15  Gemini's final pass: a new home made by removing the old one (not by the old home's own release) holds
//            its sends until the old home's hour has run out (its last confirmation plus an hour)
//   draft14  Fable's final pass: on a syncing device, a filter's mailbox actions run only on live mail, never on a first
//            sync's or a backfill's old mail (which still files into categories locally)
//   draft13  Fable's fifth pass: the take-over splits on the mail server's receive time (shared), not a device's
//            ingest time (draft12, simulated honestly here: each device's own ingest time); the home keeps a "sent
//            through" receive time (everything up to it sent or cancelled) with each send, and the stretch put to the
//            person runs from that to its last contact plus the hour
//   draft12  draft11 without fwd.done (Fable's fourth pass): take-over splits at the old home's last contact; mail
//            from before it (less 10 minutes) was the home's, the next hour and 10 minutes is put to the person
//   draft10  draft9, and a home that's been away a day is reported on the other devices; the person takes over there
//            (within 8 hours here), and the new home forwards what arrived after the old one's watermark (the arrival
//            time of the last mail it forwarded, pushed with each send). Mail older than plan 116's 3 days is never sent.
// Worlds have reachability per device (a laptop on a captive network reaches the mail server but not Terno), restores
// from 30 s after arrival, a device whose mail lands minutes late, crashes after the provider accepted a send but
// before Sent shows it, people pressing Cancel, and a category and a filter forwarding the same mail to one address.
import { DAY, HOUR, MIN, Rng, SEC, Sim, type Window, within } from "./core.ts";

type Strategy = "today" | "draft7" | "plan321" | "draft9" | "draft10" | "draft11" | "draft12" | "draft13" | "draft14" | "draft15";
interface Dev {
  name: string;
  sleeps: Window[];
  crashes: number[];
  home: boolean;
  /** this device can't reach Terno (the mail server still works) */
  cut: Window[];
  /** another device removes this one at this time; it keeps running, refused by Terno from then on */
  removedAt?: number;
  /** this device joins (pairs and first-syncs its window) at this time */
  joinsAt?: number;
  /** this device leaves sync (switch off, signed out) at this time and keeps running */
  leavesSyncAt?: number;
  /** its mail lands this much later */
  lagMs: number;
}
interface World {
  name: string;
  about: string;
  devices: Dev[];
  /** Terno unreachable for everyone */
  outages: Window[];
  days: number;
  perDay: number;
  matchRate: number;
  restoreRate: number;
  /** restores can come this early after arrival */
  restoreFromMs: number;
  /** share of forwards the person cancels in the 10 s */
  cancelRate: number;
  /** a category trigger and a filter both forward matching mail to the same address */
  twoTriggers: boolean;
  /** the filter was made on this day: mail before it was never filtered on the devices that had it */
  filterFrom?: number;
  /** a crash after the provider accepted a send, before Sent shows it (per send) */
  crashAfterAccept: number;
}

const LEASE = 10 * MIN;
/** plan321: a held forward lapses after an hour, so a holder that lost Terno in its 10 s can send its Cancel first */
const HELD_LEASE = HOUR;
const NOTICE = 10 * SEC;
const UNREACHABLE_WAIT = 15 * MIN;
const CATCH_UP = 10 * MIN;
const SENT_LAG = 2 * MIN; // a sent copy shows in Sent this long after the provider accepts it

function run(w: World, strategy: Strategy, seed: number) {
  const sim = new Sim(seed);
  const rng = new Rng(seed * 13 + 5);
  const up = (d: Dev) => !within(d.sleeps, sim.now) && !d.crashes.some((c) => sim.now >= c && sim.now < c + MIN);
  /** draft12 is draft11 without the per-message fwd.done records (Fable's fourth pass) */
  const d11 = strategy === "draft11" || strategy === "draft12" || strategy === "draft13" || strategy === "draft14" || strategy === "draft15";
  const syncing = (d: Dev) => d.leavesSyncAt === undefined || sim.now < d.leavesSyncAt;
  const reach = (d: Dev) => up(d) && syncing(d) && !(d.removedAt !== undefined && sim.now >= d.removedAt) && !within(w.outages, sim.now) && !within(d.cut, sim.now);
  /** draft15: a new home made by a removal holds until the old home's hour has run out */
  let activeAfter = 0;
  type Rec = { state: "held" | "sending" | "done" | "cancelled" | "unknown"; holder: string; until: number; at?: number };
  const once = new Map<string, Rec>();
  const accepted = new Map<string, number[]>(); // msg|trigger → times the provider accepted a send
  const sentVisible = (key: string) => (accepted.get(key) ?? []).some((t) => sim.now - t >= SENT_LAG);
  const restoredAt = new Map<string, number>();
  const archivedAfterRestore = new Set<string>();
  let reArchived = 0;
  /** old mail a joining device's first sync acted on (mail no filter ever ran on, from before the filter existed) */
  let replayed = 0;
  let skippedOnly = 0; // a mailbox action that never ran on any device
  let lateArchives = 0; // first run more than 30 min after the mail arrived (held back, or every device asleep)
  const archivedEver = new Set<string>();
  const cancelled = new Set<string>();
  const eligible: { id: string; at: number }[] = [];
  const eligibleAt = new Map<string, number>();
  const ingested = new Map<string, Set<string>>();
  const outbox = new Map<string, string[]>();
  const delays: number[] = [];
  /** draft11: mail the take-over put to the person rather than send ("may not have been forwarded") */
  const asked = new Set<string>();
  /** each device's own ingest time for each message (what draft 12's eligibility marks carried) */
  const ingestAt = new Map<string, Map<string, number>>();
  /** draft13: the home's "sent through" receive time, as the server last heard it */
  let sentThrough = -Infinity;
  const updateSentThrough = (d: Dev) => {
    if (!(strategy === "draft13" || strategy === "draft14" || strategy === "draft15") || !reach(d)) return;
    let pendingMin = Infinity;
    for (const [id, t] of ingestAt.get(d.name) ?? []) {
      void t;
      const st = homeQueue.get(`${d.name}|${id}|*`);
      const e = eligibleAt.get(id);
      if (e === undefined || sim.now - e > 3 * DAY) continue;
      if (st !== "sent" && st !== "cancelled") pendingMin = Math.min(pendingMin, e);
    }
    sentThrough = Math.max(sentThrough, pendingMin === Infinity ? sim.now : pendingMin - 1);
  };
  /** draft11 (Gemini's third pass): a `fwd.done` record per forwarded or cancelled message, pushed when it can be */
  const serverDone = new Set<string>();
  const pendingDone = new Map<string, string[]>();
  const markDone = (d: Dev, msg: string) => {
    if (strategy !== "draft11") return;
    if (reach(d)) serverDone.add(msg);
    else (pendingDone.get(d.name) ?? pendingDone.set(d.name, []).get(d.name)!).push(msg);
  };
  const flushDone = (d: Dev) => {
    if (!reach(d)) return;
    for (const m of pendingDone.get(d.name) ?? []) serverDone.add(m);
    pendingDone.delete(d.name);
  };
  /** draft11: forwards a home held because it couldn't confirm it's still the home */
  const held = new Map<string, number>();
  const resume = (d: Dev) => {
    if (!d11 || !reach(d)) return;
    refresh(d);
    for (const [k, at] of [...held]) {
      if (!k.startsWith(`${d.name}|`)) continue;
      held.delete(k);
      if (isHome(d)) void forward(d, k.slice(d.name.length + 1), at, "category");
    }
  };

  const acceptSend = (key: string) => {
    const xs = accepted.get(key) ?? [];
    xs.push(sim.now);
    accepted.set(key, xs);
  };
  const archive = (msg: string, arrivedAt?: number) => {
    if (!archivedEver.has(msg) && arrivedAt !== undefined && sim.now - arrivedAt > 30 * MIN) lateArchives++;
    archivedEver.add(msg);
    const r = restoredAt.get(msg);
    if (r !== undefined && sim.now > r && !archivedAfterRestore.has(msg)) {
      archivedAfterRestore.add(msg);
      reArchived++;
    }
  };
  const lastPull = new Map<string, number>();
  const pull = (d: Dev) => reach(d) && lastPull.set(d.name, sim.now);
  /** draft9: a done-record this device has pulled */
  const known = (d: Dev, key: string) => {
    const r = once.get(key);
    return !!r && (r.holder === d.name || (r.at ?? 0) <= (lastPull.get(d.name) ?? -1));
  };
  const homeQueue = new Map<string, "waiting" | "sent" | "cancelled">();
  /** draft10: the arrival time of the last mail the home forwarded, as the server has it */
  let watermark = -Infinity;
  const pendingMark = new Map<string, number>();
  let homeOf: string | null = w.devices.find((x) => x.home)!.name;
  /** what each device last learned from Terno: whether it's the home, and when it confirmed it */
  const believes = new Map(w.devices.map((x) => [x.name, x.home]));
  const confirmedAt = new Map(w.devices.map((x) => [x.name, 0]));
  /** the server's last contact from the home */
  let homeSeen = 0;
  const refresh = (d: Dev) => {
    if (!reach(d)) return;
    believes.set(d.name, homeOf === d.name);
    if (homeOf === d.name) {
      confirmedAt.set(d.name, sim.now);
      homeSeen = sim.now;
    }
  };
  const isHome = (d: Dev) => {
    if (strategy === "draft10") return !!believes.get(d.name);
    if (d11) return !!believes.get(d.name) && syncing(d) && sim.now - confirmedAt.get(d.name)! <= HOUR && (strategy !== "draft15" || sim.now >= activeAfter);
    return d.home;
  };
  const record = (d: Dev, key: string, state: Rec["state"]) => {
    if (reach(d)) once.set(key, { state, holder: d.name, until: Infinity, at: sim.now });
    else (outbox.get(d.name) ?? outbox.set(d.name, []).get(d.name)!).push(`${key}|${state}`);
  };
  const flush = (d: Dev) => {
    if (!reach(d)) return;
    for (const e of outbox.get(d.name) ?? []) {
      const i = e.lastIndexOf("|");
      const key = e.slice(0, i);
      const cur = once.get(key);
      if (!cur || cur.state === "held") once.set(key, { state: e.slice(i + 1) as Rec["state"], holder: d.name, until: Infinity, at: sim.now });
    }
    outbox.set(d.name, []);
  };

  // ---------------------------------------------------------------- mailbox action (archive)
  const mailboxAction = async (d: Dev, msg: string, arrivedAt: number): Promise<void> => {
    const key = `arch:${msg}`;
    if (strategy === "today") return archive(msg, arrivedAt);
    if (strategy === "draft9" || strategy === "draft10" || d11) {
      // mail from before the filter existed: no device ran it live; a joining device's first sync is the only way it's reached
      if (w.filterFrom !== undefined && arrivedAt < w.filterFrom) {
        const firstSync = d.joinsAt !== undefined && Math.abs(sim.now - d.joinsAt) < MIN;
        if (!firstSync || strategy === "draft14" || strategy === "draft15") return; // draft 14: never on a first sync's old mail
        replayed++;
        return archive(msg, arrivedAt);
      }
      if (known(d, key)) return;
      archive(msg, arrivedAt);
      return record(d, key, "done");
    }
    if (strategy === "draft7") {
      const catchUp = sim.now - arrivedAt > CATCH_UP;
      if (!catchUp) {
        archive(msg, arrivedAt);
        record(d, key, "done");
      } else if (reach(d) && !once.has(key)) {
        archive(msg, arrivedAt);
        record(d, key, "done");
      }
      return;
    }
    // plan321: reachable, check first (catches a restore made seconds ago on another device); unreachable, live mail
    // runs now with its record in the outbox, and catch-up mail waits for Terno
    for (;;) {
      if (!up(d)) return void pendingAct(d, msg, arrivedAt);
      if (reach(d)) {
        if (once.has(key)) return;
        once.set(key, { state: "done", holder: d.name, until: Infinity });
        archive(msg, arrivedAt);
        return;
      }
      if (sim.now - arrivedAt <= CATCH_UP) {
        archive(msg, arrivedAt);
        return record(d, key, "done");
      }
      await sim.sleep(MIN);
    }
  };

  // ---------------------------------------------------------------- forward
  const trigKey = (msg: string, trigger: string) => (strategy === "plan321" ? `fwd:${msg}` : `fwd:${msg}:${trigger}`);
  const forward = async (d: Dev, msg: string, arrivedAt: number, trigger: string): Promise<void> => {
    const key = trigKey(msg, trigger);
    const sendKey = `${msg}|${strategy === "plan321" ? "*" : trigger}`;
    if (strategy === "draft9" || strategy === "draft10" || d11) {
      if (strategy !== "draft9") refresh(d); // the pull before ingest (1 s budget: it may fail)
      if (!isHome(d)) {
        // draft11: a home that can't confirm holds the forward in its queue until it reaches Terno again
        if (d11 && believes.get(d.name) && syncing(d)) held.set(`${d.name}|${msg}`, arrivedAt);
        return;
      }
      if (sim.now - arrivedAt > 3 * DAY) return; // plan 116: never mail older than 3 days
      const k = `${msg}|*`;
      const q = `${d.name}|${k}`; // each device's own durable queue
      if (homeQueue.get(q) && homeQueue.get(q) !== "waiting") return; // plan 116: one per message and address
      homeQueue.set(q, "waiting");
      await sim.sleep(NOTICE);
      if (!up(d)) return; // crashed or slept in the 10 s: the durable queue resumes it on wake
      if (homeQueue.get(q) !== "waiting") return;
      if (strategy !== "draft9" && !isHome(d)) {
        if (d11 && believes.get(d.name) && syncing(d)) {
          homeQueue.delete(q);
          held.set(`${d.name}|${msg}`, arrivedAt);
        }
        return; // it learned it isn't the home any more, or can't confirm it is
      }
      if (rng.chance(w.cancelRate)) {
        homeQueue.set(q, "cancelled");
        markDone(d, msg);
        updateSentThrough(d);
        return void cancelled.add(k);
      }
      homeQueue.set(q, "sent");
      markDone(d, msg);
      updateSentThrough(d);
      acceptSend(k); // a crash after the provider took it: the op is durable and never resent (plan 116)
      delays.push(sim.now - arrivedAt);
      if (strategy === "draft10" || d11) {
        if (reach(d)) watermark = Math.max(watermark, arrivedAt);
        else pendingMark.set(d.name, Math.max(pendingMark.get(d.name) ?? -Infinity, arrivedAt));
      }
      return;
    }
    if (strategy === "today") {
      await sim.sleep(NOTICE);
      if (!up(d)) return;
      if (rng.chance(w.cancelRate)) return void cancelled.add(sendKey);
      acceptSend(sendKey);
      delays.push(sim.now - arrivedAt);
      return;
    }
    const deadline = sim.now + UNREACHABLE_WAIT;
    for (;;) {
      if (!up(d)) return;
      if (reach(d)) {
        const cur = once.get(key);
        if (cur && cur.state !== "held") return; // sending, done, cancelled or unknown: never another send
        // anyone holding it (this device's other trigger too: the app's forward queue already keeps one per message and address)
        if (cur?.state === "held" && cur.until > sim.now) return;
        once.set(key, { state: "held", holder: d.name, until: sim.now + (strategy === "plan321" ? HELD_LEASE : LEASE) });
        await sim.sleep(NOTICE);
        if (!up(d)) return; // crashed in the 10 s: the lease lapses; another device may take it (held only)
        if (rng.chance(w.cancelRate)) {
          cancelled.add(sendKey);
          return record(d, key, "cancelled");
        }
        if (strategy === "draft7") {
          if (!accepted.has(sendKey)) acceptSend(sendKey); // draft 7's simulator: a global, instant Sent check
          delays.push(sim.now - arrivedAt);
          return record(d, key, "done");
        }
        // plan321: the op id is written into the record before the send is queued
        once.set(key, { state: "sending", holder: d.name, until: Infinity });
        acceptSend(sendKey);
        delays.push(sim.now - arrivedAt);
        if (rng.chance(w.crashAfterAccept)) {
          // crash after the provider took it, before the op is marked done: the op worker finishes it on restart
          sim.after(MIN + SEC, () => record(d, key, "done"));
          return;
        }
        return record(d, key, "done");
      }
      if (sim.now >= deadline) {
        if (strategy === "draft7") {
          if (d.home && !accepted.has(sendKey)) {
            acceptSend(sendKey);
            delays.push(sim.now - arrivedAt);
          }
          return;
        }
        // plan321: no automatic send; the home device offers Send now (this world's person presses it after an hour)
        if (!d.home) return;
        await sim.sleep(45 * MIN);
        if (reach(d)) continue; // Terno came back: the normal path, which checks first
        if (!up(d)) return;
        // Send now is the person's choice: they don't press it for a forward they cancelled on another device
        if (!sentVisible(sendKey) && !cancelled.has(sendKey)) {
          acceptSend(sendKey);
          delays.push(sim.now - arrivedAt);
          record(d, key, "done");
        }
        return;
      }
      await sim.sleep(MIN);
    }
  };

  const ingest = (d: Dev, msg: string, arrivedAt: number) => {
    const seen = ingested.get(msg) ?? new Set();
    if (seen.has(d.name)) return;
    seen.add(d.name);
    (ingestAt.get(d.name) ?? ingestAt.set(d.name, new Map()).get(d.name)!).set(msg, sim.now);
    ingested.set(msg, seen);
    // draft9: a sync pass pulls records first when its last pull is over 5 minutes old (one request, a seq check)
    // (draft 10 on: when mail arrives and the last pull is over 30 s old; a simulation bug ran draft 10 through draft 1's check)
    if (strategy === "draft9" && sim.now - (lastPull.get(d.name) ?? -Infinity) > 5 * MIN) pull(d);
    if ((strategy === "draft10" || d11) && sim.now - (lastPull.get(d.name) ?? -Infinity) > 30 * SEC) pull(d);
    void mailboxAction(d, msg, arrivedAt);
    if (sim.now - arrivedAt > 3 * DAY) return;
    void forward(d, msg, arrivedAt, "category");
    if (w.twoTriggers) void forward(d, msg, arrivedAt, "filter");
  };

  const pending = new Map<string, { id: string; at: number }[]>();
  const pendingFor = (d: Dev) => pending.get(d.name) ?? (pending.set(d.name, []), pending.get(d.name)!);
  const pendingAct = (d: Dev, id: string, at: number) => {
    const s = ingested.get(id);
    s?.delete(d.name);
    pendingFor(d).push({ id, at });
  };

  const n = w.days * w.perDay;
  for (let i = 0; i < n; i++) {
    const at = Math.floor(i / w.perDay) * DAY + 7 * HOUR + rng.int(14 * HOUR);
    if (!rng.chance(w.matchRate)) continue;
    const id = `m${i}`;
    eligible.push({ id, at });
    eligibleAt.set(id, at);
    if (rng.chance(w.restoreRate)) {
      const t = at + w.restoreFromMs + rng.int(6 * HOUR);
      // the person can only move back what's been archived; mail still in the Inbox has nothing to restore
      sim.at(t, () => archivedEver.has(id) && restoredAt.set(id, t));
    }
    for (const d of w.devices) {
      const delay = 2 * SEC + rng.int(5 * SEC) + (d.lagMs ? rng.int(d.lagMs) : 0);
      sim.at(at + delay, () => {
        if (up(d)) ingest(d, id, at);
        else pendingFor(d).push({ id, at });
      });
    }
  }
  const wake = (d: Dev) => {
    if (!up(d)) return; // a window that ends inside a longer sleep wakes nothing
    flush(d);
    flushDone(d);
    if (strategy !== "draft9" && reach(d) && pendingMark.has(d.name)) {
      watermark = Math.max(watermark, pendingMark.get(d.name)!);
      pendingMark.delete(d.name);
    }
    if (strategy === "draft9" || strategy === "draft10" || d11) {
      pull(d); // a catch-up pulls before it ingests (and learns whether it's still the home)
      if (strategy !== "draft9") refresh(d);
      if (isHome(d)) for (const [q, st] of [...homeQueue]) if (st === "waiting" && q.startsWith(`${d.name}|`)) {
        const k = q.slice(d.name.length + 1);
        const id = k.slice(0, k.indexOf("|"));
        const e = eligible.find((x) => x.id === id);
        homeQueue.delete(q);
        if (e && sim.now - e.at <= 3 * DAY) void forward(d, id, e.at, "category");
      }
    }
    // plan 321: a restarted or woken device resumes the forwards it holds (plan 116's queue survives a restart)
    if (strategy === "plan321") {
      for (const e of eligible) {
        if (sim.now - e.at > 3 * DAY) continue;
        for (const trig of w.twoTriggers ? ["category", "filter"] : ["category"]) {
          const cur = once.get(trigKey(e.id, trig));
          if (cur?.state === "held" && cur.holder === d.name) {
            once.delete(trigKey(e.id, trig));
            void forward(d, e.id, e.at, trig);
          }
        }
      }
    }
    const list = pendingFor(d);
    pending.set(d.name, []);
    for (const m of list) ingest(d, m.id, m.at);
  };
  for (const d of w.devices) {
    for (const s of d.sleeps) sim.at(s.to + 1, () => wake(d));
    for (const c of d.crashes) sim.at(c + MIN + 1, () => wake(d));
    for (const c of d.cut) sim.at(c.to + 1, () => (flush(d), flushDone(d), resume(d)));
    for (const s2 of d.sleeps) sim.at(s2.to + 2, () => resume(d));
  }
  for (const o of w.outages) sim.at(o.to + 1, () => w.devices.forEach((d) => (flush(d), resume(d))));
  // draft10/11: another device reports a home away for a day (or released), and the person takes over within 8 hours
  let takeoverAt: number | null = null;
  if (strategy === "draft10" || d11) {
    for (const d of w.devices) {
      if (d.leavesSyncAt === undefined) continue;
      sim.at(d.leavesSyncAt - 1, () => {
        // draft11: leaving sync releases the home (pushed if it can be) and stops its synced forwards there
        if (d11 && homeOf === d.name && reach(d)) {
          homeOf = null;
          believes.set(d.name, false);
        }
      });
    }
    for (const d of w.devices) {
      if (d.removedAt === undefined) continue;
      sim.at(d.removedAt, () => {
        if (homeOf !== d.name) return;
        const other = w.devices.find((x) => x !== d && reach(x));
        if (!other) return;
        const oldSeen = homeSeen;
        homeOf = other.name; // removal offers the take-over at once
        if (strategy === "draft15") {
          activeAfter = oldSeen + HOUR;
          sim.at(Math.max(sim.now, activeAfter) + 1, () => resume(other)); // the held forwards go out when the hour runs out
        }
        refresh(other);
        for (const e of eligible) {
          if (sim.now - e.at > 3 * DAY || !ingested.get(e.id)?.has(other.name) || e.at <= sentThrough) continue;
          if (e.at <= oldSeen + HOUR) asked.add(e.id);
          else void forward(other, e.id, e.at, "category");
        }
      });
    }
    for (let t = 0; t < (w.days + 1) * DAY; t += 5 * MIN) {
      sim.at(t, () => {
        // draft11: a running home renews twice a day even with no mail (draft10: only its pulls count)
        if (d11 && t % (12 * HOUR) === 0) for (const d of w.devices) if (homeOf === d.name && up(d)) refresh(d);
        const away = homeOf === null || sim.now - homeSeen >= DAY;
        if (takeoverAt !== null || !away) return;
        const other = w.devices.find((x) => x.name !== homeOf && reach(x));
        if (!other) return;
        takeoverAt = sim.now + rng.int(8 * HOUR);
        sim.at(takeoverAt, () => {
          takeoverAt = null;
          if (!reach(other) || !(homeOf === null || sim.now - homeSeen >= DAY)) return;
          const oldSeen = homeSeen;
          homeOf = other.name; // pushed and acknowledged: it reached Terno
          refresh(other);
          // draft10: everything after the watermark. draft11: every message of the last 3 days without a fwd.done record,
          // except those that arrived while the old home might have sent without being able to say so (from 10 minutes
          // before its last contact to an hour after), which are put to the person
          for (const e of eligible) {
            if (sim.now - e.at > 3 * DAY || !ingested.get(e.id)?.has(other.name)) continue;
            if (strategy === "draft10") {
              if (e.at > watermark) void forward(other, e.id, e.at, "category");
              continue;
            }
            if (strategy === "draft11" && serverDone.has(e.id)) continue;
            if ((strategy === "draft13" || strategy === "draft14" || strategy === "draft15")) {
              // by the mail server's receive time: up to "sent through" was the home's; then to its last contact plus the hour, asked
              if (e.at <= sentThrough) continue;
              if (e.at <= oldSeen + HOUR) asked.add(e.id);
              else void forward(other, e.id, e.at, "category");
              continue;
            }
            // draft12, honestly: the new home's eligibility marks carry its own ingest time
            const t = ingestAt.get(other.name)?.get(e.id) ?? e.at;
            if (strategy === "draft12" && t < oldSeen - 10 * MIN) continue;
            if (t >= oldSeen - 10 * MIN && t <= oldSeen + HOUR) asked.add(e.id);
            else void forward(other, e.id, e.at, "category");
          }
        });
      });
    }
  }
  // leases a crashed holder left in "held": the next device that has the mail takes them (never one in "sending")
  for (let t = 0; t < (w.days + 1) * DAY; t += 10 * MIN) {
    sim.at(t, () => {
      if (strategy === "today") return;
      for (const d of w.devices) {
        flush(d);
        if (!reach(d)) continue;
        for (const e of eligible) {
          if (sim.now - e.at > 3 * DAY || !ingested.get(e.id)?.has(d.name)) continue;
          for (const trig of w.twoTriggers ? ["category", "filter"] : ["category"]) {
            const cur = once.get(trigKey(e.id, trig));
            // draft 7 takes over a lapsed lease; plan 321 never does: the holder's own queue resumes it
            if (strategy === "draft7" && cur?.state === "held" && cur.until <= sim.now) void forward(d, e.id, e.at, trig);
          }
        }
      }
    });
  }

  return sim.run((w.days + 4) * DAY).then(() => {
    let dup = 0;
    let missed = 0;
    let cancelledButSent = 0;
    for (const e of eligible) {
      // one forward per (message, address): a category and a filter to one address are one forward
      const keys = [...accepted.keys()].filter((k) => k.startsWith(`${e.id}|`));
      const total = keys.reduce((a, k) => a + accepted.get(k)!.length, 0);
      const wasCancelled = [...cancelled].some((k) => k.startsWith(`${e.id}|`));
      if (total > 1) dup++;
      if (total === 0 && !wasCancelled && !asked.has(e.id)) missed++;
      if (wasCancelled && total > 0) cancelledButSent++;
      // mail from before the filter existed is never meant to be filed by it
      if (!archivedEver.has(e.id) && !(w.filterFrom !== undefined && e.at < w.filterFrom)) skippedOnly++;
    }
    delays.sort((a, b) => a - b);
    const p = (q: number) => (delays.length ? delays[Math.min(delays.length - 1, Math.floor(q * delays.length))]! : 0);
    return { replayed, asked: asked.size, eligible: eligible.length, dup, missed, cancelledButSent, p50: p(0.5), p95: p(0.95), reArchived, restored: restoredAt.size, skippedOnly, lateArchives };
  });
}

const mac = (name: string, extra: Partial<Dev> = {}): Dev => ({ name, sleeps: [], crashes: [], home: false, cut: [], lagMs: 0, ...extra });
const nights = (days: number, from = 23, to = 31) => Array.from({ length: days }, (_, d) => ({ from: d * DAY + from * HOUR, to: d * DAY + to * HOUR }));
const daily = (days: number, from: number, to: number) => Array.from({ length: days }, (_, d) => ({ from: d * DAY + from * HOUR, to: d * DAY + to * HOUR }));
const base = { days: 14, perDay: 80, matchRate: 0.2, restoreRate: 0.1, restoreFromMs: 30 * SEC, cancelRate: 0.02, twoTriggers: false, crashAfterAccept: 0, outages: [] as Window[] };
const WORLDS: World[] = [
  { name: "twins", about: "two Macs, always on", ...base, devices: [mac("desktop", { home: true }), mac("laptop")] },
  { name: "late-laptop", about: "the laptop's mail lands up to 5 minutes late (restores from 30 s)", ...base, devices: [mac("desktop", { home: true }), mac("laptop", { lagMs: 5 * MIN })] },
  { name: "sleeper", about: "the laptop sleeps nights and three whole days", ...base, devices: [mac("desktop", { home: true }), mac("laptop", { sleeps: [...nights(14), { from: 3 * DAY, to: 6 * DAY }] })] },
  { name: "captive-home", about: "the home desktop can't reach Terno 2 h a day (it still reaches mail); the laptop can", ...base, devices: [mac("desktop", { home: true, cut: daily(14, 10, 12) }), mac("laptop")] },
  { name: "captive-laptop", about: "the laptop can't reach Terno 3 h a day", ...base, devices: [mac("desktop", { home: true }), mac("laptop", { cut: daily(14, 13, 16) })] },
  { name: "terno-down", about: "Terno unreachable for everyone 2 h a day", ...base, devices: [mac("desktop", { home: true }), mac("laptop")], outages: daily(14, 10, 12) },
  { name: "down-home-asleep", about: "Terno down while the home device sleeps", ...base, devices: [mac("desktop", { sleeps: daily(14, 9, 18) }), mac("laptop", { home: true, sleeps: nights(14, 20, 32) })], outages: daily(14, 9, 13) },
  { name: "crash-after-accept", about: "a send's device crashes after the provider took it, 5% of sends, Sent shows it 2 min later", ...base, crashAfterAccept: 0.05, devices: [mac("desktop", { home: true, crashes: Array.from({ length: 14 * 16 }, (_, i) => i * 90 * MIN + 7 * MIN) }), mac("laptop")] },
  { name: "two-triggers", about: "a category and a filter forward the same mail to the same address", ...base, twoTriggers: true, devices: [mac("desktop", { home: true }), mac("laptop")] },
  { name: "home-away", about: "the home desktop is off for 5 days from day 3; the laptop is in use", ...base, devices: [mac("desktop", { home: true, sleeps: [{ from: 3 * DAY + 2 * HOUR, to: 8 * DAY }] }), mac("laptop")] },
  { name: "home-cut-long", about: "the home desktop stays on but can't reach Terno for 30 hours (a blocked network, an ended session)", ...base, devices: [mac("desktop", { home: true, cut: [{ from: 4 * DAY + 8 * HOUR, to: 5 * DAY + 14 * HOUR }] }), mac("laptop")] },
  { name: "home-left-sync", about: "the person turns sync off on the home desktop on day 4 and keeps using it", ...base, devices: [mac("desktop", { home: true, leavesSyncAt: 4 * DAY + 10 * HOUR }), mac("laptop")] },
  { name: "home-dies-laptop-asleep", about: "the home desktop dies on day 3 at 08:00; the laptop sleeps 23:00 to 09:30, so it took in the night's mail late", ...base, devices: [mac("desktop", { home: true, sleeps: [{ from: 3 * DAY + 8 * HOUR, to: 30 * DAY }] }), mac("laptop", { sleeps: nights(14, 23, 33.5) })] },
  { name: "home-brief-wake", about: "the home laptop sleeps from day 3 18:00, wakes for 20 seconds on day 4 at 10:00, then sleeps 3 days; the desktop is on", ...base, devices: [mac("desktop"), mac("laptop", { home: true, sleeps: [{ from: 3 * DAY + 18 * HOUR, to: 4 * DAY + 10 * HOUR }, { from: 4 * DAY + 10 * HOUR + 20 * SEC, to: 7 * DAY + 10 * HOUR }] })] },
  { name: "joiner-first-sync", about: "a filter made on day 7; a new laptop joins on day 10 and first-syncs the whole window", ...base, filterFrom: 7 * DAY, devices: [mac("desktop", { home: true }), mac("laptop", { joinsAt: 10 * DAY, sleeps: [{ from: 0, to: 10 * DAY }] })] },
  { name: "home-removed-running", about: "the home desktop is removed from the laptop on day 4 at 10:05 while it's still on and syncing mail", ...base, devices: [mac("desktop", { home: true, removedAt: 4 * DAY + 10 * HOUR + 5 * MIN }), mac("laptop")] },
  { name: "home-gone", about: "the home desktop dies on day 3 for good", ...base, devices: [mac("desktop", { home: true, sleeps: [{ from: 3 * DAY + 2 * HOUR, to: 30 * DAY }] }), mac("laptop")] },
  { name: "three", about: "desktop, sleeping laptop, a tablet awake 2 h a day with late mail", ...base, devices: [mac("desktop", { home: true }), mac("laptop", { sleeps: nights(14) }), mac("tablet", { sleeps: daily(14, 9, 31), lagMs: 3 * MIN })] },
];

const args = process.argv.slice(2);
const seeds = Number(args[args.indexOf("--seeds") + 1] || 10);
const fmt = (ms: number) => (ms < 120_000 ? `${(ms / 1000).toFixed(0)}s` : `${(ms / 60_000).toFixed(0)}min`);
console.log(`Plan 321, once per account: forwards and archives, ${seeds} seeds a world, 14 days (a fifth of mail matches a filter that archives, files and forwards; a tenth of those restored from 30 s on; 2% of forwards cancelled)`);
let problems = 0;
for (const w of WORLDS) {
  console.log(`\n${w.name}: ${w.about}`);
  for (const strategy of ["today", "draft13", "draft14", "draft15"] as const) {
    const t = { replayed: 0, asked: 0, e: 0, dup: 0, missed: 0, cs: 0, re: 0, restored: 0, skipped: 0, late: 0, p50: [] as number[], p95: [] as number[] };
    for (let seed = 1; seed <= seeds; seed++) {
      const r = await run(w, strategy, seed * 101);
      t.e += r.eligible;
      t.dup += r.dup;
      t.asked += r.asked;
      t.replayed += r.replayed;
      t.missed += r.missed;
      t.cs += r.cancelledButSent;
      t.re += r.reArchived;
      t.restored += r.restored;
      t.skipped += r.skippedOnly;
      t.late += r.lateArchives;
      t.p50.push(r.p50);
      t.p95.push(r.p95);
    }
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    if (strategy === "draft15" && (t.dup || t.missed || t.cs || t.skipped || t.replayed)) problems++;
    console.log(
      `  ${strategy.padEnd(8)} forwards ${t.e}  sent twice ${t.dup}  never sent ${t.missed}  cancelled but sent ${t.cs}  delay p50 ${fmt(avg(t.p50))} p95 ${fmt(avg(t.p95))}  restores undone ${t.re} of ${t.restored}  archives never run ${t.skipped}  archived late ${t.late}${t.asked ? `  put to the person ${t.asked}` : ""}${t.replayed ? `  OLD MAIL ACTED ON BY A FIRST SYNC ${t.replayed}` : ""}`,
    );
  }
}
console.log(problems ? `\n${problems} world(s) where draft 15's rules sent twice, lost a forward, ignored a cancel or never ran an archive` : "\ndraft 15's rules: nothing sent twice, nothing lost, no cancel ignored, every archive ran (restores undone are counted above)");
