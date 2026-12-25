import type { AutocompleteSource, ContactBatch } from "../autocomplete-source";
import type { Platform } from "../platform";
import { RevisionError, sameRevision, type Revision } from "../search";
import { SliceClock } from "../instant/slices";
import { ContactIndex, DESKTOP_CONTACT_CAPS, type ContactCaps, type ContactHit, type LookupPeopleOptions, type OwnAddress, type PeopleLookup, type SuggestOptions } from "./contacts";
import { namesSender } from "./senders";

const MiB = 1024 * 1024;
/** plan 161: the phrases one sentence may ask about (each one exact-token lookup) */
export const SENDER_PHRASES = 4;
/** plan 161: senders read for one phrase's token, at most (a common first name's range is cut here, not the event loop) */
export const SENDER_SCAN = 2000;

/** The contact index, transient copies included (a snapshot, a merge, a compaction). */
export const DESKTOP_AUTOCOMPLETE_PEAK = 160 * MiB;
export const WEB_AUTOCOMPLETE_PEAK = 96 * MiB;

export type AutocompleteEvent = "built" | "restored" | "snapshot" | "evicted" | "rebuild" | "disabled";

export interface AutocompleteOptions {
  source: AutocompleteSource;
  platform: Pick<Platform, "yield" | "files">;
  contactCaps?: ContactCaps;
  peakBytes?: number;
  /** budget of one background slice */
  sliceMs?: number;
  /** quiet time after a commit before catching up, so a burst applies together */
  settleMs?: number;
  /** the longest catching up waits for writes to settle */
  maxLagMs?: number;
  /** a snapshot after this many applied messages, or this long after the first unsaved one */
  snapshotEvery?: { changes: number; ms: number };
  now?: () => number;
  /** counts and durations only: never an address, a name or text */
  onEvent?: (event: AutocompleteEvent, fields: { model: "contacts"; count?: number; durationMs?: number; bytes?: number; errorClass?: string }) => void;
}

export interface AutocompleteReport {
  state: "cold" | "restoring" | "building" | "catching-up" | "ready" | "disabled" | "closed";
  contacts: { size: number; bytes: number; revision: Revision | null; build?: { ms: number; messages: number }; restore?: { ms: number; bytes: number } };
  snapshots: number;
  rebuilds: number;
  /** the longest stretch between two yields, in the background work so far */
  longestSliceMs: number;
}

/** plan 316: "phrases" was plan 18's ghost text model; its snapshot from an earlier version is only ever deleted */
type Model = "contacts" | "phrases";

/**
 * Keeps the contact index current with the store's change log, off the
 * interactive path and only once warmed (a draft opened, a recipient field
 * focused): restores the snapshot or builds in time slices, replays committed batches after commit (a gap or another epoch:
 * rebuild), enforces the memory caps, writes snapshots and then rests with
 * nothing scheduled. Lookups are synchronous reads of whatever is current.
 */
export class Autocomplete {
  private contacts: ContactIndex | null = null;
  private loop: Promise<void> | null = null;
  private stopped = false;
  private wakeUp: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending = false;
  private settling = false;
  private resting = false;
  private dirtyAt = 0;
  private firstDirtyAt = 0;
  private unsavedSince = 0;
  private retrySnapshotAt = 0;
  private failures = 0;
  private own: OwnAddress[] = [];
  private resetWaiters: (() => void)[] | null = null;
  /** a snapshot turned out unreachable by the log: this session builds */
  private noRestore = false;
  private readyWaiters: (() => void)[] = [];
  /** plan 316: deleting an earlier version's ghost text snapshot, started at the first warm; idle, reset and close wait for it */
  private legacy: Promise<void> | null = null;
  private readonly clock: SliceClock;
  private readonly contactCaps: ContactCaps;
  private readonly peak: number;
  private readonly now: () => number;
  readonly report: AutocompleteReport;

  constructor(private readonly o: AutocompleteOptions) {
    this.contactCaps = o.contactCaps ?? DESKTOP_CONTACT_CAPS;
    this.peak = o.peakBytes ?? DESKTOP_AUTOCOMPLETE_PEAK;
    this.now = o.now ?? (() => Date.now());
    this.clock = new SliceClock({ yield: () => o.platform.yield(), sliceMs: o.sliceMs ?? 4 });
    this.report = { state: "cold", contacts: { size: 0, bytes: 0, revision: null }, snapshots: 0, rebuilds: 0, longestSliceMs: 0 };
  }

  get warmed(): boolean {
    return this.loop !== null;
  }

