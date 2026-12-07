import { addressKey, NOT_NEWSLETTER_NAME_MAX, NOT_NEWSLETTERS_MAX, NOT_NEWSLETTERS_OVER, type NotNewsletter } from "@terno/core";
import type { MailStore, SyncChange } from "@terno/store";
import { joinChanges, NO_SYNC, type SyncChanges } from "./sync/changes";
import { NOT_NEWSLETTER, type OnValue } from "./sync/kinds/choices-values";

/** plan 166: the senders the user said aren't newsletters, in the store's own small values (both stores), never AppSettings */
const NOT_NEWSLETTERS_KEY = "today:notNewsletters";
/** a list another window changed between the read and the write: the change is worked out again (plan 348) */
const RETRIES = 5;

/** An entry stored before entries had an id (Codex review, round 2) is named by its address: one entry a sender. */
const entries = (list: readonly NotNewsletter[]): NotNewsletter[] => list.map((e) => (e.id ? e : { ...e, id: `key:${addressKey(e.email)}` }));

export interface NotNewslettersHost {
  readonly store: MailStore;
  now(): number;
  /** the list moved: the digest's exclusions and Automated mail read it again */
  changed(): void;
  /** plan 348: each sender's entry is a synced record (`notNewsletter`) */
  sync?: SyncChanges;
}

type Outcome<R> = { value: NotNewsletter[]; result: R; on: readonly NotNewsletter[]; off: readonly NotNewsletter[] };

class Stale extends Error {}

/**
 * Plan 166 (extracted from Today for plan 348): the senders out of every digest and Automated mail. Each change is one
 * unit, with the records of the senders it put on or took off (an entry the cap dropped included) in the same unit.
 */
export class NotNewsletters {
  private readonly sync: SyncChanges;

  constructor(private readonly host: NotNewslettersHost) {
    this.sync = host.sync ?? NO_SYNC;
  }

  async read(): Promise<NotNewsletter[]> {
    return entries(await this.host.store.settings.get<NotNewsletter[]>(NOT_NEWSLETTERS_KEY, []));
  }

  /** Newest first. */
  async list(): Promise<NotNewsletter[]> {
    return [...(await this.read())].sort((a, b) => b.at - a.at);
  }

  /**
   * Senders out of every digest and Automated mail (plan 235: several at once, from the page's ticks). One unit, so two at
   * once can't lose one; one already listed adds nothing; at the cap the oldest go, and are said. `remote` (plan 348):
   * another device's, nothing pushed.
   */
  async add(p: { senders: readonly { email: string; name: string; at?: number }[] }, o: { remote?: boolean } = {}): Promise<{ added: NotNewsletter[]; evicted: NotNewsletter[] }> {
    const now = this.host.now();
    const r = await this.update(o, (stored) => {
      const value = entries(stored);
      const listed = new Set(value.map((e) => addressKey(e.email)));
      const added: NotNewsletter[] = [];
      for (const s of p.senders) {
        const key = addressKey(s.email);
        if (listed.has(key)) continue;
        listed.add(key);
        // after every other (Codex review, round 2): the list's order holds within a millisecond and through a clock set back,
        // so the cap never drops one just said
        // another device's keeps when it was set there (never ahead of now), so every device drops the same oldest (plan
        // 348's code review, G10)
        const at = o.remote && s.at !== undefined ? Math.min(s.at, now) : Math.max(now, ...value.map((e) => e.at + 1));
        const entry: NotNewsletter = { id: globalThis.crypto.randomUUID(), email: s.email.trim(), name: s.name.trim().slice(0, NOT_NEWSLETTER_NAME_MAX), at };
        value.push(entry);
        added.push(entry);
      }
      const evicted: NotNewsletter[] = [];
      // the oldest first (Undos putting entries back may have left it up to NOT_NEWSLETTERS_OVER over)
      while (value.length > NOT_NEWSLETTERS_MAX) {
        // ties: the later address goes, as the records sync keeps the earlier (sync/kinds/bounded.ts)
        const oldest = value.reduce((a, e) => (e.at < a.at || (e.at === a.at && addressKey(e.email) > addressKey(a.email)) ? e : a));
        evicted.push(oldest);
        value.splice(value.indexOf(oldest), 1);
      }
      return { value, result: { added, evicted }, on: added, off: evicted };
    });
    if (r.added.length) this.host.changed();
    return r;
  }

