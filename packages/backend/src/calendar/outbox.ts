// Plan 475 stages 2–3: the changes made here to a provider's events, waiting to reach it. A change is written to the store
// at once (it shows, offline too, with exact Undo); what it did is recorded here as which rows need sending and which of
// the provider's events need deleting, and the account's next sync sends them before it reads (remote.ts). One record per
// row: a second edit before the first went sends the row as it is then. A row the provider changed since it was read
// (a 412) waits as a conflict for the user's choice, never overwritten either way. Kept in a settings key (this device's
// own, and few: the user's own edits), so a quit or a crash loses none.

import type { EventRecord, MailStore } from "@terno/store";

const OUTBOX_KEY = "calendar.outbox";

/** An event of the provider's to delete there (its row is gone here). */
export interface RemoteDelete {
  calendarId: number;
  remoteId: string;
  etag: string | null;
  /**
   * Rows made by the same change (a move's new copy, in another calendar or account): this delete waits until each is
   * at its provider, so the event is never gone from both (Astra's Outlook review #2)
   */
  after?: number[];
}

/**
 * A new event sent before, its answer lost (it may be there), as each version went: the prints of what was sent, the
 * spans it was sent at, and the provider's own name for it (Google's insert id, Graph's transactionId). Astra's Outlook
 * review #3 and #10: a retry takes the provider's copy as the answer only when every version sent is the row as it is now.
 */
export interface Tried {
  id: number;
  prints: string[];
  key: string;
  spans: [number, number][];
}

/** A new event deleted here while what was sent of it may be there: found by its name and deleted there (review #6). */
export interface Unmade {
  calendarId: number;
  key: string;
  spans: [number, number][];
  /** the row's own sync id: the row made again (an Undo) ends this, never deleting what it's linked to again */
  syncId: string;
  /** as a delete's: a move's new copy made first */
  after?: number[];
}

export interface OutboxState {
  /** rows to send as they are now */
  saves: number[];
  deletes: RemoteDelete[];
  /** rows the provider changed since they were read: they wait for Keep mine or Use theirs */
  conflicts: number[];
  /** rows the user chose to keep over the provider's copy: sent under the provider's version as it is then */
  forced: number[];
  /** rows whose conflict the user settled with the provider's copy: read back from it, one by one (Astra's stage 2 review #9) */
  theirs: number[];
  /**
   * new events as last sent (a print of the row), so a retry of one whose answer was lost knows whether the row changed
   * since: unchanged, the provider's copy is taken as it is now, never written over (Astra's verification #3)
   */
  tried: Tried[];
  unmade: Unmade[];
}

const EMPTY: OutboxState = { saves: [], deletes: [], conflicts: [], forced: [], theirs: [], tried: [], unmade: [] };

/** What makes two versions of a row different to the provider (not how far it's expanded, nor when it was written). */
export const rowPrint = (e: EventRecord): string => JSON.stringify({ ...e, expandedTo: null, updatedAt: 0, createdAt: 0 });

/** A row's print, short (FNV-1a, 52 bits): kept for each new event sent, so it's compared, never read back. */
export function rowHash(e: EventRecord): string {
  const text = rowPrint(e);
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) h = ((h ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n) & 0xfffffffffffffn;
  return h.toString(36);
}

