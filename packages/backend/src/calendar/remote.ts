// Plan 475 stages 2–3: the calendars Google and Outlook keep, connected per account and brought up to date when they're
// needed. The grant is the calendar's own record (this device's, by account), never mail's status: a calendar refused or
// withdrawn leaves mail exactly as it was, and only mail's own session says an account needs signing in again.
//
// When a sync runs (plan 475 §3, the owner's answer 6), never on a timer of its own:
// - Calendar opened, a window's focus or a wake while it shows, and the backend's 40 s mail tick while it shows;
// - a conversation with a calendar part read for a connected account (an invitation, update or cancellation);
// - in the background, every ~15 minutes on the same tick, so an alert set elsewhere still fires;
// - and nothing at all while Calendar is off or no account is connected.

import type { CalendarSchedules } from "@terno/core";
import type { ProviderAction } from "./provider-actions";
import { L } from "@terno/i18n";
import { RpcError } from "@terno/core/rpc";
import type { AttendeeAnswer } from "@terno/calendar/model";
import type { Account, CalendarConnection, CalendarInfo, CalendarProviderKind } from "@terno/core";
import type { CalendarRecord, EventRecord } from "@terno/store";
import type { GoogleTokens } from "./google-api";
import type { GoogleSyncHost } from "./google-sync";
import type { CalendarOutbox } from "./outbox";

/** An invitation's answer, made in the account's own calendar (plan 475 §6.1). */
export interface RemoteAnswer {
  /** Agents check the current provider response and permission just before notifying the organizer. */
  beforeSend?(current: AttendeeAnswer | null): Promise<void>;
  /** the invitation's UID */
  uid: string;
  /** the occurrence answered, as an instant (null: the series, or a single event) */
  occurrenceMs: number | null;
  /** the account's attendee address, as the invitation names it */
  you: string;
  answer: "accepted" | "tentative" | "declined";
  /** the message it came in, as the provider names it (Outlook finds the event through it) */
  messageId: string | null;
}

/** What a provider's sync says went wrong, read the same way for every provider. */
export interface RemoteFailure {
  /**
   * refused: the calendar permission is missing; auth: the token was refused (mail's session says so); quota: wait;
   * missing: what was asked about isn't in the calendar
   */
  kind: "refused" | "auth" | "quota" | "missing" | "other";
  retryAfterMs?: number | null;
}

/** One provider's calendars: its list, then each shown calendar's events. */
export interface RemoteAdapter {
  readonly provider: CalendarProviderKind;
  /** the account kind it serves */
  readonly accountKind: Account["kind"];
  /** the scopes a refresh asks beyond mail's once the calendar is granted (Microsoft names them; Google grants all) */
  readonly refreshScopes: readonly string[];
  schedule?(tokens: GoogleTokens, command: ProviderAction, signal: AbortSignal, beforeWrite?: () => Promise<void>): Promise<CalendarSchedules>;
  /** brings the account's calendars up to date; `more`: pages left for another pass */
  sync(host: GoogleSyncHost, accountId: number, tokens: GoogleTokens, signal: AbortSignal): Promise<{ changed: boolean; more: boolean }>;
  manage?(host: GoogleSyncHost, account: Account, tokens: GoogleTokens, c: CalendarRecord, action: "create" | "delete", name: string, signal: AbortSignal, committed: () => void): Promise<boolean>;
  /** sends the changes made here that wait for this account (before its calendars are read); absent: read-only */
  push?(host: GoogleSyncHost, accountId: number, tokens: GoogleTokens, outbox: CalendarOutbox, signal: AbortSignal): Promise<boolean>;
  /** answers an invitation in the account's own calendar (plan 475 §6.1); absent: its invitations aren't answered here */
  answer?(host: GoogleSyncHost, accountId: number, tokens: GoogleTokens, a: RemoteAnswer, signal: AbortSignal): Promise<void>;
  failure(error: unknown): RemoteFailure;
}

