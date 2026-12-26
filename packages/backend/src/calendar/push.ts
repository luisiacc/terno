// Plan 475 stages 2–3: the changes made here to a provider's events, sent before the account's calendars are read
// (remote.ts runs both, one account at a time). What's the same for every provider lives here: the outbox's order (rows
// settled with the provider's copy read back, then each change, then each delete, so a move's new copy is made before
// its old one goes), a conflict kept for the user's choice, and every acknowledgement made in turn with the calendar's
// own writes against the row as it is then, so an edit made while one went is never lost (Astra's stage 2 review #1).
// A change the provider can no longer take (the event deleted or shared there since, its calendar gone) is kept as an
// event of a Terno calendar, never dropped (Astra's verification #1, #2, #7, #8). Each provider says how it sends, reads
// and deletes (google-push.ts, graph-push.ts).

import type { CalendarRecord, EventRecord } from "@terno/store";
import { inputOf, withInstances } from "./family";
import type { GoogleSyncHost } from "./google-sync";
import { rowHash, rowPrint, type CalendarOutbox, type OutboxState, type RemoteDelete } from "./outbox";
import { instantOf } from "./times";

/** Not sent yet: its series isn't at the provider yet (it goes first, and this on the next pass). */
export class Waiting extends Error {}

/** Not this push's to make: the event has guests (or another organizer) there now, so it's the provider's to change. */
export class NowShared<E> extends Error {
  constructor(readonly there: E) {
    super("shared");
  }
}

/** What a provider's event is to the push: its id, version and (for an event made here) the UID the provider gave it. */
export interface Identity {
  remoteId: string | null;
  etag: string | null;
  uid: string | null;
}

export interface SendContext {
  /** the user kept their version over the provider's: it goes under the provider's version as it is now */
  forced: boolean;
  /** a new event sent before, its answer lost (it may be there already) */
  again: boolean;
  /** ...and every version sent was the row exactly as it is now: if it's there, the provider's copy is the answer */
  retried: boolean;
  /** when it was sent before (each version's start and end): where a copy of it may be found */
  spans: [number, number][];
}

export interface PushDriver<E> {
  /** the calendars it sends to */
  readonly source: CalendarRecord["source"];
  /**
   * One row sent: made there, or changed under the version last read. Throws `Waiting`, `NowShared`, or a failure
   * `classify` reads as a conflict (changed there since) or gone (deleted there).
   */
  send(cal: CalendarRecord, row: EventRecord, c: SendContext): Promise<E>;
  /** the provider's copy now; null when it's gone */
  read(cal: CalendarRecord, remoteId: string): Promise<E | null>;
  /**
   * Deleted there unless it changed there since (then the provider's copy stays, and the next read brings it back: true).
   * Gone already is done.
   */
  remove(cal: CalendarRecord, d: RemoteDelete, still: () => Promise<boolean>): Promise<boolean>;
  /** the provider's own name for a new event made here (what a retry of it, or a look for it, goes by) */
  madeKey(row: EventRecord): string;
  /**
   * A new event made here found by that name (looked for around the times it was sent at). `complete`: the look was
   * whole, so not found means it isn't there (a look cut short says nothing either way: Astra's verification #9).
   */
  findMade(cal: CalendarRecord, key: string, spans: readonly [number, number][]): Promise<{ found: E | null; complete: boolean }>;
  /** someone else is in the provider's copy (guests, another organizer) or it's an online meeting: never deleted from here */
  shared(cal: CalendarRecord, e: E): boolean;
  /** the calendar read whole next time (a row taken away here that an incremental read wouldn't bring back) */
  reread(cal: CalendarRecord): Promise<void>;
  /** the provider's answer written over what's stored of it; inside `host.write` */
  adopt(cal: CalendarRecord, e: E, uid: string): Promise<void>;
  /** the account's calendar list read again: one gone there is dropped here (its unsent changes kept, `dropMirrors`) */
  relist(): Promise<void>;
  identity(e: E): Identity;
  cancelled(e: E): boolean;
  /** what a row keeps of the provider's version as read (the baselines a later change is compared with) */
  baseline(cal: CalendarRecord, e: E): Record<string, unknown>;
  /** a row's detail for making it there again under a new identity (its old one deleted there since it was read) */
  again(detail: Record<string, unknown>): Record<string, unknown>;
  /**
   * conflict: changed there since; gone: deleted there; kept: the provider can't hold it as it is, now or later (kept as
   * a Terno event); denied: not allowed: kept too once the calendar is known to be read-only now
   */
  classify(error: unknown): "conflict" | "gone" | "kept" | "denied" | null;
}

