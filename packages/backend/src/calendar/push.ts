// Plan 475 stages 2–3: the changes made here to a provider's events, sent before the account's calendars are read
// (remote.ts runs both, one account at a time). What's the same for every provider lives here: the outbox's order (rows
// settled with the provider's copy read back, then each change, then each delete, so a move's new copy is made before
// its old one goes), a conflict kept for the user's choice, an event that gained guests there taken as the provider's,
// and every acknowledgement made in turn with the calendar's own writes against the row as it is then, so an edit made
// while one went is never lost (Astra's stage 2 review #1). Each provider says how it sends, reads and deletes
// (google-push.ts, graph-push.ts).

import type { CalendarRecord, EventRecord } from "@terno/store";
import { inputOf } from "./family";
import type { GoogleSyncHost } from "./google-sync";
import { rowPrint, type CalendarOutbox, type RemoteDelete } from "./outbox";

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

export interface PushDriver<E> {
  /** the calendars it sends to */
  readonly source: CalendarRecord["source"];
  /**
   * One row sent: made there, or changed under the version last read (`forced`: under the provider's version now). Throws
   * `Waiting`, `NowShared`, or a failure `classify` reads as a conflict (changed there since) or gone (deleted there).
   */
  send(cal: CalendarRecord, row: EventRecord, forced: boolean): Promise<E>;
  /** the provider's copy now; null when it's gone */
  read(cal: CalendarRecord, remoteId: string): Promise<E | null>;
  /**
   * Deleted there unless it changed there since (then the provider's copy stays, and the next read brings it back: true).
   * Gone already is done.
   */
  remove(cal: CalendarRecord, d: RemoteDelete): Promise<boolean>;
  /** the provider's answer written over what's stored of it; inside `host.write` */
  adopt(cal: CalendarRecord, e: E, uid: string): Promise<void>;
  identity(e: E): Identity;
  cancelled(e: E): boolean;
  /** a row's detail for making it there again under a new identity (its old one deleted there since it was read) */
  again(detail: Record<string, unknown>): Record<string, unknown>;
  classify(error: unknown): "conflict" | "gone" | null;
}

/** What waits for this account is sent. True when anything here changed. A failure that isn't the event's own stops it. */
export async function pushChanges<E>(host: GoogleSyncHost, accountId: number, outbox: CalendarOutbox, driver: PushDriver<E>): Promise<boolean> {
  const store = host.store.calendar;
  const all = new Map((await store.calendars()).map((c) => [c.id, c]));
  const mine = (calendarId: number): CalendarRecord | null | undefined => {
    const c = all.get(calendarId);
    // gone, or no longer this provider's: nothing to send (null); another account's: not this push's (undefined)
    if (!c || c.source !== driver.source || !c.remoteId) return null;
    return c.accountId === accountId ? c : undefined;
  };
  let changed = false;
  const o = await outbox.read();

  // conflicts settled with the provider's copy: each read back, the rest of its family left as it is (review #9)
  for (const id of o.theirs) {
    if (!host.live()) return changed;
    const row = await store.event(id);
    const cal = row ? mine(row.calendarId) : null;
    if (cal === undefined) continue;
    const there = row && cal && row.remoteId ? await driver.read(cal, row.remoteId) : null;
    await host.write(async () => {
      // edited again since: that edit is what goes now
      if (!(await outbox.read()).theirs.includes(id)) return;
      const now = await store.event(id);
      if (now && cal) {
        if (there && !driver.cancelled(there)) await driver.adopt(cal, there, now.uid);
        else await store.writeEvents([], now.recurrenceId === "" ? (await store.eventsByUid(cal.id, now.uid)).map((e) => e.id) : [now.id]);
      }
      await outbox.update((x) => ({ ...x, theirs: x.theirs.filter((t) => t !== id) }));
    });
    changed = true;
  }

  const rows = await Promise.all(o.saves.filter((id) => !o.conflicts.includes(id)).map((id) => store.event(id).then((e) => ({ id, e }))));
  // a series before its occurrences: theirs are found among its instances there
  rows.sort((a, b) => Number((a.e?.recurrenceId ?? "") !== "") - Number((b.e?.recurrenceId ?? "") !== ""));
  for (const { id, e: row } of rows) {
    if (!host.live()) return changed;
    const cal = row ? mine(row.calendarId) : null;
    if (cal === undefined) continue;
    if (!row || !cal) {
      await host.write(async () => {
        if (!(await store.event(id)) || !cal) await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id) }));
      });
      continue;
    }
    let sending: EventRecord = row;
    let sent: E | null = null;
    for (let attempt = 0; attempt < 2 && !sent; attempt++) {
      try {
        sent = await driver.send(cal, sending, o.forced.includes(id));
      } catch (error) {
        if (error instanceof Waiting) break;
        if (error instanceof NowShared) {
          // guests added there meanwhile: the provider's copy is kept, and the event is the provider's to change (review #3)
          const there = error.there as E;
          await host.write(async () => {
            const now = await store.event(id);
            if (now) await driver.adopt(cal, there, now.uid);
            await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id), forced: x.forced.filter((s) => s !== id) }));
          });
          changed = true;
          break;
        }
        const f = driver.classify(error);
        if (f === "conflict") {
          await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id), forced: x.forced.filter((s) => s !== id), conflicts: [...new Set([...x.conflicts, id])] }));
          changed = true;
          break;
        }
        if (attempt === 0 && f === "gone" && sending.etag !== null && sending.recurrenceId === "") {
          // deleted there since it was read (an Undo of a delete that went): made again under a new identity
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
        // deleted here while it went: deleted there too
        await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id), forced: x.forced.filter((s) => s !== id), deletes: made.remoteId ? [...x.deletes, { calendarId: cal.id, remoteId: made.remoteId, etag: made.etag }] : x.deletes }));
        return;
      }
      // an event made here is named as the provider named it (its UID), the whole family with it
      let uid = now.uid;
      if (now.recurrenceId === "" && made.uid && made.uid !== now.uid) {
        uid = made.uid;
        for (const r of await store.eventsByUid(cal.id, now.uid)) await store.saveEvent({ ...inputOf(r, host.now()), uid }, "keep", r.expandedTo);
      }
      if (rowPrint(now) === print) {
        await driver.adopt(cal, answer, uid);
        await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id), forced: x.forced.filter((s) => s !== id) }));
        return;
      }
      // changed again meanwhile: linked to the provider's copy (under its version now), and sent again as it is
      const fresh = (await store.event(id))!;
      await store.saveEvent({ ...inputOf(fresh, host.now()), remoteId: made.remoteId ?? fresh.remoteId, etag: made.etag ?? fresh.etag }, "keep", fresh.expandedTo);
      await outbox.update((x) => ({ ...x, forced: x.forced.filter((s) => s !== id) }));
    });
    changed = true;
  }

  for (const d of o.deletes) {
    const cal = mine(d.calendarId);
    if (cal === undefined) continue;
    if (!host.live()) return changed;
    if (cal && (await driver.remove(cal, d))) changed = true;
    await outbox.update((x) => ({ ...x, deletes: x.deletes.filter((y) => !(y.calendarId === d.calendarId && y.remoteId === d.remoteId)) }));
  }
  return changed;
}