export interface RemoteHost extends Omit<GoogleSyncHost, "live" | "held" | "dropMirrors" | "keepAside"> {
  /** calendars gone at the provider removed here, what hadn't reached it kept (inside `write`) */
  dropMirrors(going: readonly CalendarRecord[], accountId: number): Promise<number>;
  /** a change the provider can't take kept as a Terno event (inside `write`) */
  keepAside(rows: readonly EventRecord[], accountId: number): Promise<void>;
  /** the changes made here waiting to reach the providers */
  readonly outbox: CalendarOutbox;
  /** Settings → Calendar's switch */
  enabled(): Promise<boolean>;
  accounts(): Promise<Account[]>;
  /** the account's tokens, lent by its mail provider; null: it has none now (removed, signed out, the demo) */
  tokens(accountId: number): Promise<GoogleTokens | null>;
  /** the calendars changed: the windows hear it */
  changed(): Promise<void>;
  /** worth reading while Calendar isn't showing: a change waits to be sent, or an alert may come (Astra's stage 2 review #12) */
  background(accountId: number): Promise<boolean>;
  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void;
}

/** An invitation's answer that didn't reach the account's calendar, by what went wrong. */
export class RemoteAnswerError extends Error {
  constructor(readonly kind: RemoteFailure["kind"]) {
    super(`calendar answer: ${kind}`);
  }
}

const GRANTS_KEY = "calendar.grants";
interface GrantRecord {
  state: "granted" | "refused";
  at: number;
}

/** A sync not asked for by the user waits this long after the last (the tick while Calendar shows comes every 40 s). */
const QUIET_MS = 30_000;
/** Background checks: every this many of the mail tick's 40 s (about 15 minutes). */
const BACKGROUND_TICKS = 22;
/** Passes one sync runs at most when a calendar has more pages than one pass reads. */
const PASSES_MAX = 5;
/** A quota refusal with no Retry-After waits this long. */
const QUOTA_WAIT_MS = 5 * 60_000;

export class RemoteCalendars {
  private grants: Map<number, GrantRecord> | null = null;
  private loading: Promise<Map<number, GrantRecord>> | null = null;
  private readonly running = new Map<number, Promise<void>>();
  /** asked again while one ran: once more when it ends */
  private readonly again = new Set<number>();
  private readonly checked = new Map<number, { at: number; tenant?: "consumers" | "organizations" }>();
  private readonly trouble = new Map<number, "quota" | "failed">();
  private readonly coolUntil = new Map<number, number>();
  /** the windows showing Calendar now (their client ids) */
  private readonly showing = new Set<string>();
  private ticks = 0;
  /** bumped when Calendar goes off or the backend stops: a sync reading then writes nothing more */
  private generation = 0;
  private abort = new AbortController();
  /** each account's reads and writes in flight: a disconnect stops them, a token being fetched included (verification #9) */
  private readonly inFlight = new Map<number, Set<AbortController>>();

  constructor(private readonly host: RemoteHost, private readonly adapters: readonly RemoteAdapter[]) {}

  private adapterFor(account: Pick<Account, "kind">): RemoteAdapter | undefined {
    return this.adapters.find((a) => a.accountKind === account.kind);
  }

  // ───────────────────────────── grants ─────────────────────────────

  /** The grants, read once (they're few: one per connected account). */
  async load(): Promise<Map<number, GrantRecord>> {
    if (this.grants) return this.grants;
    this.loading ??= (async () => {
      const raw = (await this.host.store.settings.get<Record<string, unknown>>(GRANTS_KEY, {})) ?? {};
      const grants = new Map<number, GrantRecord>();
      for (const [id, v] of Object.entries(raw)) {
        const g = v as Partial<GrantRecord> | null;
        // a value this build doesn't know reads as no grant (plan 267): connecting again writes a known one
        if (g && (g.state === "granted" || g.state === "refused") && typeof g.at === "number" && /^\d+$/.test(id)) grants.set(Number(id), { state: g.state, at: g.at });
      }
      this.grants = grants;
      return grants;
    })();
    return this.loading;
  }

  /** What the account's calendar grant is now (read synchronously by a refresh: null before the grants are loaded). */
  grantOf(accountId: number): "granted" | "refused" | null {
    return this.grants?.get(accountId)?.state ?? null;
  }