const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isSafeInteger(n)) : []);
const spansOf = (v: unknown): [number, number][] => (Array.isArray(v) ? v.filter((s): s is [number, number] => Array.isArray(s) && s.length === 2 && s.every((n) => Number.isFinite(n))) : []);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export class CalendarOutbox {
  private cached: OutboxState | null = null;
  /** every change in turn: two at once never read the same state and write over each other (Astra's stage 2 review #1) */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: Pick<MailStore, "settings">) {}

  async read(): Promise<OutboxState> {
    if (this.cached) return this.cached;
    const raw = ((await this.store.settings.get<Partial<OutboxState>>(OUTBOX_KEY, EMPTY)) ?? EMPTY) as Record<string, unknown>;
    const deletes = Array.isArray(raw.deletes)
      ? (raw.deletes as Partial<RemoteDelete>[]).filter((d): d is RemoteDelete => !!d && Number.isSafeInteger(d.calendarId) && typeof d.remoteId === "string" && !!d.remoteId).map((d) => ({ calendarId: d.calendarId, remoteId: d.remoteId, etag: typeof d.etag === "string" ? d.etag : null, ...(ids(d.after).length && { after: ids(d.after) }) }))
      : [];
    const tried = (Array.isArray(raw.tried) ? raw.tried : []).filter(isRecord).flatMap((t): Tried[] => {
      // (a record from before the review kept one print and no name: still a retry, its copy looked for by the row)
      const prints = Array.isArray(t.prints) ? t.prints.filter((p): p is string => typeof p === "string") : typeof t.print === "string" ? [t.print] : [];
      return Number.isSafeInteger(t.id) && prints.length ? [{ id: t.id as number, prints, key: typeof t.key === "string" ? t.key : "", spans: spansOf(t.spans) }] : [];
    });
    const unmade = (Array.isArray(raw.unmade) ? raw.unmade : []).filter(isRecord).flatMap((u): Unmade[] => (Number.isSafeInteger(u.calendarId) && typeof u.key === "string" && u.key ? [{ calendarId: u.calendarId as number, key: u.key, spans: spansOf(u.spans), syncId: typeof u.syncId === "string" ? u.syncId : "", ...(ids(u.after).length && { after: ids(u.after) }) }] : []));
    this.cached = { saves: ids(raw.saves), deletes, conflicts: ids(raw.conflicts), forced: ids(raw.forced), theirs: ids(raw.theirs), tried, unmade };
    return this.cached;
  }

  private async write(next: OutboxState): Promise<void> {
    await this.store.settings.set(OUTBOX_KEY, next);
    this.cached = next;
  }

  update(fn: (o: OutboxState) => OutboxState): Promise<void> {
    const run = this.chain.then(async () => this.write(fn(await this.read())));
    this.chain = run.catch(() => {});
    return run;
  }

  /**
   * A change to rows of provider calendars (`provider` says which calendars are): rows made or changed are to send,
   * rows gone that the provider has are to delete there. Rows never sent that are gone are simply forgotten.
   */
  async track(before: readonly EventRecord[], after: readonly EventRecord[], provider: (calendarId: number) => boolean): Promise<boolean> {
    const was = new Map(before.map((e) => [e.id, e]));
    const now = new Map(after.map((e) => [e.id, e]));
    const send = after.filter((e) => provider(e.calendarId) && (!was.has(e.id) || rowPrint(was.get(e.id)!) !== rowPrint(e))).map((e) => e.id);
    const gone = before.filter((e) => provider(e.calendarId) && !now.has(e.id));
    if (!send.length && !gone.length) return false;
    await this.update((o) => {
      const goneIds = new Set(gone.map((e) => e.id));
      // a row sent again here: the provider's copy stays (an Undo of a delete that hasn't gone yet)
      const kept = new Set(after.filter((e) => e.remoteId).map((e) => `${e.calendarId}\n${e.remoteId}`));
      // rows this change made at a provider (a move's new copy): its deletes wait for them (Astra's Outlook review #2)
      const made = send.filter((id) => !was.has(id));
      // what waited on a row moved on again waits on where it went (Astra's verification #3)
      const waitOn = (after: number[] | undefined): { after?: number[] } => {
        const next = after ? [...new Set(after.flatMap((id) => (goneIds.has(id) ? made : [id])))] : [];
        return next.length ? { after: next } : {};
      };
      const deletes = [
        ...o.deletes.filter((d) => !kept.has(`${d.calendarId}\n${d.remoteId}`)).map(({ after: a, ...d }) => ({ ...d, ...waitOn(a) })),
        ...gone.filter((e) => e.remoteId && e.etag !== null && !kept.has(`${e.calendarId}\n${e.remoteId}`)).map((e) => ({ calendarId: e.calendarId, remoteId: e.remoteId!, etag: e.etag, ...(made.length && { after: made }) })),
      ];
      // a new event deleted while what was sent of it may be there: looked for there and deleted (review #6); one made
      // again here (an Undo) is that event again, and nothing of it is deleted (verification #2)
      const back = new Set(after.map((e) => e.syncId));
      const unmade = [
        ...o.unmade.filter((u) => !back.has(u.syncId)).map(({ after: a, ...u }) => ({ ...u, ...waitOn(a) })),
        ...o.tried.filter((t) => goneIds.has(t.id) && t.key).map((t) => ({ calendarId: was.get(t.id)!.calendarId, key: t.key, spans: t.spans, syncId: was.get(t.id)!.syncId, ...(made.length && { after: made }) })),
      ];
      return {
        saves: [...new Set([...o.saves.filter((id) => !goneIds.has(id)), ...send])],
        deletes,
        // an edit again after a conflict waits for the same choice; a row gone ends it
        conflicts: o.conflicts.filter((id) => !goneIds.has(id)),
        forced: o.forced.filter((id) => !goneIds.has(id)),
        // edited again after choosing the provider's copy: the edit is what's sent now
        theirs: o.theirs.filter((id) => !goneIds.has(id) && !send.includes(id)),
        tried: o.tried.filter((t) => !goneIds.has(t.id)),
        unmade,
      };
    });
    return true;
  }

  /** Whether any of these rows, or a provider event being deleted, waits to be sent (a sync leaves them as they are). */
  async holds(rows: readonly Pick<EventRecord, "id">[], calendarId: number, remoteId: string | null): Promise<boolean> {
    const o = await this.read();
    if (rows.some((r) => o.saves.includes(r.id) || o.conflicts.includes(r.id) || o.theirs.includes(r.id))) return true;
    return remoteId !== null && o.deletes.some((d) => d.calendarId === calendarId && d.remoteId === remoteId);
  }
}