  /** A sender back in. With `id`, only that entry. */
  async again(p: { email: string; id?: string }, o: { remote?: boolean } = {}): Promise<{ removed: NotNewsletter | null }> {
    const key = addressKey(p.email);
    const r = await this.update(o, (stored) => {
      const list = entries(stored);
      const found = list.find((e) => addressKey(e.email) === key && (p.id === undefined || e.id === p.id)) ?? null;
      return { value: found ? list.filter((e) => e !== found) : list, result: found, on: [], off: found ? [found] : [] };
    });
    if (r) this.host.changed();
    return { removed: r };
  }

  /**
   * An Undo, whole in one unit: off what it added (only that entry, an old Undo can't take off one said again since), and
   * back what it took off or the cap dropped, as they were. A sender listed again meanwhile isn't listed twice.
   */
  async undo(p: { remove?: readonly { email: string; id: string }[]; restore: readonly NotNewsletter[] }): Promise<{ restored: number }> {
    const r = await this.update({}, (stored) => {
      const list = entries(stored);
      const off = new Set((p.remove ?? []).map((e) => e.id));
      const taken = list.filter((e) => off.has(e.id));
      let value = list.filter((e) => !off.has(e.id));
      let changed = value.length !== list.length;
      const back: NotNewsletter[] = [];
      for (const e of p.restore) {
        if (value.some((x) => addressKey(x.email) === addressKey(e.email))) continue;
        // bounded (Codex review, round 2): Undos racing other windows can't grow it past the cap by more than this, so what
        // the next addition drops always fits its own Undo
        if (value.length >= NOT_NEWSLETTERS_MAX + NOT_NEWSLETTERS_OVER) break;
        const entry = { ...e, name: e.name.slice(0, NOT_NEWSLETTER_NAME_MAX) };
        value = [...value, entry];
        back.push(entry);
        changed = true;
      }
      const backKeys = new Set(back.map((e) => addressKey(e.email)));
      return { value, result: { changed, restored: back.length }, on: back, off: taken.filter((e) => !backKeys.has(addressKey(e.email))) };
    });
    if (r.changed) this.host.changed();
    return { restored: r.restored };
  }

  /**
   * One unit of the list with its senders' records. The records are worked out before the unit (the engine reads its mirror),
   * from the list as read; the unit checks it's still that list, and if another window changed it meanwhile, starts again.
   */
  private async update<R>(o: { remote?: boolean }, fn: (stored: NotNewsletter[]) => Outcome<R>): Promise<R> {
    const { store } = this.host;
    if (o.remote) return store.settings.update<NotNewsletter[], R>(NOT_NEWSLETTERS_KEY, [], (stored) => fn(stored));
    for (let attempt = 0; ; attempt++) {
      const read = await store.settings.get<NotNewsletter[]>(NOT_NEWSLETTERS_KEY, []);
      const planned = fn(structuredClone(read));
      const sync = await this.changes(planned);
      const seen = JSON.stringify(read);
      try {
        const result = await store.settings.update<NotNewsletter[], R>(
          NOT_NEWSLETTERS_KEY,
          [],
          (stored) => {
            if (JSON.stringify(stored) !== seen) throw new Stale();
            return { value: planned.value, result: planned.result };
          },
          sync,
        );
        if (sync) this.sync.changed();
        return result;
      } catch (error) {
        if (!(error instanceof Stale) || attempt >= RETRIES) throw error;
      }
    }
  }

  private async changes(o: Outcome<unknown>): Promise<SyncChange | null> {
    const now = this.host.now();
    const rec = (e: NotNewsletter, on: boolean): Promise<SyncChange | null> => this.sync.change(NOT_NEWSLETTER, addressKey(e.email), { on, email: e.email, name: e.name, at: on ? e.at : now } satisfies OnValue);
    return joinChanges(await Promise.all([...o.on.map((e) => rec(e, true)), ...o.off.map((e) => rec(e, false))]));
  }
}