/**
 * A provider's answers that refuse this one request as it is, whenever it's sent (plan 575): invalid, too large,
 * unprocessable. Sent again they'd stop every change behind it, and every read, for good.
 */
export const REFUSED_AS_IS: ReadonlySet<number> = new Set([400, 413, 422]);

/** where a new event's lost create is looked for: the first time it was sent, and the newest few since */
const SPANS_MAX = 4;
const without = (list: number[], id: number) => list.filter((x) => x !== id);
const same = (a: Pick<RemoteDelete, "calendarId" | "remoteId">, b: Pick<RemoteDelete, "calendarId" | "remoteId">) => a.calendarId === b.calendarId && a.remoteId === b.remoteId;
const spanOf = (e: EventRecord): [number, number] | null => {
  const from = instantOf(e.start), to = instantOf(e.end);
  return from === null || to === null ? null : [from, to];
};
/** a row's change done with: nothing of it waits any more */
const settled = (x: OutboxState, id: number): OutboxState => ({ ...x, saves: without(x.saves, id), forced: without(x.forced, id), tried: x.tried.filter((t) => t.id !== id) });

/** What waits for this account is sent. True when anything here changed. A failure that isn't the event's own stops it. */
export async function pushChanges<E>(host: GoogleSyncHost, accountId: number, outbox: CalendarOutbox, driver: PushDriver<E>): Promise<boolean> {
  const store = host.store.calendar;
  let all = new Map((await store.calendars()).map((c) => [c.id, c]));
  const mine = async (calendarId: number): Promise<CalendarRecord | null | undefined> => {
    // one this push hasn't seen (another account's sync found it meanwhile): the list read again before it's taken as
    // gone (Astra's verification #4)
    if (!all.has(calendarId)) all = new Map((await store.calendars()).map((c) => [c.id, c]));
    const c = all.get(calendarId);
    // gone, or a Terno calendar now: nothing to send (null); another account's or provider's: not this push's
    // (undefined: Astra's Outlook review #1)
    if (!c || c.source === "local") return null;
    if (c.source !== driver.source || c.accountId !== accountId) return undefined;
    return c.remoteId ? c : null;
  };
  let relisted = false;
  /** a row's calendar still there once the list is read again (once a push): false when it went, its changes kept */
  const stillThere = async (cal: CalendarRecord): Promise<boolean> => {
    if (!relisted) {
      relisted = true;
      await driver.relist();
      all = new Map((await store.calendars()).map((c) => [c.id, c]));
    }
    return all.has(cal.id);
  };
  /** what a failure makes of a change: `denied` is the calendar's own only once its list, read again, says it's read-only */
  const verdictOf = async (cal: CalendarRecord, error: unknown): Promise<"conflict" | "gone" | "kept" | null> => {
    const f = driver.classify(error);
    if (f !== "denied") return f;
    if (!(await stillThere(cal))) return "gone";
    const access = all.get(cal.id)!.access;
    return access === "owner" || access === "writer" ? null : "kept";
  };
  /**
   * Deleted there, or true when the provider's copy stays: changed there since, or a delete refused as it is (plan 575:
   * the calendar's read whole then, so the copy comes back here instead of the refusal stopping everything behind it), or
   * its calendar went (the list, read again, dropped it).
   */
  const removed = async (cal: CalendarRecord, d: RemoteDelete, still: () => Promise<boolean>): Promise<boolean> => {
    try {
      return await driver.remove(cal, d, still);
    } catch (error) {
      const f = await verdictOf(cal, error);
      if (f === "gone" && !all.has(cal.id)) return true;
      if (f !== "kept") throw error;
      await driver.reread(cal);
      return true;
    }
  };
  /** the row's family as the user has it (a series with its occurrences), or the occurrence alone */
  const familyOf = async (row: EventRecord) => (row.recurrenceId === "" ? store.eventsByUid(row.calendarId, row.uid) : [row]);
  const keepAside = async (rows: readonly EventRecord[]) => {
    if (rows.length) await host.keepAside?.(rows, accountId);
  };
  /** a family kept aside whole: none of its rows' changes waits any more (each would be kept again on its own) */
  const asideAll = async (family: readonly EventRecord[]) => {
    await keepAside(family);
    const ids = new Set(family.map((e) => e.id));
    const out = (list: number[]) => list.filter((s) => !ids.has(s));
    await outbox.update((y) => ({ ...y, saves: out(y.saves), conflicts: out(y.conflicts), forced: out(y.forced), tried: y.tried.filter((t) => !ids.has(t.id)) }));
  };
  /**
   * A family's rows taken away here, the provider's copy read again. An occurrence's own row leaves its series' slot
   * empty: the series is written around the changes it still has, so the occurrence shows as the series says it.
   */
  const takeAway = async (cal: CalendarRecord, family: readonly EventRecord[]) => {
    const ids = new Set(family.map((e) => e.id));
    const one = family.length === 1 && family[0]!.recurrenceId !== "" ? family[0]! : null;
    const rest = one ? (await store.eventsByUid(cal.id, one.uid)).filter((e) => !ids.has(e.id)) : [];
    const series = rest.find((e) => e.recurrenceId === "" && e.rrule !== null);
    await store.writeEvents(series ? [withInstances(inputOf(series, host.now()), rest.filter((e) => e !== series), host.now())] : [], [...ids]);
    if (series?.remoteId || family.some((e) => e.remoteId)) await driver.reread(cal);
  };
  /** a delete still waiting exactly as it was read (not undone, nor replaced by a newer version's) */
  const waiting = async (d: RemoteDelete) => (await outbox.read()).deletes.some((y) => same(y, d) && y.etag === d.etag);
  /** rows still to be made at their provider (a move's new copy): in a provider's calendar, without its id there yet */
  const unmadeYet = async (ids: readonly number[]) => {
    for (const id of ids) {
      const row = await store.event(id);
      if (row && !all.has(row.calendarId)) all = new Map((await store.calendars()).map((c) => [c.id, c]));
      const c = row ? all.get(row.calendarId) : undefined;
      if (row && c && c.source !== "local" && !row.remoteId) return true;
    }
    return false;
  };
  let changed = false;
  const o = await outbox.read();

  // conflicts settled with the provider's copy: each read back, the rest of its family left as it is (review #9)
  for (const id of o.theirs) {
    if (!host.live()) return changed;
    const row = await store.event(id);
    const cal = row ? await mine(row.calendarId) : null;
    if (cal === undefined) continue;
    const there = row && cal && row.remoteId ? await driver.read(cal, row.remoteId) : null;
    await host.write(async () => {
      const x = await outbox.read();
      // edited again since: that edit is what goes now
      if (!x.theirs.includes(id)) return;
      const now = await store.event(id);
      if (now && cal) {
        if (there && !driver.cancelled(there)) await driver.adopt(cal, there, now.uid);
        else if (now.recurrenceId !== "") await store.writeEvents([], [now.id]);
        else {
          // the series deleted there: its occurrences changed here and not sent yet are kept (Astra's verification #1)
          const family = await store.eventsByUid(cal.id, now.uid);
          const ids = new Set(family.map((e) => e.id));
          const waiting = new Set([...x.saves, ...x.conflicts]);
          for (const r of family) if (r.id !== id && waiting.has(r.id)) await keepAside([r]);
          await store.writeEvents([], [...ids]);
          await outbox.update((y) => ({ ...y, saves: y.saves.filter((s) => !ids.has(s)), conflicts: y.conflicts.filter((s) => !ids.has(s)), forced: y.forced.filter((s) => !ids.has(s)) }));
        }
      }
      await outbox.update((y) => ({ ...y, theirs: without(y.theirs, id) }));
    });
    changed = true;
  }

  const rows = await Promise.all(o.saves.filter((id) => !o.conflicts.includes(id)).map((id) => store.event(id).then((e) => ({ id, e }))));
  // a series before its occurrences: theirs are found among its instances there
  rows.sort((a, b) => Number((a.e?.recurrenceId ?? "") !== "") - Number((b.e?.recurrenceId ?? "") !== ""));
  for (const { id } of rows) {
    if (!host.live()) return changed;
    // settled meanwhile (kept aside with its family, now a conflict, its calendar dropped): nothing to send
    const x = await outbox.read();
    if (!x.saves.includes(id)) continue;
    const row = await store.event(id);
    const cal = row ? await mine(row.calendarId) : null;
    if (cal === undefined) continue;
    if (!row || !cal) {
      await host.write(async () => {
        if (!(await store.event(id)) || !cal) await outbox.update((y) => settled(y, id));
      });
      continue;
    }
    let sending: EventRecord = row;
    let sent: E | null = null;
    for (let attempt = 0; attempt < 2 && !sent; attempt++) {
      let again = false, retried = false;
      let spans: [number, number][] = [];
      if (sending.etag === null && !sending.remoteId && sending.recurrenceId === "") {
        // what's sent is noted first, every version of it: a retry then knows whether what may be there is the row as it
        // is now (Astra's verification #3, Outlook review #3), and where to look for it (review #10)
        const print = rowHash(sending);
        const span = spanOf(sending);
        const key = driver.madeKey(sending);
        const before = (await outbox.read()).tried.find((t) => t.id === id);
        again = before !== undefined;
        retried = !!before && before.prints.every((p) => p === print);
        spans = before?.spans ?? [];
        // bounded (Astra's verification #12): two prints say whether it changed since the first went (a third adds
        // nothing), and the first span with the newest few say where to look
        const prints = before?.prints.includes(print) ? before.prints : [...(before?.prints ?? []), print].slice(0, 2);
        const known = span ? [...spans.filter(([a, b]) => a !== span[0] || b !== span[1]), span] : spans;
        if (known.length > SPANS_MAX) known.splice(1, known.length - SPANS_MAX);
        await outbox.update((y) => ({ ...y, tried: [...y.tried.filter((t) => t.id !== id), { id, prints, key, spans: known }] }));
      }
      try {
        sent = await driver.send(cal, sending, { forced: x.forced.includes(id), again, retried, spans });
      } catch (error) {
        if (error instanceof Waiting) break;
        if (error instanceof NowShared) {
          // guests added there meanwhile: the provider's copy is kept, and the event is the provider's to change; the
          // user's version is kept beside it as a Terno event (review #3, Astra's verification #2)
          const there = error.there as E;
          await host.write(async () => {
            const now = await store.event(id);
            if (now) {
              await asideAll(await familyOf(now));
              await driver.adopt(cal, there, now.uid);
            }
            await outbox.update((y) => settled(y, id));
          });
          changed = true;
          break;
        }
        const f = await verdictOf(cal, error);
        if (f === "conflict") {
          await outbox.update((y) => ({ ...settled(y, id), conflicts: [...new Set([...y.conflicts, id])] }));
          changed = true;
          break;
        }
        if (f === "gone" && attempt === 0 && sending.etag !== null && sending.recurrenceId === "") {
          // deleted there since it was read (an Undo of a delete that went, Keep mine over a delete): made again under a new identity
          const again = await host.write(async () => {
            const now = await store.event(id);
            if (!now) return null;
            await store.saveEvent({ ...inputOf(now, host.now()), remoteId: null, etag: null, detail: driver.again(now.detail) }, "keep", now.expandedTo);
            return store.event(id);
          });
          if (!again) break;
          sending = again;
          continue;
        }
        if (f === "gone" || f === "kept") {
          // not there to change (an occurrence deleted there, the calendar gone), or not something the provider can hold.
          // The calendar gone: its changes were kept as it went. Else this one is kept as a Terno event, and the
          // provider's copy read again (verification #7, #8)
          if (f === "gone" && !(await stillThere(cal))) {
            changed = true;
            break;
          }
          await host.write(async () => {
            const now = await store.event(id);
            // changed again while it went: the refusal was the older version's, and this one goes on the next pass
            if (now && rowPrint(now) !== rowPrint(sending)) return;
            if (now) {
              const family = await familyOf(now);
              await asideAll(family);
              // the provider's copy, unchanged there, comes back with the next read (Astra's verification #8)
              await takeAway(cal, family);
            }
            await outbox.update((y) => settled(y, id));
          });
          changed = true;
          break;
        }
        throw error;
      }
    }
    if (!sent) continue;
    const answer = sent;
    const made = driver.identity(answer);
    const print = rowPrint(sending);
    await host.write(async () => {
      const now = await store.event(id);
      if (!now) {
        // deleted here while it went: deleted there too, under the version it has now (a delete queued under the one it
        // had is replaced, never tried first: Astra's Outlook review #5)
        // (what it waited on, a move's new copy, it still waits on: Astra's verification #3)
        const gone = made.remoteId ? { calendarId: cal.id, remoteId: made.remoteId, etag: made.etag } : null;
        await outbox.update((y) => {
          if (!gone) return settled(y, id);
          const after = [...new Set(y.deletes.filter((z) => same(z, gone)).flatMap((z) => z.after ?? []))];
          return { ...settled(y, id), deletes: [...y.deletes.filter((z) => !same(z, gone)), { ...gone, ...(after.length && { after }) }] };
        });
        return;
      }
      // an event made here is named as the provider named it (its UID), the whole family with it
      let uid = now.uid;
      if (now.recurrenceId === "" && made.uid && made.uid !== now.uid) {
        uid = made.uid;
        // the provider's copy read in meanwhile as an event of its own (a read that ran before this went, an Undo's
        // row made again mid-push): it's this one, and goes as this takes its name
        const copies = (await store.eventsByUid(cal.id, uid)).map((r) => r.id);
        if (copies.length) await store.writeEvents([], copies);
        for (const r of await store.eventsByUid(cal.id, now.uid)) await store.saveEvent({ ...inputOf(r, host.now()), uid }, "keep", r.expandedTo);
      }
      if (rowPrint(now) === print) {
        await driver.adopt(cal, answer, uid);
        await outbox.update((y) => settled(y, id));
        return;
      }
      // changed again meanwhile: linked to the provider's copy (its version, and what it holds now), and sent again as
      // it is (Astra's verification #6: a reminder set back to what it was still goes)
      const fresh = (await store.event(id))!;
      await store.saveEvent({ ...inputOf(fresh, host.now()), remoteId: made.remoteId ?? fresh.remoteId, etag: made.etag ?? fresh.etag, detail: { ...fresh.detail, ...driver.baseline(cal, answer) } }, "keep", fresh.expandedTo);
      await outbox.update((y) => ({ ...y, forced: without(y.forced, id), tried: y.tried.filter((t) => t.id !== id) }));
    });
    changed = true;
  }

  // a delete goes only as it was queued (the outbox read now: one replaced or undone since goes as it is now)
  for (const d of (await outbox.read()).deletes) {
    const cal = await mine(d.calendarId);
    if (cal === undefined) continue;
    if (!host.live()) return changed;
    if (!(await waiting(d))) continue;
    // a move's old copy waits for its new one to be made (Astra's Outlook review #2): a row still to make at its
    // provider holds it; one made, kept as a Terno event or deleted since doesn't
    if (cal && d.after?.length && (await unmadeYet(d.after))) continue;
    if (cal && (await removed(cal, d, () => waiting(d)))) changed = true;
    // only this one: a newer version's delete queued meanwhile still goes
    await outbox.update((y) => ({ ...y, deletes: y.deletes.filter((z) => !(same(z, d) && z.etag === d.etag)) }));
  }

  // new events deleted here while what was sent of them may have been made there: looked for and deleted (review #6),
  // unless someone else is in it there now (deleting it would cancel their meeting: Astra's verification #1)
  for (const u of (await outbox.read()).unmade) {
    const cal = await mine(u.calendarId);
    if (cal === undefined) continue;
    if (!host.live()) return changed;
    const live = async () => (await outbox.read()).unmade.some((z) => z.calendarId === u.calendarId && z.key === u.key);
    if (!(await live())) continue;
    // a move's new copy first (verification #3)
    if (cal && u.after?.length && (await unmadeYet(u.after))) continue;
    let look: { found: E | null; complete: boolean } = { found: null, complete: true };
    if (cal) {
      try {
        look = await driver.findMade(cal, u.key, u.spans);
      } catch (error) {
        // its calendar gone there: nothing to delete (verification #7); refused for good: nothing that can be (plan 575)
        const f = await verdictOf(cal, error);
        if (f !== "kept" && (f !== "gone" || (await stillThere(cal)))) throw error;
      }
    }
    // a look cut short: again next time
    if (!look.complete) continue;
    const there = look.found && !driver.cancelled(look.found) && !driver.shared(cal!, look.found) ? driver.identity(look.found) : null;
    if (cal && there?.remoteId) {
      await removed(cal, { calendarId: cal.id, remoteId: there.remoteId, etag: there.etag }, live);
      changed = true;
    }
    await outbox.update((y) => ({ ...y, unmade: y.unmade.filter((z) => !(z.calendarId === u.calendarId && z.key === u.key)) }));
  }
  return changed;
}