  /** Starts the background work (once); resolves when recipient suggestions can answer (or it gave up). */
  warm(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.loop ??= this.o.platform.yield().then(() => this.run());
    if (this.contacts || this.report.state === "disabled") return Promise.resolve();
    return new Promise((r) => this.readyWaiters.push(r));
  }

  /** A write committed: catch up once writes settle (nothing before the first warm). */
  notify(): void {
    if (this.stopped || !this.loop) return;
    const now = this.now();
    this.pending = true;
    this.dirtyAt = now;
    if (!this.firstDirtyAt) this.firstDirtyAt = now;
    if (!this.settling) this.wake();
  }

  /** The user's own addresses (the accounts'), with the names they send under. */
  setOwn(addresses: readonly OwnAddress[]): void {
    this.own = [...addresses];
    this.contacts?.setOwn(this.own);
  }

  suggestRecipients(query: string, o: SuggestOptions = {}): { items: ContactHit[]; ready: boolean } {
    const c = this.contacts;
    if (!c) return { items: [], ready: false };
    return { items: c.suggest(query, o), ready: true };
  }

  /** Plan 281: the index won't come this session (it failed and was turned off, or the service stopped). */
  get gaveUp(): boolean {
    return this.report.state === "disabled" || this.report.state === "closed";
  }

  /** Plan 281: People's reads of the index (null while it's cold: never "nobody"). */
  peopleIndex(): Pick<ContactIndex, "people" | "written" | "person" | "lastWith" | "spam" | "ownEmails" | "scoreVersion"> | null {
    return this.contacts;
  }

  /** Plan 133 §5.1: `cold` is never "no such person". */
  resolveExact(token: string, o: { accountId?: number; limit?: number; excludeAccounts?: readonly number[] } = {}): { state: "ready" | "cold"; hits: ContactHit[] } {
    const c = this.contacts;
    return c ? { state: "ready", hits: c.resolveExact(token, o) } : { state: "cold", hits: [] };
  }

  /** Plan 446: everyone a span names, and typo suggestions when nobody is (`ContactIndex.lookupPeople`); `cold` is never "nobody". */
  lookupPeople(span: string, o: LookupPeopleOptions = {}): { state: "ready" | "cold" } & PeopleLookup {
    const c = this.contacts;
    return c ? { state: "ready", ...c.lookupPeople(span, o) } : { state: "cold", exact: [], suggested: [], complete: false };
  }

  /**
   * Plan 161: which of these phrases (each up to a few words, after "from" or "de" in a sentence) name someone mail you
   * received was from, as their words that do ("Morning Brew" of "Morning Brew team"). Exact tokens, in memory, each
   * phrase's walk bounded and a turn of the event loop between them; `cold` names nobody.
   */
  async sendersNamed(phrases: readonly string[]): Promise<{ state: "ready" | "cold"; named: string[] }> {
    if (!this.contacts) return { state: "cold", named: [] };
    const named: string[] = [];
    for (const [i, phrase] of phrases.slice(0, SENDER_PHRASES).entries()) {
      if (i) await new Promise((r) => setTimeout(r, 0));
      const c = this.contacts;
      if (!c) return { state: "cold", named: [] };
      const said = phrase.trim().split(/\s+/).filter(Boolean);
      if (!said.length) continue;
      const n = c.bestSender(said[0]!, (h) => namesSender(phrase, h), { scan: SENDER_SCAN, enough: said.length });
      if (n > 0) named.push(said.slice(0, n).join(" "));
    }
    return { state: "ready", named };
  }

  /**
   * The best few people for each first letter and digit: a recipient field
   * shows them the moment a first letter is typed, before its lookup answers.
   * A letter at a time, yielding between (cold, each is a range scan).
   */
  async initials(o: SuggestOptions = {}): Promise<Record<string, ContactHit[]>> {
    const out: Record<string, ContactHit[]> = {};
    if (!this.contacts) return out;
    for (const ch of "abcdefghijklmnopqrstuvwxyz0123456789") {
      const c = this.contacts;
      if (!c) break;
      const hits = c.suggest(ch, { ...o, limit: o.limit ?? 6 });
      if (hits.length) out[ch] = hits;
      await this.o.platform.yield();
    }
    return out;
  }

  /** Drops the index and its snapshot (an account was removed); a warm session rebuilds. */
  async reset(): Promise<void> {
    await this.legacy;
    if (!this.loop || this.stopped || this.report.state === "disabled") {
      this.contacts = null;
      await this.removeFile("contacts");
      // plan 316: an earlier version's ghost text model held what that account's mail taught it
      await this.removeFile("phrases");
      return;
    }
    await new Promise<void>((r) => {
      (this.resetWaiters ??= []).push(r);
      this.wake();
    });
  }

