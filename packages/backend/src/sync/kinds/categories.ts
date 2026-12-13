import { CATEGORY_COLORS, filterRuleSchema, forwardAddresses, type ForwardHomeState, type ForwardRuleSyncState, type Address, type Category, type CategoryColor, type CategoryForward, type CategoryPatch, type Condition, type Filter, type FilterAction, type FilterRule, type FilterSave, type FilterState } from "@terno/core";
import type { MailStore, SyncChange, SyncRecord } from "@terno/store";
import { normalizeAddress } from "@terno/sync";
import { joinChanges, recording, type ChangeSink, type RecordEdit } from "../changes";
import { DEVICE_KIND, InvalidRecord, readDeviceRecord, type FirstJoinContext, type KindAdapter, type LocalValue, type RemoteChange } from "../kinds";

/**
 * Plan 321 §2–§4: categories, their order, filters, the senders kept out of a category and which devices approved a
 * forward, on every device (the `categories` family: seeded in one atomic push, merged once at a device's first join, by
 * name). One record per category and per filter, whole (`cat`, `filter`, keyed by `sync_id`), one for the order
 * (`catOrder`), one per kept sender (`kept`), one per forward rule and mail account address a device holding it approved
 * (`fwd.allowed`).
 *
 * - **Local changes** go through `recorded`: the category, filter, forward and kept-sender commands every caller uses,
 *   each writing its records in its own store unit (while this Mac doesn't sync, Devices notes them for the engine).
 * - **Another device's** apply through the same store commands in remote mode. A filter whose account, folder or category
 *   isn't on this device isn't kept here; it waits in the mirror, listed with why (`inactive`), and is applied when it
 *   resolves (an account added, a category arrived, the next pull).
 * - **Names** merge once, at a device's first join: a category of this Mac's named like one of the account's (case and
 *   spaces aside) takes the account's `sync_id` before anything is pushed, and the account's values; filters merge by
 *   name and rule. After that, same-named categories are two.
 */

export const CATEGORIES_FAMILY = "categories";
export const CAT_KIND = "cat";
export const ORDER_KIND = "catOrder";
export const FILTER_KIND = "filter";
export const KEPT_KIND = "kept";
export const ALLOWED_KIND = "fwd.allowed";
const ORDER_KEY = "order";

/** §7: what an account holds at most */
export const CATEGORIES_MAX = 500;
export const FILTERS_MAX = 1_000;
/** §7: a forward list past this doesn't sync (plan 116 allows 256 KB of addresses); the dialog says so */
export const FORWARD_SYNC_MAX_CHARS = 64 * 1024;

/** why a synced filter isn't active on this device (i18n keys, en and es) */
export const INACTIVE_ACCOUNT = "filters.inactive.account";
export const INACTIVE_FOLDER = "filters.inactive.folder";
export const INACTIVE_CATEGORY = "filters.inactive.categoryDeleted";
export const INACTIVE_PENDING = "filters.inactive.pending";
export type InactiveReason = typeof INACTIVE_ACCOUNT | typeof INACTIVE_FOLDER | typeof INACTIVE_CATEGORY | typeof INACTIVE_PENDING;

// ───────────────────────────── values ─────────────────────────────

/** a category's forward as it travels: its addresses, on or off, and since when; `local`: too large to sync, each device keeps its own */
export type ForwardValue = { addresses: Address[]; enabled: boolean; since: number | null } | { local: true } | null;

export interface CatValue {
  name: string;
  color: CategoryColor;
  autoApply: boolean;
  showInInbox: boolean;
  aiNote: string | null;
  forward: ForwardValue;
}

export type PortableCondition = Exclude<Condition, { field: "account" }> | { field: "account"; op: "is"; value: string; negate?: boolean };
export type PortableAction = Exclude<FilterAction, { type: "addCategory" } | { type: "moveToFolder" }> | { type: "addCategory"; category: string } | { type: "moveToFolder"; account: string; folder: string };
/** a rule as every device reads it: accounts by address, categories by `sync_id`, a folder by its account's address and key */
export interface PortableRule {
  match: "all" | "any";
  conditions: PortableCondition[];
  actions: PortableAction[];
}

export interface FilterValue {
  name: string;
  enabled: boolean;
  source: Filter["source"];
  auto: boolean;
  learnedKey: string | null;
  forwardPaused: boolean;
  /** when its forward was last turned on (null: none) */
  since: number | null;
  rule: PortableRule;
}

export interface KeptValue {
  kept: boolean;
  at: number;
}