  async setGrant(accountId: number, state: "granted" | "refused" | null): Promise<void> {
    const grants = await this.load();
    if (state === null) grants.delete(accountId);
    else grants.set(accountId, { state, at: this.host.now() });
    if (state !== "granted") {
      this.checked.delete(accountId);
      this.trouble.delete(accountId);
      this.coolUntil.delete(accountId);
      for (const c of this.inFlight.get(accountId) ?? []) c.abort();
    }
    await this.host.store.settings.set(GRANTS_KEY, Object.fromEntries([...grants].map(([id, g]) => [String(id), g])));
  }

  /** The scopes a refresh of this account's session asks beyond mail's (Microsoft's: the calendar once it's granted). */
  refreshScopes(account: Pick<Account, "id" | "kind">): readonly string[] {
    return this.grantOf(account.id) === "granted" ? (this.adapterFor(account)?.refreshScopes ?? []) : [];
  }

  /**
   * A refresh's grant, as the token endpoint named it (Microsoft's): a calendar granted here that the grant no longer
   * holds is refused now, so it isn't asked for again at every refresh. Mail is untouched either way.
   */
  observeGranted(account: Pick<Account, "id" | "kind">, scopes: readonly string[]): void {
    const wanted = this.adapterFor(account)?.refreshScopes ?? [];
    if (!wanted.length || this.grantOf(account.id) !== "granted") return;
    const have = new Set(scopes.map((s) => s.toLowerCase().replace(/^https:\/\/graph\.microsoft\.com\//, "")));
    if (wanted.every((s) => have.has(s.toLowerCase()))) return;
    void this.refused(account.id).catch(() => {});
  }

  private async refused(accountId: number): Promise<void> {
    await this.setGrant(accountId, "refused");
    await this.host.changed();
  }

  /** Whether a provider calendar's events can be changed here: its provider sends changes, and its account is connected. */
  canWrite(c: { source: string; accountId: number | null }): boolean {
    if (c.accountId === null || this.grantOf(c.accountId) !== "granted") return false;
    const provider = c.source === "graph" ? "outlook" : c.source;
    return this.adapters.some((a) => a.provider === provider && a.push !== undefined);
  }

  canManage(c: CalendarRecord, account: Account): boolean {
    return c.source === "graph" && !!c.remoteId && c.accountId === account.id && !account.syncState.authRequired &&
      this.checked.has(account.id) && this.canWrite(c) && !!this.adapterFor(account)?.manage;
  }

  async manage(c: CalendarRecord, action: "create" | "delete", name: string): Promise<boolean> {
    const id = c.accountId!;
    const flight = this.signalFor(id);
    const signal = AbortSignal.any([flight.signal, AbortSignal.timeout(90_000)]);
    let stop!: () => void;
    const stopped = new Promise<never>((_, reject) => {
      stop = () => reject(new RpcError("TIMEOUT", L("calendar.manage.failure")));
    });
    signal.addEventListener("abort", stop, { once: true });
    try {
      while (this.running.has(id)) await Promise.race([this.running.get(id), stopped]);
      if ((this.coolUntil.get(id) ?? 0) > this.host.now()) throw new RpcError("FORBIDDEN", L("calendar.manage.wait"));
      const work = this.manageNow(id, c, action, name, signal);
      this.trackRun(id, work.then(() => {}, () => {}));
      return await Promise.race([work, stopped]);
    } finally {
      signal.removeEventListener("abort", stop);
      flight.done();
    }
  }

  private async manageNow(id: number, c: CalendarRecord, action: "create" | "delete", name: string, signal: AbortSignal): Promise<boolean> {
    const generation = this.generation;
    const live = () => generation === this.generation && !signal.aborted && this.grantOf(id) === "granted";
    const account = (await this.host.accounts()).find((a) => a.id === id);
    const adapter = account && this.adapterFor(account);
    const current = await this.host.store.calendar.calendar(c.id);
    const tokens = await this.host.tokens(id);
    if (!account || !adapter?.manage || !tokens || !current || current.syncId !== c.syncId || !this.canManage(current, account) ||
        !(await this.host.enabled()) || !live()) throw new RpcError("FORBIDDEN", L("calendar.refused.readonly"));
    let committed = false;
    try {
      return await adapter.manage(this.hostFor(live), account, tokens, current, action, name, signal, () => { committed = true; });
    } catch (error) {
      const failure = adapter.failure(error);
      if (failure.kind === "quota") this.coolUntil.set(id, this.host.now() + (failure.retryAfterMs ?? QUOTA_WAIT_MS));
      if (committed) return false;
      // A refusal on one calendar says nothing about the account's grant.
      if (failure.kind === "quota") throw new RpcError("FORBIDDEN", L("calendar.manage.wait"));
      throw new RpcError("FORBIDDEN", L(failure.kind === "refused" ? "calendar.refused.readonly" : "calendar.manage.failure"));
    }
  }

  /** A cached owner role alone cannot authorize a sharing shortcut after a disconnect. */
  sharing(c: CalendarRecord, account: Account): CalendarInfo["sharing"] {
    const check = this.checked.get(account.id);
    if (!check || account.syncState.authRequired || !this.canWrite(c) || c.access !== "owner" || c.sync.canShare !== true) return;
    if (c.source === "google" && c.remoteId) return { provider: "google", calendarId: c.remoteId };
    if (c.source === "graph" && check.tenant) return { provider: "outlook", tenant: check.tenant };
  }

  /** An invitation to this account is answered in its calendar from here: it's connected, and its provider takes answers. */
  async canAnswer(accountId: number): Promise<boolean> {
    if ((await this.load()).get(accountId)?.state !== "granted") return false;
    const account = (await this.host.accounts()).find((a) => a.id === accountId);
    return !!account && this.adapterFor(account)?.answer !== undefined;
  }

  /**
   * Answers an invitation in the account's calendar (its copy here takes the answer), then reads the account. A refusal
   * there is the calendar's grant, never mail's status; every failure is thrown as a `RemoteAnswerError`.
   */
  async schedule(calendar: CalendarRecord, command: ProviderAction, beforeWrite?: () => Promise<void>): Promise<CalendarSchedules> {
    const id = calendar.accountId;
    if (id === null || (await this.load()).get(id)?.state !== "granted") throw new RpcError("FORBIDDEN", L("calendar.scheduleUnavailable"));
    const { signal, done } = this.signalFor(id);
    let writing = false;
    try {
      const account = (await this.host.accounts()).find((a) => a.id === id);
      const adapter = account && this.adapterFor(account);
      const tokens = await this.host.tokens(id);
      const current = await this.host.store.calendar.calendar(calendar.id);
      if (!adapter?.schedule || !tokens || current?.syncId !== calendar.syncId || signal.aborted ||
        this.grantOf(id) !== "granted" || !(await this.host.enabled())) throw new RpcError("FORBIDDEN", L("calendar.scheduleUnavailable"));
      const result = await adapter.schedule(tokens, command, signal, async () => {
        await beforeWrite?.();
        writing = true;
      });
      if (command.kind === "organize") void this.sync(id, true);
      return result;
    } catch (error) {
      if (error instanceof RpcError) throw error;
      throw new RpcError("FORBIDDEN", L(writing ? "calendar.scheduleUncertain" : "calendar.scheduleUnavailable"));
    } finally { done(); }
  }

  async answer(accountId: number, a: RemoteAnswer): Promise<void> {
    const { signal, done } = this.signalFor(accountId);
    try {
      await this.answerWith(accountId, a, signal);
    } finally {
      done();
    }
  }

  private async answerWith(accountId: number, a: RemoteAnswer, signal: AbortSignal): Promise<void> {
    const generation = this.generation;
    const live = () => generation === this.generation && !signal.aborted && this.grantOf(accountId) === "granted";
    const account = (await this.host.accounts()).find((x) => x.id === accountId);
    const adapter = account && this.adapterFor(account);
    if (!(await this.host.enabled()) || !adapter?.answer || !(await this.canAnswer(accountId))) throw new RemoteAnswerError("refused");
    const tokens = await this.host.tokens(accountId);
    if (!tokens) throw new RemoteAnswerError("auth");
    try {
      await adapter.answer(this.hostFor(live), accountId, tokens, a, signal);
    } catch (error) {
      if (error instanceof RpcError) throw error;
      // disconnected (or Calendar turned off) while it went: stopped, as refused
      if (!live()) throw new RemoteAnswerError("refused");
      const f = adapter.failure(error);
      this.host.log("warn", "calendar answer failed", { provider: adapter.provider, kind: f.kind });
      if (f.kind === "refused") await this.refused(accountId);
      throw new RemoteAnswerError(f.kind);
    }
    await this.host.changed();
    void this.sync(accountId, true);
  }

  /** A signal for one account's work: aborted when Calendar goes off, or the account's grant goes. */
  private signalFor(accountId: number): { signal: AbortSignal; done: () => void } {
    const own = new AbortController();
    let set = this.inFlight.get(accountId);
    if (!set) this.inFlight.set(accountId, (set = new Set()));
    set.add(own);
    return {
      signal: AbortSignal.any([this.abort.signal, own.signal]),
      done: () => {
        set.delete(own);
        if (!set.size) this.inFlight.delete(accountId);
      },
    };
  }

  private hostFor(live: () => boolean): GoogleSyncHost {
    const outbox = this.host.outbox;
    return { store: this.host.store, now: () => this.host.now(), uuid: () => this.host.uuid(), yieldTurn: () => this.host.yieldTurn(), write: (fn) => this.host.write(fn), live, held: (rows, calendarId, remoteId) => outbox.holds(rows, calendarId, remoteId), dropMirrors: (going, accountId) => this.host.dropMirrors(going, accountId), keepAside: (rows, accountId) => this.host.keepAside(rows, accountId) };
  }

  /** Each Google and Outlook account's connection, for Settings and the Calendar surface. */
  async connections(accounts?: readonly Account[]): Promise<CalendarConnection[]> {
    const grants = await this.load();
    return (accounts ?? await this.host.accounts()).flatMap((a): CalendarConnection[] => {
      const adapter = this.adapterFor(a);
      if (!adapter) return [];
      return [{ accountId: a.id, provider: adapter.provider, grant: grants.get(a.id)?.state ?? "none", trouble: this.trouble.get(a.id) ?? null, checkedAt: this.checked.get(a.id)?.at ?? null }];
    });
  }

  /** Accounts came or went: a removed account's grant goes with it (its calendars went with the account). */
  async accountsChanged(): Promise<void> {
    const grants = await this.load();
    const ids = new Set((await this.host.accounts()).map((a) => a.id));
    const gone = [...grants.keys()].filter((id) => !ids.has(id));
    for (const id of gone) await this.setGrant(id, null);
  }

  // ───────────────────────────── when ─────────────────────────────

  /** A window shows Calendar (or stopped showing it): it's brought up to date now, and on each tick while it shows. */
  show(clientId: string, showing: boolean): void {
    if (!showing) return void this.showing.delete(clientId);
    const first = !this.showing.has(clientId);
    this.showing.add(clientId);
    if (first) this.refresh(false);
  }

  /** A window went away: it shows nothing any more. */
  forget(clientId: string): void {
    this.showing.delete(clientId);
  }

  /** A window came to the front, or the Mac woke: brought up to date if Calendar shows. */
  front(): void {
    if (this.showing.size) this.refresh(false);
  }

  /** The backend's 40 s tick: while Calendar shows, every time; otherwise about every 15 minutes. */
  tick(): void {
    this.ticks++;
    if (this.showing.size) this.refresh(false);
    else if (this.ticks % BACKGROUND_TICKS === 0) this.refresh(false, true);
  }

  /** A conversation with a calendar part was read for this account: its calendars now (an invitation changed them). */
  kick(accountId: number): void {
    if (this.grantOf(accountId) === "granted") this.sync(accountId, true);
  }

  /**
   * Every connected account (`force`: the user asked, so the quiet wait doesn't apply; `background`: nobody is looking,
   * so only an account with a change to send or an alert to come).
   */
  refresh(force: boolean, background = false): void {
    void (async () => {
      if (!(await this.host.enabled())) return;
      const grants = await this.load();
      for (const [id, g] of grants) if (g.state === "granted" && (!background || (await this.host.background(id)))) this.sync(id, force);
    })().catch((error: unknown) => this.host.log("warn", "calendar refresh failed", error instanceof Error ? error.message : error));
  }

  /** Calendar went off, or the backend stops: whatever is reading stops, and writes nothing more. */
  off(): void {
    this.generation++;
    this.abort.abort();
    this.abort = new AbortController();
    this.again.clear();
  }

  // ───────────────────────────── sync ─────────────────────────────

  /** One account's calendars, one sync at a time (asked again while one runs: once more after it). */
  sync(accountId: number, force: boolean): Promise<void> {
    const now = this.host.now();
    const running = this.running.get(accountId);
    if (running) {
      if (force) this.again.add(accountId);
      return running;
    }
    if ((this.coolUntil.get(accountId) ?? 0) > now) return Promise.resolve();
    if (!force && now - (this.checked.get(accountId)?.at ?? -Infinity) < QUIET_MS) return Promise.resolve();
    return this.trackRun(accountId, this.syncNow(accountId));
  }

  private trackRun(accountId: number, work: Promise<void>): Promise<void> {
    const run = work.finally(() => {
      this.running.delete(accountId);
      if (this.again.delete(accountId)) void this.sync(accountId, true);
    });
    this.running.set(accountId, run);
    return run;
  }

  private async syncNow(accountId: number): Promise<void> {
    const { signal, done } = this.signalFor(accountId);
    try {
      await this.syncWith(accountId, signal);
    } finally {
      done();
    }
  }

  private async syncWith(accountId: number, signal: AbortSignal): Promise<void> {
    const generation = this.generation;
    // disconnected or refused meanwhile: nothing more is written for it
    const live = () => generation === this.generation && !signal.aborted && this.grantOf(accountId) === "granted";
    if (!(await this.host.enabled()) || (await this.load()).get(accountId)?.state !== "granted") return;
    const account = (await this.host.accounts()).find((a) => a.id === accountId);
    const adapter = account && this.adapterFor(account);
    if (!adapter) return;
    const tokens = await this.host.tokens(accountId);
    if (!tokens || !live()) return;
    const outbox = this.host.outbox;
    const host = this.hostFor(live);
    let changed = false;
    try {
      // what was changed here goes first: the read that follows then brings Google's answer, never an older copy
      if (adapter.push) changed = await adapter.push(host, accountId, tokens, outbox, signal);
      for (let pass = 0; pass < PASSES_MAX && live(); pass++) {
        const r = await adapter.sync(host, accountId, tokens, signal);
        changed ||= r.changed;
        if (!r.more) break;
        await this.host.yieldTurn();
      }
      if (!live()) return;
      const previous = this.checked.get(accountId);
      const tenant = adapter.provider === "outlook"
        ? previous?.tenant ?? (await this.host.store.accounts.config<{ tenant?: unknown }>(accountId))?.config.tenant
        : undefined;
      if (!live()) return;
      if (!previous || previous.tenant !== tenant) changed = true;
      this.checked.set(accountId, { at: this.host.now(), ...(tenant === "consumers" || tenant === "organizations" ? { tenant } : {}) });
      // trouble cleared is a change the windows show
      if (this.trouble.delete(accountId)) changed = true;
    } catch (error) {
      if (!live()) return;
      const f = adapter.failure(error);
      // only the kind and status are said: an error's text may carry a calendar's or event's name
      this.host.log("warn", "calendar sync failed", { provider: adapter.provider, kind: f.kind });
      switch (f.kind) {
      case "refused":
        await this.refused(accountId);
        return;
      case "quota":
        this.coolUntil.set(accountId, this.host.now() + (f.retryAfterMs ?? QUOTA_WAIT_MS));
        this.trouble.set(accountId, "quota");
        break;
      case "auth":
        this.checked.delete(accountId);
        break;
      default:
        this.trouble.set(accountId, "failed");
      }
      changed = true;
    }
    if (changed && live()) await this.host.changed();
  }
}