  /** Stops background work and persists what changed since the last snapshot. */
  async close(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.wake();
    await this.loop?.catch(() => {});
    await this.legacy;
    try {
      await this.persist(true);
    } catch {
      // a cache: the next start rebuilds
    }
    this.contacts = null;
    this.update("closed");
    this.settleReady();
    for (const w of this.resetWaiters ?? []) w();
    this.resetWaiters = null;
  }

  /** Tests and perf gates: resolves once everything is current and nothing is left to do. */
  async idle(timeoutMs = 300_000): Promise<void> {
    const deadline = this.now() + timeoutMs;
    await this.legacy;
    for (;;) {
      if (this.report.state === "disabled" || this.report.state === "closed") return;
      if (this.resting && !this.pending && this.contacts) {
        const head = await this.o.source.head();
        if (sameRevision(this.contacts.revision, head)) return;
        this.pending = true;
        this.wake();
      }
      if (this.now() > deadline) throw new Error(`autocomplete didn't come to rest (${this.report.state})`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  private settleReady(): void {
    const w = this.readyWaiters;
    this.readyWaiters = [];
    for (const r of w) r();
  }

  private update(state: AutocompleteReport["state"]): void {
    if (this.report.state === "disabled" && state !== "closed") return;
    this.report.state = state;
    const c = this.contacts;
    Object.assign(this.report.contacts, { size: c?.size ?? 0, bytes: c?.allocatedBytes() ?? 0, revision: c?.revision ?? null });
    this.report.longestSliceMs = this.clock.longestMs;
  }

  private wake(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const w = this.wakeUp;
    this.wakeUp = null;
    w?.();
  }

  private sleep(ms: number | null): Promise<void> {
    if (this.stopped || this.resetWaiters) return Promise.resolve();
    return new Promise((resolve) => {
      this.wakeUp = resolve;
      if (ms !== null) this.timer = setTimeout(() => this.wake(), Math.max(0, ms));
    });
  }

  private path(model: Model): string | null {
    const base = this.o.source.snapshotBase;
    return base && this.o.platform.files ? `${base}.${model}` : null;
  }

  private identity(model: Model): string {
    return `${this.o.source.identity}|${model}`;
  }

  private async removeFile(model: Model): Promise<void> {
    const path = this.path(model);
    if (path) await this.o.platform.files!.remove(path).catch(() => {});
  }

  private event(event: AutocompleteEvent, fields: Parameters<NonNullable<AutocompleteOptions["onEvent"]>>[1]): void {
    try {
      this.o.onEvent?.(event, fields);
    } catch {
      // diagnostics never break the feature
    }
  }

  private async run(): Promise<void> {
    // plan 316: an earlier version's ghost text model, never read again (beside the work: recipients don't wait for it)
    this.legacy = this.removeFile("phrases");
    while (!this.stopped) {
      try {
        if (this.resetWaiters) {
          const waiters = this.resetWaiters;
          this.contacts = null;
          await this.removeFile("contacts");
          this.resetWaiters = null;
          for (const w of waiters) w();
          continue;
        }
        if (!this.contacts) {
          const c = (await this.restoreContacts()) ?? (await this.buildContacts());
          if (this.stopped || this.resetWaiters) continue;
          if (!c) return;
          c.setOwn(this.own);
          this.contacts = c;
          this.unsavedSince ||= this.now();
          this.update("ready");
          this.settleReady();
          continue;
        }
        // writes are still arriving (a sync): catch up once they settle
        if (this.pending && (await this.settle())) continue;
        if (await this.catchUp()) {
          this.failures = 0;
          this.update("ready");
          continue;
        }
        const c = this.contacts;
        if (c.overCaps()) {
          const evicted = await c.enforceCaps(this.clock);
          // a compaction holds a copy of the arrays and segment beside the originals
          if (this.peakAllows(c.allocatedBytes() * 0.6)) await c.compact(this.clock);
          this.event("evicted", { model: "contacts", count: evicted });
          continue;
        }
        if (c.needsMerge() && this.peakAllows(c.allocatedBytes() * 0.5)) {
          await c.merge(this.clock);
          continue;
        }
        if (this.snapshotDue()) {
          try {
            await this.persist(false);
          } catch {
            // a cache that can't be written (disk full) is retried later; the index stays
            this.retrySnapshotAt = this.now() + this.snapshotEvery().ms;
          }
          continue;
        }
        if (this.pending) continue;
        const unsaved = this.unsaved() > 0 && this.canSnapshot();
        const until = unsaved ? Math.max(this.unsavedSince + this.snapshotEvery().ms, this.retrySnapshotAt) - this.now() : null;
        this.resting = true;
        this.update("ready");
        await this.sleep(until);
        this.resting = false;
        this.clock.restart();
      } catch (error) {
        if (this.stopped) return;
        this.resting = false;
        const errorClass = error instanceof Error ? error.name : "Error";
        // the log no longer reaches the index (pruned, another database): it rebuilds, never from that snapshot again
        this.contacts = null;
        if (error instanceof RevisionError) {
          this.noRestore = true;
          await this.removeFile("contacts");
        }
        this.report.rebuilds++;
        this.event("rebuild", { model: "contacts", errorClass });
        if (!(error instanceof RevisionError) && ++this.failures > 3) {
          this.update("disabled");
          this.report.state = "disabled";
          this.event("disabled", { model: "contacts", errorClass });
          this.settleReady();
          if (this.resetWaiters) {
            const waiters = this.resetWaiters;
            this.resetWaiters = null;
            await this.removeFile("contacts");
            await this.removeFile("phrases");
            for (const w of waiters) w();
          }
          return;
        }
      }
    }
  }

  /** Sleeps toward the moment writes have been quiet for settleMs (or lagged maxLagMs); false once it has come. */
  private async settle(): Promise<boolean> {
    const due = Math.min(this.dirtyAt + (this.o.settleMs ?? 50), this.firstDirtyAt + (this.o.maxLagMs ?? 2000));
    const wait = due - this.now();
    if (wait > 0) {
      this.settling = true;
      await this.sleep(wait);
      this.settling = false;
      this.clock.restart();
      return true;
    }
    this.pending = false;
    this.firstDirtyAt = 0;
    return false;
  }

  /** Applies committed batches up to the head; true if it applied anything. */
  private async catchUp(): Promise<boolean> {
    const head = await this.o.source.head();
    const c = this.contacts!;
    if (sameRevision(c.revision, head)) return false;
    this.update("catching-up");
    await this.catchUpModel(c, head);
    return true;
  }

  private async catchUpModel(c: ContactIndex, head: Revision): Promise<void> {
    const at = c.revision!;
    const batches = await this.o.source.changes(at, head, 16);
    if (batches.length === 0 && head.epoch === at.epoch && head.seq > at.seq) throw new RevisionError("gap", "the log served nothing");
    for (const b of batches) {
      if (this.stopped || this.resetWaiters) return;
      await this.applyContacts(c, b);
      c.revision = b.to;
      // a large catch-up (a sync while it was asleep) must not grow the sorted delta without bound
      if (c.needsMerge()) await c.merge(this.clock);
      await this.clock.tick();
    }
  }

  /** One commit's headers, in slices: a commit can carry thousands of new people (a sync while asleep). */
  private async applyContacts(c: ContactIndex, b: ContactBatch): Promise<void> {
    if (b.messages.length && !this.unsaved()) this.unsavedSince = this.now();
    for (let i = 0; i < b.messages.length; i++) {
      c.add(b.messages[i]!);
      if ((i & 63) === 63) {
        // the caps hold and the sorted delta stays small while it applies (each within the peak)
        if (c.overCaps()) {
          await c.enforceCaps(this.clock);
          if (this.peakAllows(c.allocatedBytes() * 0.6)) await c.compact(this.clock);
        }
        if (c.needsMerge() && this.peakAllows(c.allocatedBytes() * 0.5)) await c.merge(this.clock);
        await this.clock.tick();
      }
    }
    for (const id of b.removed) c.forget(id);
    if (b.spamSenders.length) c.markSpam(b.spamSenders);
    if (c.overCaps()) {
      await c.enforceCaps(this.clock);
      if (this.peakAllows(c.allocatedBytes() * 0.6)) await c.compact(this.clock);
    }
  }

  private async restoreContacts(): Promise<ContactIndex | null> {
    if (this.noRestore) return null;
    const bytes = await this.read("contacts");
    if (!bytes) return null;
    const started = performance.now();
    const c = new ContactIndex({ caps: this.contactCaps, now: this.now });
    if (!(await c.restore(bytes, this.identity("contacts"), this.clock)) || !(await this.usable(c.revision!))) return null;
    this.report.contacts.restore = { ms: performance.now() - started, bytes: bytes.length };
    this.event("restored", { model: "contacts", count: c.size, bytes: bytes.length, durationMs: Math.round(performance.now() - started) });
    return c;
  }

  private async read(model: Model): Promise<Uint8Array | null> {
    const path = this.path(model);
    if (!path) return null;
    this.update("restoring");
    try {
      const bytes = await this.o.platform.files!.read(path);
      // larger than this model could ever write: not ours, or damaged
      if (bytes && bytes.length > this.snapshotCap()) return null;
      return bytes;
    } catch {
      return null;
    }
  }

  /** A restored model's revision belongs to this database, isn't ahead of it, and the log still reaches it. */
  private async usable(at: Revision): Promise<boolean> {
    const head = await this.o.source.head();
    if (at.epoch !== head.epoch || at.seq > head.seq) return false;
    if (at.seq === head.seq) return true;
    try {
      await this.o.source.changes(at, head, 1);
      return true;
    } catch (error) {
      if (error instanceof RevisionError) return false;
      throw error;
    }
  }

  private async buildContacts(): Promise<ContactIndex | null> {
    this.update("building");
    const started = performance.now();
    const lease = await this.o.source.beginBuild();
    try {
      const c = new ContactIndex({ caps: this.contactCaps, now: this.now });
      c.beginBuild(lease.from);
      let messages = 0;
      for await (const page of lease.messages()) {
        if (this.stopped || this.resetWaiters) return null;
        // reading the page was a slice of its own
        await this.clock.pause();
        for (let i = 0; i < page.length; i++) {
          c.add(page[i]!);
          if ((i & 63) === 63) await this.clock.tick();
        }
        messages += page.length;
        // past the peak while collecting: stop adding people, keep counting the ones known
        if (c.allocatedBytes() > this.contactCaps.maxBytes * 1.5) c.freeze();
      }
      await c.finishBuild(this.clock);
      // what was written during the scan comes through the log from the lease (seen messages are skipped)
      while (!sameRevision(c.revision, await this.o.source.head())) {
        if (this.stopped || this.resetWaiters) return null;
        await this.catchUpModel(c, await this.o.source.head());
      }
      if (c.overCaps()) {
        await c.enforceCaps(this.clock);
        await c.compact(this.clock);
      }
      c.thaw();
      const ms = performance.now() - started;
      this.report.contacts.build = { ms, messages };
      this.event("built", { model: "contacts", count: c.size, durationMs: Math.round(ms) });
      // the next start restores instead of building
      c.changes = Math.max(c.changes, 1);
      this.unsavedSince = this.now() - this.snapshotEvery().ms;
      return c;
    } finally {
      await lease.release();
    }
  }

  private snapshotEvery(): { changes: number; ms: number } {
    return this.o.snapshotEvery ?? { changes: 2000, ms: 5 * 60_000 };
  }

  private snapshotCap(): number {
    return Math.max(this.contactCaps.maxBytes, 16 * MiB);
  }

  private canSnapshot(): boolean {
    return !!this.o.source.snapshotBase && !!this.o.platform.files;
  }

  private unsaved(): number {
    return this.contacts?.changes ?? 0;
  }

  private snapshotDue(): boolean {
    if (!this.canSnapshot() || this.unsaved() === 0 || this.now() < this.retrySnapshotAt) return false;
    const every = this.snapshotEvery();
    return this.unsaved() >= every.changes || this.now() - this.unsavedSince >= every.ms;
  }

  /** The index, plus `transient` bytes of copies (a snapshot, a merge, a compaction), fits under the peak. */
  private peakAllows(transient: number): boolean {
    return (this.contacts?.allocatedBytes() ?? 0) + transient <= this.peak;
  }

  private async persist(all: boolean): Promise<void> {
    const files = this.o.platform.files;
    if (!files || !this.canSnapshot()) return;
    void all;
    const m = this.contacts;
    if (m?.revision && m.changes !== 0) {
      // the sections and the packed file: about what the index holds, together
      if (!this.peakAllows(m.allocatedBytes())) m.changes = 0;
      else {
        const started = performance.now();
        const bytes = await m.snapshot(this.identity("contacts"), this.clock);
        if (bytes.length > this.snapshotCap()) await this.removeFile("contacts");
        else {
          await files.replace(this.path("contacts")!, bytes);
          this.report.snapshots++;
          this.event("snapshot", { model: "contacts", bytes: bytes.length, durationMs: Math.round(performance.now() - started) });
        }
      }
    }
    this.unsavedSince = this.now();
  }
}