export interface AllowedValue {
  /** what was approved: the recipients, and a filter's conditions */
  hash: string;
  at: number;
  /** the device that approved it (its install id; Devices names it) */
  by?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
/** names compared at a first join: case and surrounding spaces aside (§4) */
export const nameKey = (name: string): string => name.trim().toLocaleLowerCase();

function readAddresses(raw: unknown): Address[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Address[] = [];
  for (const a of raw) {
    if (!isObj(a) || typeof a.email !== "string") return null;
    out.push({ name: typeof a.name === "string" ? a.name : "", email: a.email });
  }
  return out;
}

export function readCat(raw: unknown): CatValue | null {
  if (!isObj(raw) || typeof raw.name !== "string" || !raw.name.trim() || typeof raw.autoApply !== "boolean" || typeof raw.showInInbox !== "boolean") return null;
  if (!(CATEGORY_COLORS as readonly string[]).includes(raw.color as string)) return null;
  let forward: ForwardValue = null;
  if (isObj(raw.forward)) {
    if (raw.forward.local === true) forward = { local: true };
    else {
      const addresses = readAddresses(raw.forward.addresses);
      if (!addresses || typeof raw.forward.enabled !== "boolean") return null;
      forward = { addresses, enabled: raw.forward.enabled, since: time(raw.forward.since) ? raw.forward.since : null };
    }
  } else if (raw.forward !== null && raw.forward !== undefined) return null;
  return { name: raw.name.trim().slice(0, 200), color: raw.color as CategoryColor, autoApply: raw.autoApply, showInInbox: raw.showInInbox, aiNote: typeof raw.aiNote === "string" && raw.aiNote.trim() ? raw.aiNote : null, forward };
}

export function readFilterValue(raw: unknown): FilterValue | null {
  if (!isObj(raw) || typeof raw.name !== "string" || typeof raw.enabled !== "boolean" || typeof raw.auto !== "boolean" || !isObj(raw.rule)) return null;
  if (raw.source !== "manual" && raw.source !== "ai" && raw.source !== "learned") return null;
  const rule = raw.rule as Partial<PortableRule>;
  if ((rule.match !== "all" && rule.match !== "any") || !Array.isArray(rule.conditions) || !Array.isArray(rule.actions)) return null;
  return { name: raw.name, enabled: raw.enabled, source: raw.source, auto: raw.auto, learnedKey: typeof raw.learnedKey === "string" ? raw.learnedKey : null, forwardPaused: raw.forwardPaused === true, since: time(raw.since) ? raw.since : null, rule: rule as PortableRule };
}

const readKept = (raw: unknown): KeptValue | null => (isObj(raw) && typeof raw.kept === "boolean" && time(raw.at) ? { kept: raw.kept, at: raw.at } : null);

/** a deterministic digest of what a forward's approval covers (compared on devices only; records are sealed) */
export function approvalHash(value: unknown): string {
  const text = JSON.stringify(value);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

/** a forward's addresses as compared (lowercased, in order) */
const recipientsOf = (list: readonly Address[]) => forwardAddresses(list).map((a) => a.email.toLowerCase());

export const keptKey = (catSyncId: string, sender: string): string => `${catSyncId}\u0001${sender}`;

/**
 * Plan 321 §5 (the code review's A2): the accounts whose mail a filter's rule can match. Under "all", those every
 * account condition allows; under "any", every account once another condition could match, else those an account
 * condition allows. A home is gated, elected and approved for exactly these.
 */
export function ruleAccounts(rule: Pick<FilterRule, "match" | "conditions">, accounts: readonly number[]): number[] {
  const conditions = rule.conditions.filter((c): c is Extract<Condition, { field: "account" }> => c.field === "account");
  const allows = (id: number) => (c: (typeof conditions)[number]) => (c.value === id) !== Boolean(c.negate);
  if (rule.match === "all") return accounts.filter((id) => conditions.every(allows(id)));
  if (conditions.length < rule.conditions.length) return [...accounts];
  return accounts.filter((id) => conditions.some(allows(id)));
}

/** where the rules a device holding an account hasn't approved are kept, for while no engine runs (G1) */
const UNAPPROVED_SCOPE = "~device";
const UNAPPROVED_KEY = "forwardUnapproved";
type Unapproved = { kind: "category" | "filter"; id: number; accountId: number };
/**
 * Plan 426: the approvals made on this Mac (a save here, "Turn it on here", a take-over), never synced. A synced
 * approval names only who says they approved, and any member can write one: it drives another device's question and
 * its "turned on from" line, and plans nothing.
 */
const HERE_SCOPE = "~device";
const HERE_PREFIX = "fwd.here:";
/** set once what this Mac planned before plan 426 was kept as approved here */
const HERE_MIGRATED = "fwd.here.migrated";
/** an approval made here: the rule by its id on this Mac (a save while no engine runs has no name yet) */
const hereKey = (rule: { kind: "category" | "filter"; id: number }, address: string): string => `${rule.kind}:${rule.id}\u0001${normalizeAddress(address)}`;
export const allowedKey = (rule: { kind: "category" | "filter"; syncId: string }, address: string): string => `${rule.kind}:${rule.syncId}\u0001${normalizeAddress(address)}`;

// ───────────────────────────── the module ─────────────────────────────

export interface CategoriesSyncHost {
  store: MailStore;
  /** Devices: the records engine while this Mac syncs, and a note of what changed while none runs */
  sink(): ChangeSink;
  uuid(): string;
  now(): number;
  /** the categories changed by another device's records: the windows, the lists and counts */
  categoriesChanged(): Promise<void>;
  /** a category another device deleted is gone here (the categorizer forgets it) */
  categoryDropped(id: number): void;
  /** the filters changed by another device's records (forwards' rules, Put away) */
  rulesChanged(): Promise<void>;
  /** a category arrived: thread records waiting for it apply now */
  categoryArrived(syncId: string): void;
  /** §5: an address's forward home as this Mac knows it (the homes') */
  home?(address: string): { self: boolean; installId: string | null; released: boolean } | null;
  /** `home` as kept, read first (plan 426's migration runs before anything else read it) */
  homeKept?(address: string): Promise<{ self: boolean; installId: string | null; released: boolean } | null>;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** what the records name a category or filter by, on this Mac */
interface Names {
  categories: Category[];
  bySync: Map<string, Category>;
  syncOf: Map<number, string>;
}

/** one inactive synced filter, for Settings → Filters */
export interface InactiveFilter {
  syncId: string;
  name: string;
  reason: InactiveReason;
}

export class CategoriesSync {
  /** categories another device deleted in this run (the page's mirror rows are written after its slice applies) */
  private readonly gone = new Set<string>();

  constructor(private readonly host: CategoriesSyncHost) {}

  private get store() {
    return this.host.store;
  }

  /** every category and filter has its `sync_id` (the background fill's, done here at once when a record needs it) */
  async ensureNames(): Promise<void> {
    for (let i = 0; i < 20; i++) if (!(await this.store.categories.fillSyncIds(500)).more) return;
  }

  private async names(): Promise<Names> {
    let categories = await this.store.categories.list();
    if (categories.some((c) => !c.syncId)) {
      await this.ensureNames();
      categories = await this.store.categories.list();
    }
    return { categories, bySync: new Map(categories.map((c) => [c.syncId!, c])), syncOf: new Map(categories.map((c) => [c.id, c.syncId!])) };
  }

  /** names only while a command's records go somewhere (Decision 7: one device works none out) */
  private async recordedNames(): Promise<Names | null> {
    return this.recording() ? this.names() : null;
  }

  private recording(): boolean {
    return recording(this.host.sink());
  }

  private async accounts() {
    return this.store.accounts.list();
  }

  /** a local command's records, for its own unit; null while this Mac doesn't sync (noted for later) or nothing changed */
  private async record(edits: readonly RecordEdit[]): Promise<SyncChange | null> {
    if (!edits.length) return null;
    const sink = this.host.sink();
    const engine = sink.records();
    if (!engine) {
      sink.unrecorded?.(edits);
      return null;
    }
    const parts: (SyncChange | null)[] = [];
    for (const e of edits) parts.push(await engine.change(e.kind, e.key, "deleted" in e ? { deleted: true } : { value: e.value }));
    return joinChanges(parts);
  }

  private written(change: SyncChange | null): void {
    if (change) this.host.sink().records()?.changed();
  }

  // ───────────────────────────── values of this Mac's ─────────────────────────────

  catValue(c: Pick<Category, "name" | "color" | "autoApply" | "showInInbox" | "aiNote" | "forward">): CatValue {
    return { name: c.name, color: c.color, autoApply: c.autoApply, showInInbox: c.showInInbox, aiNote: c.aiNote?.trim() || null, forward: forwardValue(c.forward) };
  }

  /** a rule as every device reads it; null when it names something that has no name everywhere (an account gone meanwhile) */
  async portable(rule: FilterRule, names?: Names): Promise<PortableRule | null> {
    const n = names ?? (await this.names());
    const accounts = new Map((await this.accounts()).map((a) => [a.id, normalizeAddress(a.email)]));
    const conditions: PortableCondition[] = [];
    for (const c of rule.conditions) {
      if (c.field !== "account") conditions.push(c);
      else {
        const address = accounts.get(c.value);
        if (!address) return null;
        conditions.push({ field: "account", op: "is", value: address, ...(c.negate !== undefined && { negate: c.negate }) });
      }
    }
    const actions: PortableAction[] = [];
    for (const a of rule.actions) {
      if (a.type === "addCategory") {
        const sync = n.syncOf.get(a.categoryId);
        if (!sync) return null;
        actions.push({ type: "addCategory", category: sync });
      } else if (a.type === "moveToFolder") {
        const address = accounts.get(a.accountId);
        if (!address) return null;
        actions.push({ type: "moveToFolder", account: address, folder: a.folder });
      } else actions.push(a);
    }
    return { match: rule.match, conditions, actions };
  }

  /** A portable rule on this Mac: its local rule, or why it can't be active here. */
  async resolve(rule: PortableRule, names?: Names): Promise<{ rule: FilterRule } | { reason: InactiveReason }> {
    const n = names ?? (await this.names());
    const accounts = await this.accounts();
    const accountOf = (address: string) => accounts.find((a) => normalizeAddress(a.email) === normalizeAddress(address)) ?? null;
    const conditions: Condition[] = [];
    for (const c of rule.conditions) {
      if (!isObj(c)) throw new InvalidRecord();
      if (c.field !== "account") conditions.push(c);
      else {
        const account = typeof c.value === "string" ? accountOf(c.value) : null;
        if (!account) return { reason: INACTIVE_ACCOUNT };
        conditions.push({ field: "account", op: "is", value: account.id, ...(c.negate !== undefined && { negate: c.negate }) });
      }
    }
    const actions: FilterAction[] = [];
    let folders: Awaited<ReturnType<MailStore["folders"]["list"]>> | null = null;
    for (const a of rule.actions) {
      if (!isObj(a)) throw new InvalidRecord();
      if (a.type === "addCategory") {
        const c = typeof a.category === "string" ? n.bySync.get(a.category) : undefined;
        if (!c) {
          // a category deleted (its tombstone here) drops its action; one not here yet waits for it
          if (typeof a.category === "string" && (await this.tombstoned(a.category))) continue;
          return { reason: INACTIVE_PENDING };
        }
        actions.push({ type: "addCategory", categoryId: c.id });
      } else if (a.type === "moveToFolder") {
        const account = typeof a.account === "string" ? accountOf(a.account) : null;
        if (!account) return { reason: INACTIVE_ACCOUNT };
        folders ??= await this.store.folders.list();
        if (!folders.some((f) => f.accountId === account.id && f.key === a.folder)) return { reason: INACTIVE_FOLDER };
        actions.push({ type: "moveToFolder", accountId: account.id, folder: a.folder as string });
      } else actions.push(a as FilterAction);
    }
    if (!actions.length) return { reason: INACTIVE_CATEGORY };
    const checked = filterRuleSchema.safeParse({ match: rule.match, conditions, actions });
    if (!checked.success) throw new InvalidRecord();
    return { rule: checked.data };
  }

  private async tombstoned(syncId: string): Promise<boolean> {
    if (this.gone.has(syncId)) return true;
    const r = await this.host.sink().records()?.current(CAT_KIND, syncId);
    return !!r?.deleted;
  }

  /** a filter's value as saved: `since` as the store will set it (plan 116's rule, store's nextFilterState) */
  private async filterValue(f: Pick<FilterSave, "name" | "enabled" | "source" | "rule" | "auto" | "learnedKey" | "forwardPaused">, prev: Filter | null, names?: Names): Promise<FilterValue | null> {
    const rule = await this.portable(f.rule, names);
    if (!rule) return null;
    const action = f.rule.actions.find((a) => a.type === "forward");
    let since: number | null = null;
    if (action?.type === "forward") {
      const prevAction = prev?.rule.actions.find((a) => a.type === "forward");
      const sameTo = prevAction?.type === "forward" && recipientsOf(prevAction.to).join("\n") === recipientsOf(action.to).join("\n");
      since = prev && sameTo && !prev.forwardPaused && prev.forwardSince !== undefined && (prev.enabled || !f.enabled) ? prev.forwardSince : this.host.now();
    }
    // an import's forward comes in paused everywhere (G5): no device forwards it until a person turns it on
    return { name: f.name, enabled: f.enabled, source: f.source, auto: f.auto ?? prev?.auto ?? false, learnedKey: f.learnedKey ?? prev?.learnedKey ?? null, forwardPaused: f.forwardPaused === true, since, rule };
  }

  private filterValueOf(f: Filter, rule: PortableRule): FilterValue {
    return { name: f.name, enabled: f.enabled, source: f.source, auto: f.auto, learnedKey: f.learnedKey ?? null, forwardPaused: f.forwardPaused === true, since: f.forwardSince ?? null, rule };
  }

  /** this Mac approves a rule's forward for every account it holds (only a device holding an account approves for it) */
  /** the approval records of a rule for the accounts this Mac holds (`only`: those it approved the rule for here, plan 426) */
  private async approvals(rule: { kind: "category" | "filter"; syncId: string }, hash: string | null, only?: ReadonlySet<string>): Promise<RecordEdit[]> {
    if (hash === null) return [];
    const at = this.host.now();
    const by = this.host.sink().records()?.installId;
    const accounts = (await this.accounts()).filter((a) => !only || only.has(normalizeAddress(a.email)));
    return accounts.map((a) => ({ kind: ALLOWED_KIND, key: allowedKey(rule, a.email), value: { hash, at, ...(by && { by }) } satisfies AllowedValue }));
  }

  /** what a category's forward approval covers (null: it forwards nothing that syncs) */
  categoryHash(forward: CategoryForward | ForwardValue | undefined | null): string | null {
    if (!forward || "local" in forward || !forward.enabled) return null;
    return approvalHash({ to: recipientsOf(forward.addresses) });
  }

  /** what a filter's forward approval covers: its recipients and its conditions */
  filterHash(rule: PortableRule): string | null {
    const action = rule.actions.find((a) => a.type === "forward");
    return action?.type === "forward" ? approvalHash({ to: recipientsOf(action.to), conditions: rule.conditions, match: rule.match }) : null;
  }

  // ───────────────────────────── local commands (recorded) ─────────────────────────────

  /**
   * The commands every caller changes categories, filters, forwards and kept senders through: each records its change in
   * its own store unit. Reads pass through to the store.
   */
  readonly recorded = {
    categories: {
      create: async (name: string, color: CategoryColor, options: { showInInbox?: boolean } = {}): Promise<Category> => {
        const syncId = this.host.uuid();
        const value = this.catValue({ name, color, autoApply: true, showInInbox: options.showInInbox !== false });
        // §2: a new category is appended to the order by its maker
        const n = await this.recordedNames();
        const change = n
          ? await this.record([
              { kind: CAT_KIND, key: syncId, value },
              { kind: ORDER_KIND, key: ORDER_KEY, value: { ids: [...n.categories.map((c) => c.syncId!), syncId] } },
            ])
          : null;
        const c = await this.store.categories.create(name, color, { ...options, syncId }, change);
        this.written(change);
        return c;
      },
      update: async (id: number, patch: CategoryPatch): Promise<Category | null> => {
        const current = (await this.recordedNames())?.categories.find((c) => c.id === id);
        const next = current && { ...current, ...patch, aiNote: patch.aiNote === undefined ? current.aiNote : patch.aiNote?.trim() || undefined };
        // a position alone is the order's record
        const touches = Object.keys(patch).some((k) => k !== "position");
        const change = next && touches ? await this.record([{ kind: CAT_KIND, key: current!.syncId!, value: this.catValue(next) }]) : null;
        const c = await this.store.categories.update(id, patch, change);
        this.written(change);
        return c;
      },
      reorder: async (ids: readonly number[]): Promise<Category[]> => {
        const n = await this.recordedNames();
        const current = n?.categories.map((c) => c.id) ?? [];
        const order = [...new Set(ids.filter((id) => current.includes(id))), ...current.filter((id) => !ids.includes(id))];
        const change = n ? await this.record([{ kind: ORDER_KIND, key: ORDER_KEY, value: { ids: order.map((id) => n.syncOf.get(id)!) } }]) : null;
        const list = await this.store.categories.reorder(ids, change);
        this.written(change);
        return list;
      },
      delete: async (id: number): Promise<void> => {
        const n = await this.recordedNames();
        const sync = n?.syncOf.get(id);
        const change = sync
          ? await this.record([
              { kind: CAT_KIND, key: sync, deleted: true },
              { kind: ORDER_KIND, key: ORDER_KEY, value: { ids: n!.categories.filter((c) => c.id !== id).map((c) => c.syncId!) } },
            ])
          : null;
        await this.store.categories.delete(id, change);
        this.written(change);
      },
    },
    forwards: {
      setCategory: async (categoryId: number, forward: CategoryForward | null, now: number) => {
        const current = (await this.recordedNames())?.categories.find((c) => c.id === categoryId);
        let change: SyncChange | null = null;
        if (current) {
          const next = nextForward(current.forward, forward, now);
          const value = this.catValue({ ...current, forward: next ?? undefined });
          const rule = { kind: "category" as const, syncId: current.syncId! };
          change = await this.record([{ kind: CAT_KIND, key: current.syncId!, value }, ...(await this.approvals(rule, this.categoryHash(value.forward)))]);
        }
        const r = await this.store.forwards.setCategory(categoryId, forward, now, change);
        this.written(change);
        // plan 426: saved here, it's approved here, as it is now
        if (r) await this.approveHere({ kind: "category", id: categoryId });
        return r;
      },
    },
    filters: {
      // names first: they fill any `sync_id` still missing
      save: async (f: FilterSave, now: number): Promise<Filter> => this.saveFilter(f, now, await this.recordedNames()),
      /** several, each in its own unit, the names read once (an import's slice: they're what costs) */
      saveAll: async (fs: readonly FilterSave[], now: number): Promise<Filter[]> => {
        const n = fs.length ? await this.recordedNames() : null;
        const saved: Filter[] = [];
        for (const f of fs) saved.push(await this.saveFilter(f, now, n));
        return saved;
      },
      delete: async (id: number, expect?: FilterState): Promise<void> => {
        const f = this.recording() ? await this.store.filters.get(id) : null;
        if (f && !f.syncId) await this.ensureNames();
        const sync = f ? (await this.store.filters.get(id))?.syncId : undefined;
        const change = sync ? await this.record([{ kind: FILTER_KIND, key: sync, deleted: true }]) : null;
        await this.store.filters.delete(id, expect, change);
        this.written(change);
      },
    },
    putAway: {
      keep: async (p: { categoryId: number; sender: string; threadId: number | null; now: number }) => {
        const sync = (await this.recordedNames())?.syncOf.get(p.categoryId);
        const change = sync ? await this.record([{ kind: KEPT_KIND, key: keptKey(sync, p.sender), value: { kept: true, at: p.now } satisfies KeptValue }]) : null;
        const r = await this.store.putAway.keep(p, change);
        this.written(r.added ? change : null);
        return r;
      },
      unkeep: async (p: Parameters<MailStore["putAway"]["unkeep"]>[0]) => {
        const sync = (await this.recordedNames())?.syncOf.get(p.categoryId);
        const change = sync && p.added ? await this.record([{ kind: KEPT_KIND, key: keptKey(sync, p.sender), value: { kept: false, at: this.host.now() } satisfies KeptValue }]) : null;
        await this.store.putAway.unkeep(p, change);
        this.written(change);
      },
      removeKept: async (categoryId: number, sender: string) => {
        const sync = (await this.recordedNames())?.syncOf.get(categoryId);
        const change = sync ? await this.record([{ kind: KEPT_KIND, key: keptKey(sync, sender), value: { kept: false, at: this.host.now() } satisfies KeptValue }]) : null;
        const removed = await this.store.putAway.removeKept(categoryId, sender, change);
        this.written(removed ? change : null);
        return removed;
      },
    },
  };

  private async saveFilter(f: FilterSave, now: number, n: Names | null): Promise<Filter> {
    const prev = f.id === undefined || !n ? null : await this.store.filters.get(f.id);
    const before = f.id === undefined ? null : await this.localHash({ kind: "filter", id: f.id });
    const syncId = prev?.syncId ?? f.syncId ?? this.host.uuid();
    const value = n ? await this.filterValue(f, prev, n) : null;
    const edits: RecordEdit[] = value ? [{ kind: FILTER_KIND, key: syncId, value }, ...(await this.approvals({ kind: "filter", syncId }, value.enabled && !value.forwardPaused ? this.filterHash(value.rule) : null, await this.covered(f.rule)))] : [];
    const change = await this.record(edits);
    const saved = await this.store.filters.save(f.id === undefined ? { ...f, syncId } : f, now, change);
    this.written(change);
    // plan 426: a save that changes what it forwards (or to whom, or on which mail) is the person's approval here; one
    // that leaves it as it was (a rename, a folder follow-up, SimilarFilters) approves nothing another device sent
    const rule = { kind: "filter" as const, id: saved.id };
    if ((await this.localHash(rule)) !== before) await this.approveHere(rule);
    return saved;
  }

  /** the store's filters with their writes recorded (SimilarFilters, folder follow-ups, imports) */
  recordedFilters(): Pick<MailStore, "filters"> {
    const writes: Partial<MailStore["filters"]> = { save: (f, now) => this.recorded.filters.save(f, now), delete: (id, expect) => this.recorded.filters.delete(id, expect) };
    // the store's own reads, whatever shape it has (the backend's store may wrap its repos)
    const filters = this.store.filters;
    return { filters: new Proxy(filters, { get: (target, prop, receiver) => (prop in writes ? writes[prop as keyof typeof writes] : Reflect.get(target, prop, receiver)) }) };
  }

  // ───────────────────────────── forwards: who approved ─────────────────────────────

  /** a rule's name in the records and what its forward approval covers now (no name or nothing forwarded: null hash) */
  private async ruleHash(rule: { kind: "category" | "filter"; id: number }, n?: Names): Promise<{ syncId: string | undefined; hash: string | null }> {
    const names = n ?? (await this.names());
    if (rule.kind === "category") {
      const c = names.categories.find((x) => x.id === rule.id);
      return { syncId: c?.syncId, hash: this.categoryHash(c?.forward) };
    }
    const f = await this.store.filters.get(rule.id);
    const portable = f ? await this.portable(f.rule, names) : null;
    return { syncId: f?.syncId, hash: portable ? this.filterHash(portable) : null };
  }

  /**
   * §5, plan 426: whether a rule's forward may be planned for an account here: this Mac approved exactly these recipients
   * (and a filter's conditions) itself. True while this Mac doesn't sync (plan 116 as today) or for a rule with no name.
   */
  async allowed(rule: { kind: "category" | "filter"; id: number }, accountAddress: string): Promise<boolean> {
    if (!this.host.sink().records()) return true;
    const syncId = rule.kind === "category" ? (await this.names()).syncOf.get(rule.id) : (await this.store.filters.get(rule.id))?.syncId;
    if (!syncId) return true;
    const hash = await this.localHash(rule);
    return hash !== null && (await this.hereApprovals()).get(hereKey(rule, accountAddress)) === hash;
  }

  /** a synced approval of the rule as it is now, for the account: another device says it approved it (or this one did) */
  private async elsewhere(rule: { kind: "category" | "filter"; syncId: string }, hash: string, accountAddress: string): Promise<Partial<AllowedValue> | null> {
    const engine = this.host.sink().records();
    const r = engine ? await engine.current(ALLOWED_KIND, allowedKey(rule, accountAddress)) : null;
    if (!r || r.deleted) return null;
    const v = parse(r.value) as Partial<AllowedValue> | null;
    return v?.hash === hash ? v : null;
  }

  /** "Turn it on here": this Mac (holding the account) approves the rule's forward as it is now */
  async approve(rule: { kind: "category" | "filter"; id: number }): Promise<boolean> {
    const { syncId, hash } = await this.ruleHash(rule);
    if (!syncId || hash === null) return false;
    await this.approveHere(rule);
    const change = await this.record(await this.approvals({ kind: rule.kind, syncId }, hash, await this.approvedHereFor(rule)));
    if (!change) return false;
    await this.store.syncRecords.writeLocal(change);
    this.written(change);
    return true;
  }

  /**
   * Plan 426: what taking an account's forwarding over here carries on: its rules another device approved for it, as
   * they are now, that this Mac hasn't approved itself. The take-over notice names them, with their recipients, since
   * an approval another device wrote proves nothing; taking it over is the person's approval of those.
   */
  async carried(accountId: number): Promise<{ rule: { kind: "category" | "filter"; id: number }; name: string; to: Address[] }[]> {
    const account = (await this.accounts()).find((a) => a.id === accountId);
    if (!account || !this.host.sink().records()) return [];
    const n = await this.names();
    const here = await this.hereApprovals();
    const out: { rule: { kind: "category" | "filter"; id: number }; name: string; to: Address[] }[] = [];
    for (const { rule, local, scope } of await this.forwardRuleViews()) {
      // (a filter only for other accounts carries nothing of this one's mail)
      if ((scope && !scope.has(accountId)) || here.get(hereKey(rule, account.email)) === local) continue;
      const { syncId, hash } = await this.ruleHash(rule, n);
      if (!syncId || hash === null || !(await this.elsewhere({ kind: rule.kind, syncId }, hash, account.email))) continue;
      const shown = await this.shownForward(rule, n);
      if (shown) out.push({ rule, ...shown });
    }
    return out;
  }

  /** Plan 426: the person took an account's forwarding over on this Mac: what the notice named is approved here (the take's own scans plan it). */
  async approveTaken(accountId: number): Promise<void> {
    const account = (await this.accounts()).find((a) => a.id === accountId);
    if (!account) return;
    for (const c of await this.carried(accountId)) await this.approveHere(c.rule, [account.email]);
  }

  /** a forward rule's name and recipients, as the take-over notice shows them */
  private async shownForward(rule: { kind: "category" | "filter"; id: number }, n: Names): Promise<{ name: string; to: Address[] } | null> {
    if (rule.kind === "category") {
      const c = n.categories.find((x) => x.id === rule.id);
      return c?.forward ? { name: c.name, to: c.forward.addresses } : null;
    }
    const f = await this.store.filters.get(rule.id);
    const action = f?.rule.actions.find((a) => a.type === "forward");
    return f && action?.type === "forward" ? { name: f.name, to: action.to } : null;
  }

  /** the enabled forward rules here */
  private async forwardRules(): Promise<{ kind: "category" | "filter"; id: number }[]> {
    return [
      ...(await this.store.categories.list()).filter((c) => c.forward?.enabled).map((c) => ({ kind: "category" as const, id: c.id })),
      ...(await this.store.filters.list()).filter((f) => f.enabled && !f.forwardPaused && f.rule.actions.some((a) => a.type === "forward")).map((f) => ({ kind: "filter" as const, id: f.id })),
    ];
  }

  /**
   * Plan 426: each enabled forward rule read once: its name in the records, what an approval made here covers (`local`,
   * as `localHash`), and a filter's accounts (null: every account)
   */
  private async forwardRuleViews(): Promise<{ rule: { kind: "category" | "filter"; id: number }; syncId: string | undefined; local: string; scope: ReadonlySet<number> | null }[]> {
    const ids = (await this.accounts()).map((a) => a.id);
    const out: { rule: { kind: "category" | "filter"; id: number }; syncId: string | undefined; local: string; scope: ReadonlySet<number> | null }[] = [];
    for (const c of await this.store.categories.list()) {
      const local = c.forward?.enabled ? this.categoryHash(c.forward) : null;
      if (local !== null) out.push({ rule: { kind: "category", id: c.id }, syncId: c.syncId ?? undefined, local, scope: null });
    }
    for (const f of await this.store.filters.list()) {
      const action = f.enabled && !f.forwardPaused ? f.rule.actions.find((a) => a.type === "forward") : undefined;
      if (action?.type !== "forward") continue;
      const local = approvalHash({ here: true, to: recipientsOf(action.to), conditions: f.rule.conditions, match: f.rule.match });
      out.push({ rule: { kind: "filter", id: f.id }, syncId: f.syncId ?? undefined, local, scope: new Set(ruleAccounts(f.rule, ids)) });
    }
    return out;
  }

  /** plan 426: the addresses of the accounts a filter covers (what this Mac approves or publishes for it) */
  private async covered(rule: Pick<FilterRule, "match" | "conditions">): Promise<Set<string>> {
    const accounts = await this.accounts();
    const ids = new Set(ruleAccounts(rule, accounts.map((a) => a.id)));
    return new Set(accounts.filter((a) => ids.has(a.id)).map((a) => normalizeAddress(a.email)));
  }

  /**
   * Plan 426: what an approval made here covers, from the rule as this Mac keeps it: a category's recipients; a filter's
   * recipients and its conditions (this Mac's ids). Null: it forwards nothing (off, paused, gone).
   */
  private async localHash(rule: { kind: "category" | "filter"; id: number }): Promise<string | null> {
    if (rule.kind === "category") return this.categoryHash((await this.store.categories.list()).find((c) => c.id === rule.id)?.forward);
    const f = await this.store.filters.get(rule.id);
    const action = f?.enabled && !f.forwardPaused ? f.rule.actions.find((a) => a.type === "forward") : undefined;
    return action?.type === "forward" ? approvalHash({ here: true, to: recipientsOf(action.to), conditions: f!.rule.conditions, match: f!.rule.match }) : null;
  }

  /** plan 426: what this Mac approved itself, by `hereKey` (read once, migrated once; written through) */
  private here: Map<string, string> | null = null;
  private hereRead: Promise<Map<string, string>> | null = null;

  private hereApprovals(): Promise<Map<string, string>> {
    if (this.here) return Promise.resolve(this.here);
    this.hereRead ??= (async () => {
      const all = await this.store.syncRecords.state.all(HERE_SCOPE);
      const m = new Map<string, string>();
      for (const [k, v] of all) if (k.startsWith(HERE_PREFIX) && v) m.set(k.slice(HERE_PREFIX.length), v);
      this.hereMigrated = all.has(HERE_MIGRATED);
      this.here = m;
      return m;
    })().finally(() => (this.hereRead = null));
    return this.hereRead;
  }

  private hereMigrated = false;

  /**
   * Plan 426, once, at the backend's start and before anything syncs (so a rule another device sends later is never
   * taken for one of this Mac's): what planned here before device-local approvals still plans. Every enabled forward rule
   * and account this Mac didn't keep as unapproved (`keptUnapproved`: as last worked out, plan 321's G1) is approved here
   * as it is now, unless another device is the account's home: this Mac wasn't forwarding it (Codex's review), and a
   * move here later asks. A new install has none.
   */
  async migrateApprovals(): Promise<void> {
    const into = await this.hereApprovals();
    if (this.hereMigrated) return;
    const waiting = new Set((await this.keptUnapproved()).map((u) => `${u.kind}:${u.id}:${u.accountId}`));
    const accounts: Awaited<ReturnType<CategoriesSync["accounts"]>> = [];
    for (const a of await this.accounts()) {
      const home = (await this.host.homeKept?.(a.email)) ?? null;
      if (!home || home.self || !home.installId) accounts.push(a);
    }
    const edits: { k: string; v: string | null }[] = [];
    for (const rule of await this.forwardRules()) {
      const hash = await this.localHash(rule);
      if (hash === null) continue;
      for (const a of accounts) {
        if (waiting.has(`${rule.kind}:${rule.id}:${a.id}`)) continue;
        into.set(hereKey(rule, a.email), hash);
        edits.push({ k: HERE_PREFIX + hereKey(rule, a.email), v: hash });
      }
    }
    await this.store.syncRecords.state.set(HERE_SCOPE, [...edits, { k: HERE_MIGRATED, v: "1" }]);
    this.hereMigrated = true;
  }

  /** plan 426: this Mac approves a rule's forward as it is now (or, forwarding nothing, nothing), for the accounts it holds or those named */
  private async approveHere(rule: { kind: "category" | "filter"; id: number }, addresses?: readonly string[]): Promise<void> {
    const here = await this.hereApprovals();
    const hash = await this.localHash(rule);
    // written down first, then planned from (Codex's review: a write that fails grants nothing, and is tried again)
    const commit = async (edits: { k: string; v: string | null }[]) => {
      if (!edits.length) return;
      await this.store.syncRecords.state.set(HERE_SCOPE, edits);
      for (const e of edits) {
        const key = e.k.slice(HERE_PREFIX.length);
        if (e.v === null) here.delete(key);
        else here.set(key, e.v);
      }
    };
    if (hash === null) {
      // forwarding nothing: what was approved of it goes (a filter saved without a forward reads no accounts)
      const prefix = hereKey(rule, "");
      return commit([...here.keys()].filter((key) => key.startsWith(prefix) && (!addresses || addresses.some((a) => key === hereKey(rule, a)))).map((key) => ({ k: HERE_PREFIX + key, v: null })));
    }
    // a filter only for some accounts is approved for those (it can't match the others' mail)
    const f = rule.kind === "filter" ? await this.store.filters.get(rule.id) : null;
    const scope = f ? await this.covered(f.rule) : null;
    const edits: { k: string; v: string | null }[] = [];
    for (const address of addresses ?? (await this.accounts()).map((a) => a.email)) {
      const key = hereKey(rule, address);
      if (here.get(key) === hash || (scope && !scope.has(normalizeAddress(address)))) continue;
      edits.push({ k: HERE_PREFIX + key, v: hash });
    }
    await commit(edits);
  }

  /** plan 426: the accounts this Mac approved a rule's forward for, as it is now (what its synced approvals may say) */
  private async approvedHereFor(rule: { kind: "category" | "filter"; id: number }): Promise<Set<string>> {
    const hash = await this.localHash(rule);
    const here = await this.hereApprovals();
    const out = new Set<string>();
    if (hash !== null) for (const a of await this.accounts()) if (here.get(hereKey(rule, a.email)) === hash) out.add(normalizeAddress(a.email));
    return out;
  }

  /**
   * §5: the accounts (ids) with a synced forward rule, for `forwardHomes.useSyncedForwards`: an enabled category forward
   * or an enabled filter's forward, while this Mac syncs (off or unpaired: none, so plan 116 is as today).
   */
  async syncedForwardAccounts(): Promise<Set<number>> {
    // asked per send and per ingest slice: a second's answer holds (a change made meanwhile counts within it)
    const at = performance.now();
    if (this.forwarding && at - this.forwarding.at < 1_000) return this.forwarding.accounts;
    const accounts = await this.computeSyncedForwards();
    this.forwarding = { at, accounts };
    return accounts;
  }

  private forwarding: { at: number; accounts: Set<number> } | null = null;

  /** a forward rule changed here or arrived: the accounts with a synced forward are worked out again */
  forwardsChanged(): void {
    this.forwarding = null;
  }

  private async computeSyncedForwards(): Promise<Set<number>> {
    const out = new Set<number>();
    if (!this.host.sink().records()) return out;
    const accounts = await this.accounts();
    const categories = await this.store.categories.list();
    const anyCategory = categories.some((c) => c.forward?.enabled && c.syncId && JSON.stringify(c.forward.addresses).length <= FORWARD_SYNC_MAX_CHARS);
    if (anyCategory) for (const a of accounts) out.add(a.id);
    const ids = accounts.map((a) => a.id);
    for (const f of await this.store.filters.list()) {
      if (!f.enabled || !f.syncId || f.forwardPaused || !f.rule.actions.some((a) => a.type === "forward")) continue;
      for (const id of ruleAccounts(f.rule, ids)) out.add(id);
    }
    return out;
  }

  /**
   * §5: the forward rules this Mac may not plan for an account's mail: no device holding it approved them as they are.
   * Kept as last worked out while no engine runs (G1: a lapse, sharing gone or syncing off never approves anything),
   * less the accounts the person turned forwarding on for here since (`forwardedHere`).
   */
  async unapproved(): Promise<Unapproved[]> {
    if (!this.host.sink().records()) return this.keptUnapproved();
    const accounts = await this.accounts();
    const here = await this.hereApprovals();
    const out: Unapproved[] = [];
    // plan 426: asked on the ingest path, so each rule is read once and checked against what this Mac approved (`allowed`);
    // a filter only for some accounts waits for nothing on the others (it can't match their mail); one with no name plans
    for (const { rule, syncId, local, scope } of await this.forwardRuleViews()) {
      if (!syncId) continue;
      for (const a of accounts) if ((!scope || scope.has(a.id)) && here.get(hereKey(rule, a.email)) !== local) out.push({ ...rule, accountId: a.id });
    }
    const text = JSON.stringify(out);
    if (text !== this.unapprovedKept) {
      this.unapprovedKept = text;
      await this.store.syncRecords.state.set(UNAPPROVED_SCOPE, [{ k: UNAPPROVED_KEY, v: out.length ? text : null }]);
    }
    return out;
  }

  /** what was last kept of `unapproved` (as JSON; undefined: not read yet) */
  private unapprovedKept: string | undefined;

  private async keptUnapproved(): Promise<Unapproved[]> {
    this.unapprovedKept ??= (await this.store.syncRecords.state.all(UNAPPROVED_SCOPE)).get(UNAPPROVED_KEY) ?? "[]";
    try {
      const v = JSON.parse(this.unapprovedKept) as unknown;
      return Array.isArray(v) ? v.filter((u): u is Unapproved => !!u && (u.kind === "category" || u.kind === "filter") && Number.isSafeInteger(u.id) && Number.isSafeInteger(u.accountId)) : [];
    } catch {
      return [];
    }
  }

  /** the person turned forwarding on here for an account sync managed (no engine running): nothing of it waits for an approval */
  async forwardedHere(accountId: number): Promise<void> {
    const left = (await this.keptUnapproved()).filter((u) => u.accountId !== accountId);
    this.unapprovedKept = JSON.stringify(left);
    await this.store.syncRecords.state.set(UNAPPROVED_SCOPE, [{ k: UNAPPROVED_KEY, v: left.length ? this.unapprovedKept : null }]);
  }

  /** §5: the accounts with a synced forward this Mac may plan (approved for them here): a first home, a take-over */
  async approvedAccounts(): Promise<Set<number>> {
    const synced = await this.syncedForwardAccounts();
    if (!synced.size) return synced;
    const unapproved = new Set((await this.unapproved()).map((u) => `${u.kind}:${u.id}:${u.accountId}`));
    const out = new Set<number>();
    for (const c of await this.store.categories.list()) {
      if (!c.forward?.enabled || !c.syncId) continue;
      for (const id of synced) if (!unapproved.has(`category:${c.id}:${id}`)) out.add(id);
    }
    for (const f of await this.store.filters.list()) {
      if (!f.enabled || !f.syncId || f.forwardPaused || !f.rule.actions.some((a) => a.type === "forward")) continue;
      for (const id of ruleAccounts(f.rule, [...synced])) if (!unapproved.has(`filter:${f.id}:${id}`)) out.add(id);
    }
    return out;
  }

  /**
   * Plan 426: the accounts whose forwarding a take-over here would carry on: a rule approved for it here, or on another
   * device (the take is the person's approval here, `approveTaken`). The take-over question is asked for these.
   */
  async offeredAccounts(): Promise<Set<number>> {
    const out = await this.approvedAccounts();
    if (!this.host.sink().records()) return out;
    const n = await this.names();
    const accounts = await this.accounts();
    for (const { rule, scope } of await this.forwardRuleViews()) {
      const { syncId, hash } = await this.ruleHash(rule, n);
      if (!syncId || hash === null) continue;
      for (const a of accounts) if (!out.has(a.id) && (!scope || scope.has(a.id)) && (await this.elsewhere({ kind: rule.kind, syncId }, hash, a.email))) out.add(a.id);
    }
    return out;
  }

  /**
   * Plan 426: whether this Mac asks "Turn it on here?" for a rule and an account it hasn't approved: not while another
   * device that approved it is the account's home (it forwards; a new device joining asks nothing), else yes.
   */
  private async asks(rule: { kind: "category" | "filter"; id: number }, accountId: number, n: Names): Promise<boolean> {
    const account = (await this.accounts()).find((a) => a.id === accountId);
    if (!account) return false;
    const home = this.host.home?.(account.email);
    if (!home || home.self || !home.installId || home.released) return true;
    const { syncId, hash } = await this.ruleHash(rule, n);
    return !syncId || hash === null || !(await this.elsewhere({ kind: rule.kind, syncId }, hash, account.email));
  }

  /** §5: what the forward dialog shows on a Mac that syncs (each account's home; each rule's approvals; empty otherwise) */
  async syncState(): Promise<{ accounts: Pick<ForwardHomeState, "accountId" | "home">[]; rules: ForwardRuleSyncState[] }> {
    const engine = this.host.sink().records();
    if (!engine) return { accounts: [], rules: [] };
    const deviceName = async (installId: string | null | undefined) => {
      if (!installId) return null;
      const r = await engine.current(DEVICE_KIND, installId);
      return r && !r.deleted ? (readDeviceRecord(r.value)?.name ?? null) : null;
    };
    const accounts: Pick<ForwardHomeState, "accountId" | "home">[] = [];
    for (const a of await this.accounts()) {
      const h = this.host.home?.(a.email) ?? null;
      accounts.push({ accountId: a.id, home: h && h.installId && !h.released ? { self: h.self, device: h.self ? null : await deviceName(h.installId) } : null });
    }
    const unapproved = await this.unapproved();
    const n = await this.names();
    const rules: ForwardRuleSyncState[] = [];
    const ruleOf = async (kind: "category" | "filter", id: number, name: string, to: Address[], syncId: string | undefined, tooLarge: boolean) => {
      const waiting: number[] = [];
      for (const u of unapproved) if (u.kind === kind && u.id === id && (await this.asks(u, u.accountId, n))) waiting.push(u.accountId);
      // the device that turned it on: any approval of the rule's, whichever addresses it covers (G6: one holding other
      // accounts than this Mac's approves only those); none found reads as another device
      let from: string | null = null;
      if (syncId && waiting.length) {
        const prefix = `${kind}:${syncId}\u0001`;
        let newest = -Infinity;
        for (let after = `${kind}:${syncId}`; ; ) {
          const page = await this.store.syncRecords.listByKind(engine.acct, ALLOWED_KIND, after, 200);
          const named = page.filter((r) => r.key.startsWith(prefix));
          for (const r of named) {
            const v = r.deleted ? null : (parse(r.value) as Partial<AllowedValue> | null);
            if (v?.by && v.by !== engine.installId && typeof v.at === "number" && v.at > newest) {
              newest = v.at;
              from = v.by;
            }
          }
          if (page.length < 200 || named.length < page.length) break;
          after = page.at(-1)!.key;
        }
        from = from && (await deviceName(from));
      }
      rules.push({ kind, id, name, to, unapproved: waiting, turnedOnFrom: from, tooLarge });
    };
    for (const c of n.categories) if (c.forward) await ruleOf("category", c.id, c.name, c.forward.addresses, c.syncId, JSON.stringify(c.forward.addresses).length > FORWARD_SYNC_MAX_CHARS);
    for (const f of await this.store.filters.list()) {
      const action = f.rule.actions.find((a) => a.type === "forward");
      if (action?.type === "forward") await ruleOf("filter", f.id, f.name, action.to, f.syncId, false);
    }
    return { accounts, rules };
  }

  // ───────────────────────────── applying another device's ─────────────────────────────

  private async applyCat(c: RemoteChange): Promise<void> {
    const n = await this.names();
    const local = n.bySync.get(c.key);
    if (c.deleted) {
      this.gone.add(c.key);
      if (!local) return;
      await this.store.categories.delete(local.id);
      this.host.categoryDropped(local.id);
      await this.host.categoriesChanged();
      await this.reresolveFilters();
      return;
    }
    const v = readCat(parse(c.value));
    if (!v) throw new InvalidRecord();
    let target = local;
    if (!target) {
      if (n.categories.length >= CATEGORIES_MAX) return void this.host.log("warn", "records sync: a category past the limit wasn't added");
      target = await this.store.categories.create(v.name, v.color, { showInInbox: v.showInInbox, syncId: c.key });
    }
    const patch: CategoryPatch = {};
    if (target.name !== v.name) patch.name = v.name;
    if (target.color !== v.color) patch.color = v.color;
    if (target.autoApply !== v.autoApply) patch.autoApply = v.autoApply;
    if (target.showInInbox !== v.showInInbox) patch.showInInbox = v.showInInbox;
    if ((target.aiNote ?? null) !== v.aiNote) patch.aiNote = v.aiNote;
    if (Object.keys(patch).length) await this.store.categories.update(target.id, patch);
    if (v.forward === null || !("local" in v.forward)) {
      const want: CategoryForward | null = v.forward ? { addresses: v.forward.addresses, enabled: v.forward.enabled } : null;
      const have = target.forward ? { addresses: target.forward.addresses, enabled: target.forward.enabled } : null;
      const changed = JSON.stringify(want) !== JSON.stringify(have);
      if (changed) await this.store.forwards.setCategory(target.id, want, this.host.now());
      if (v.forward?.since != null && target.forward?.since !== v.forward.since) await this.store.forwards.setSince({ kind: "category", id: target.id }, v.forward.since);
      // whether anything forwards here now
      if (changed) await this.host.rulesChanged();
    }
    await this.host.categoriesChanged();
    if (!local) {
      this.host.categoryArrived(c.key);
      await this.reresolveFilters();
      await this.applyWaitingFor(c.key);
    }
  }

  /**
   * A category arrived after what names it (G11: the order, a kept sender, applied in an earlier page while it wasn't
   * here): those records apply again now. Kept senders' keys start with the category's, so they're one range.
   */
  private async applyWaitingFor(syncId: string): Promise<void> {
    const engine = this.host.sink().records();
    if (!engine) return;
    const order = await this.store.syncRecords.get(engine.acct, ORDER_KIND, ORDER_KEY);
    if (order && !order.deleted) await this.applyOrder(toChange(order));
    const prefix = `${syncId}\u0001`;
    for (let after = syncId; ; ) {
      const page = await this.store.syncRecords.listByKind(engine.acct, KEPT_KIND, after, 200);
      const named = page.filter((r) => r.key.startsWith(prefix));
      for (const r of named) await this.applyKept(toChange(r));
      if (page.length < 200 || named.length < page.length) return;
      after = page.at(-1)!.key;
    }
  }

  private async applyOrder(c: RemoteChange): Promise<void> {
    if (c.deleted) return;
    const raw = parse(c.value);
    if (!isObj(raw) || !Array.isArray(raw.ids)) throw new InvalidRecord();
    const n = await this.names();
    const listed = (raw.ids as unknown[]).flatMap((s) => (typeof s === "string" && n.bySync.has(s) ? [n.bySync.get(s)!.id] : []));
    // §2: a category the order doesn't list follows it, by name
    const rest = n.categories.filter((x) => !listed.includes(x.id)).sort((a, b) => a.name.localeCompare(b.name)).map((x) => x.id);
    const order = [...listed, ...rest];
    if (order.join() === n.categories.map((x) => x.id).join()) return;
    await this.store.categories.reorder(order);
    await this.host.categoriesChanged();
  }

  private async applyFilter(c: RemoteChange): Promise<void> {
    const local = (await this.store.filters.list()).find((f) => f.syncId === c.key) ?? null;
    if (c.deleted) {
      if (local) await this.store.filters.delete(local.id);
      await this.host.rulesChanged();
      return;
    }
    const v = readFilterValue(parse(c.value));
    if (!v) throw new InvalidRecord();
    const resolved = await this.resolve(v.rule);
    if ("reason" in resolved) {
      // not active here: kept in the mirror, listed with why, applied when it resolves
      if (local) {
        await this.store.filters.delete(local.id);
        await this.host.rulesChanged();
      }
      return;
    }
    if (!local && (await this.store.filters.list()).length >= FILTERS_MAX) return void this.host.log("warn", "records sync: a filter past the limit wasn't added");
    const sameRule = local && JSON.stringify(local.rule) === JSON.stringify(resolved.rule);
    // a forward paused or started again elsewhere is a change too (G11: a save is what starts it again here)
    const unchanged = local && sameRule && local.name === v.name && local.enabled === v.enabled && local.auto === v.auto && local.source === v.source && (local.forwardPaused === true) === v.forwardPaused;
    let saved = local;
    if (!unchanged) {
      saved = await this.store.filters.save({ ...(local ? { id: local.id } : { syncId: c.key }), name: v.name, enabled: v.enabled, source: v.source, auto: v.auto, rule: resolved.rule, ...(v.learnedKey && { learnedKey: v.learnedKey }), ...(sameRule && { keepApplications: true }) }, this.host.now());
    }
    if (saved && v.forwardPaused && !saved.forwardPaused) await this.store.forwards.stop({ kind: "filter", id: saved.id }, this.host.now());
    if (saved && v.since !== null && saved.forwardSince !== undefined && saved.forwardSince !== v.since) await this.store.forwards.setSince({ kind: "filter", id: saved.id }, v.since);
    await this.host.rulesChanged();
  }

  private async applyKept(c: RemoteChange): Promise<void> {
    const at = c.key.indexOf("\u0001");
    if (at <= 0) throw new InvalidRecord();
    const v = c.deleted ? { kept: false, at: 0 } : readKept(parse(c.value));
    if (!v) throw new InvalidRecord();
    const category = (await this.names()).bySync.get(c.key.slice(0, at));
    // a category not here (or deleted): the record waits in the mirror
    if (!category) return;
    const sender = c.key.slice(at + 1);
    if (v.kept) await this.store.putAway.keep({ categoryId: category.id, sender, threadId: null, now: v.at });
    else await this.store.putAway.removeKept(category.id, sender);
  }

  /** the mirror's filters again: those that resolve now are applied, those that don't any more are taken off */
  async reresolveFilters(): Promise<void> {
    const engine = this.host.sink().records();
    if (!engine) return;
    const local = new Map((await this.store.filters.list()).filter((f) => f.syncId).map((f) => [f.syncId!, f]));
    for await (const r of this.mirrorOf(FILTER_KIND)) {
      if (r.deleted) continue;
      const v = readFilterValue(parse(r.value));
      if (!v) continue;
      let resolved: { rule: FilterRule } | { reason: InactiveReason };
      try {
        resolved = await this.resolve(v.rule);
      } catch (error) {
        if (error instanceof InvalidRecord) continue;
        throw error;
      }
      const here = local.get(r.key);
      if (("rule" in resolved && (!here || JSON.stringify(here.rule) !== JSON.stringify(resolved.rule))) || ("reason" in resolved && here)) await this.applyFilter(toChange(r));
    }
  }

  /** §3, §4: the synced filters that aren't active on this Mac, and why (Settings → Filters lists them) */
  async inactive(): Promise<InactiveFilter[]> {
    if (!this.host.sink().records()) return [];
    const local = new Set((await this.store.filters.list()).flatMap((f) => (f.syncId ? [f.syncId] : [])));
    const out: InactiveFilter[] = [];
    for await (const r of this.mirrorOf(FILTER_KIND)) {
      if (r.deleted || local.has(r.key)) continue;
      const v = readFilterValue(parse(r.value));
      if (!v) continue;
      try {
        const resolved = await this.resolve(v.rule);
        if ("reason" in resolved) out.push({ syncId: r.key, name: v.name, reason: resolved.reason });
      } catch (error) {
        if (!(error instanceof InvalidRecord)) throw error;
      }
    }
    return out;
  }

  private async *mirrorOf(kind: string): AsyncGenerator<SyncRecord> {
    const engine = this.host.sink().records();
    if (!engine) return;
    let after: string | null = null;
    for (;;) {
      const page = await this.store.syncRecords.listByKind(engine.acct, kind, after, 200);
      for (const r of page) yield r;
      if (page.length < 200) return;
      after = page.at(-1)!.key;
    }
  }

  // ───────────────────────────── the first join (§4) ─────────────────────────────

  /**
   * Once per device: each of this Mac's categories named like one of the account's takes the account's `sync_id` (before
   * anything is pushed) and its values; filters likewise by name and rule; the rest is the account's applied and this
   * Mac's contributed. A merged category's forward stays off here for the accounts the account's devices didn't approve.
   */
  async firstJoin(ctx: FirstJoinContext): Promise<void> {
    await this.ensureNames();
    // categories
    const account: SyncRecord[] = [];
    for await (const r of ctx.accountRecords(CAT_KIND)) account.push(r);
    const mine = await this.store.categories.list();
    const taken = new Set<number>();
    const merged = new Set<string>();
    for (const r of account) {
      if (r.deleted) {
        await ctx.apply(r);
        continue;
      }
      const v = readCat(parse(r.value));
      const same = mine.find((c) => c.syncId === r.key) ?? (v ? mine.find((c) => !taken.has(c.id) && c.syncId !== r.key && nameKey(c.name) === nameKey(v.name) && !account.some((a) => a.key === c.syncId)) : undefined);
      if (same) {
        taken.add(same.id);
        if (same.syncId !== r.key && (await this.store.categories.setSyncId("category", same.id, r.key))) merged.add(r.key);
      }
      await ctx.apply(r);
    }
    const now = await this.store.categories.list();
    const accountKeys = new Set(account.map((r) => r.key));
    for (const c of now) if (!accountKeys.has(c.syncId!)) await ctx.contribute(CAT_KIND, c.syncId!, this.catValue(c));
    // order: the account's, this Mac's own new ones after it (appended by their maker)
    let order: SyncRecord | null = null;
    for await (const r of ctx.accountRecords(ORDER_KIND)) order = r;
    if (order) await ctx.apply(order);
    const ids = (await this.store.categories.list()).map((c) => c.syncId!);
    const listed = order && !order.deleted ? ((parse(order.value) as { ids?: unknown } | null)?.ids as unknown[] | undefined) ?? [] : [];
    if (ids.length && (!order || ids.some((id) => !listed.includes(id)))) await ctx.contribute(ORDER_KIND, ORDER_KEY, { ids: [...listed.filter((s): s is string => typeof s === "string" && ids.includes(s)), ...ids.filter((id) => !listed.includes(id))] });
    // filters, by name and rule (categories named alike now)
    const names = await this.names();
    const accountFilters: SyncRecord[] = [];
    for await (const r of ctx.accountRecords(FILTER_KIND)) accountFilters.push(r);
    const myFilters = await this.store.filters.list();
    const matched = new Set<number>();
    for (const r of accountFilters) {
      const v = r.deleted ? null : readFilterValue(parse(r.value));
      if (v) {
        for (const f of myFilters) {
          if (matched.has(f.id) || f.name !== v.name) continue;
          const portable = await this.portable(f.rule, names);
          if (portable && JSON.stringify(portable) === JSON.stringify(v.rule)) {
            matched.add(f.id);
            if (f.syncId !== r.key) await this.store.categories.setSyncId("filter", f.id, r.key);
            break;
          }
        }
      }
      await ctx.apply(r);
    }
    const accountFilterKeys = new Set(accountFilters.map((r) => r.key));
    for (const f of await this.store.filters.list()) {
      if (!f.syncId || accountFilterKeys.has(f.syncId) || matched.has(f.id)) continue;
      const portable = await this.portable(f.rule, names);
      if (!portable) continue;
      await ctx.contribute(FILTER_KIND, f.syncId, this.filterValueOf(f, portable));
      // this Mac's own forward rule: approved for the accounts it approved it for here (plan 426)
      const hash = f.enabled ? this.filterHash(portable) : null;
      for (const e of await this.approvals({ kind: "filter", syncId: f.syncId }, hash, await this.approvedHereFor({ kind: "filter", id: f.id }))) if (!("deleted" in e)) await ctx.contribute(e.kind, e.key, e.value);
    }
    for (const c of now) {
      if (accountKeys.has(c.syncId!) || merged.has(c.syncId!)) continue;
      for (const e of await this.approvals({ kind: "category", syncId: c.syncId! }, this.categoryHash(c.forward), await this.approvedHereFor({ kind: "category", id: c.id }))) if (!("deleted" in e)) await ctx.contribute(e.kind, e.key, e.value);
    }
    // kept senders: the union
    const keptAccount = new Set<string>();
    for await (const r of ctx.accountRecords(KEPT_KIND)) {
      keptAccount.add(r.key);
      await ctx.apply(r);
    }
    const syncOf = new Map((await this.store.categories.list()).map((c) => [c.id, c.syncId!]));
    for (const k of await this.store.putAway.kept()) {
      const sync = syncOf.get(k.categoryId);
      if (sync && !keptAccount.has(keptKey(sync, k.sender))) await ctx.contribute(KEPT_KIND, keptKey(sync, k.sender), { kept: true, at: k.at } satisfies KeptValue);
    }
    for await (const r of ctx.accountRecords(ALLOWED_KIND)) await ctx.apply(r);
  }

  // ───────────────────────────── the kinds ─────────────────────────────

  adapters(): KindAdapter[] {
    const family = CATEGORIES_FAMILY;
    // after a pull applied categories or filters: what resolves now applies, what doesn't any more is taken off (once a page)
    const settle = async () => this.reresolveFilters();
    const cat: KindAdapter = {
      kind: CAT_KIND,
      family,
      // categories before what names them (filters, kept senders, the order)
      order: 0,
      // merged by name at the first join, never put back by "Use this Mac's settings instead" (G8)
      restore: false,
      applyRemote: async (c) => this.applyCat(c),
      settle,
      localValues: async (after) => {
        if (after !== null) return [];
        await this.ensureNames();
        return sorted((await this.store.categories.list()).map((c) => ({ key: c.syncId!, value: JSON.stringify(this.catValue(c)) })));
      },
      firstJoin: (ctx) => this.firstJoin(ctx),
    };
    const order: KindAdapter = {
      kind: ORDER_KIND,
      family,
      order: 1,
      applyRemote: async (c) => this.applyOrder(c),
      localValues: async (after) => {
        if (after !== null) return [];
        await this.ensureNames();
        const list = await this.store.categories.list();
        return list.length ? [{ key: ORDER_KEY, value: JSON.stringify({ ids: list.map((c) => c.syncId!) }) }] : [];
      },
    };
    const filter: KindAdapter = {
      kind: FILTER_KIND,
      family,
      order: 2,
      applyRemote: async (c) => this.applyFilter(c),
      settle,
      localValues: async (after) => {
        if (after !== null) return [];
        await this.ensureNames();
        const names = await this.names();
        const out: LocalValue[] = [];
        for (const f of await this.store.filters.list()) {
          const portable = f.syncId ? await this.portable(f.rule, names) : null;
          if (portable) out.push({ key: f.syncId!, value: JSON.stringify(this.filterValueOf(f, portable)) });
        }
        return sorted(out);
      },
    };
    const kept: KindAdapter = {
      kind: KEPT_KIND,
      family,
      order: 2,
      applyRemote: async (c) => this.applyKept(c),
      localValues: async (after) => {
        if (after !== null) return [];
        const names = await this.names();
        return sorted((await this.store.putAway.kept()).flatMap((k) => {
          const sync = names.syncOf.get(k.categoryId);
          return sync ? [{ key: keptKey(sync, k.sender), value: JSON.stringify({ kept: true, at: k.at } satisfies KeptValue) }] : [];
        }));
      },
    };
    const allowed: KindAdapter = {
      kind: ALLOWED_KIND,
      family,
      order: 3,
      // an approval whole: one made without a device's name never keeps the last approver's (A9)
      whole: true,
      // read where forwards are planned (`allowed`); nothing to apply
      applyRemote: async (c) => {
        if (!c.deleted && !isObj(parse(c.value))) throw new InvalidRecord();
      },
      localValues: async (after) => {
        if (after !== null) return [];
        const names = await this.names();
        const out: LocalValue[] = [];
        // plan 426: a new epoch's seed says only what this Mac approved here (never a rule it was only sent)
        for (const c of names.categories) for (const e of await this.approvals({ kind: "category", syncId: c.syncId! }, this.categoryHash(c.forward), await this.approvedHereFor({ kind: "category", id: c.id }))) if (!("deleted" in e)) out.push({ key: e.key, value: JSON.stringify(e.value) });
        for (const f of await this.store.filters.list()) {
          const portable = f.syncId && f.enabled ? await this.portable(f.rule, names) : null;
          const hash = portable ? this.filterHash(portable) : null;
          for (const e of await this.approvals({ kind: "filter", syncId: f.syncId ?? "" }, hash, await this.approvedHereFor({ kind: "filter", id: f.id }))) if (!("deleted" in e)) out.push({ key: e.key, value: JSON.stringify(e.value) });
        }
        return sorted(out);
      },
    };
    return [cat, order, filter, kept, allowed];
  }
}

const sorted = (values: LocalValue[]) => values.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

const toChange = (r: SyncRecord): RemoteChange => ({ kind: r.kind, key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors });

/** a category's forward as it travels: too large to sync, it's each device's own */
function forwardValue(f: CategoryForward | undefined): ForwardValue {
  if (!f) return null;
  if (JSON.stringify(f.addresses).length > FORWARD_SYNC_MAX_CHARS) return { local: true };
  return { addresses: f.addresses, enabled: f.enabled, since: f.since ?? null };
}

/** a category's forward after a save, `since` as the store sets it (store's nextCategoryState) */
function nextForward(prev: CategoryForward | undefined, forward: CategoryForward | null, now: number): CategoryForward | null {
  const addresses = forwardAddresses(forward?.addresses ?? []);
  if (!addresses.length) return null;
  const enabled = forward?.enabled !== false;
  const changed = !prev || recipientsOf(prev.addresses).join("\n") !== recipientsOf(addresses).join("\n");
  const turnedOn = enabled && !prev?.enabled;
  return { addresses, enabled, since: changed || turnedOn ? now : (prev?.since ?? now) };
}
