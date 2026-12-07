import { customThemeSchema, FAVORITES_MAX, FOLDER_VIEWS, isDesignId, isStyleFont, SPACE_ACCOUNTS_MAX, SPACE_NAME_MAX, SPACES_MAX, DEFAULT_TODAY, type Account, type CustomTheme, type FavoriteFolder, type Space } from "@terno/core";
import { settingsPatchSchema } from "@terno/core/rpc";
import type { SyncRecord } from "@terno/store";
import { DEFAULT_SETTINGS, migrate, readGeneral, type General, type StoredSettings } from "../../settings";
import type { FirstJoinContext, KindAdapter, LocalValue, RemoteChange } from "../kinds";
import type { RecordEdit } from "./recorder";

/**
 * Plan 348 §1–§3: the general settings (`set`, one record per setting's name), custom themes (`theme`, one per id) and each
 * account's favourite folders (`favFolders`, by the account's address and provider kind). All in the `settings` family:
 * seeded in one atomic push, merged once at a device's first join.
 */

export const SETTINGS_FAMILY = "settings";
export const SET_KIND = "set";
export const THEME_KIND = "theme";
export const FAV_KIND = "favFolders";

/**
 * Plan 348 §2: what stays on each device: the machine (Dev mode, the Dock badge, notifications, contact photos, agents),
 * storage (the sync window), network uses with their own setting (remote images, website icons, error reports), the old
 * `localMode` (decides nothing), and a notice's once-only mark. Custom themes and favourites are their own kinds.
 * Everything else in DEFAULT_SETTINGS syncs, so a setting added later syncs unless it's named here.
 */
export const DEVICE_ONLY = ["devAi", "localMode", "remoteImages", "agents", "syncWindowDays", "errorReports", "senderIcons", "contactPhotos", "dockBadge", "notifications", "notificationPreview", "aiCategorizeWidened", "customThemes", "favoriteFolders"] as const satisfies readonly (keyof General)[];
type DeviceOnly = (typeof DEVICE_ONLY)[number];
export type SyncedName = Exclude<keyof General, DeviceOnly>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isNumOrNull = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** an address as records name accounts (plan 348 §1: by address alone) */
export const addressOf = (email: string): string => email.trim().toLowerCase();

/** What another device's value is here, or undefined when this build can't take it (it fails today's validation). */
type Decode = (raw: unknown) => unknown;

/** a setting the UI's own patch validates as it is */
const byPatch = (name: string): Decode => (raw) => {
  const r = settingsPatchSchema.safeParse({ [name]: raw });
  return r.success ? (r.data as Record<string, unknown>)[name] : undefined;
};
/** a switch with the moment it went on, applied whole (never restamped here, plan 348 §1) */
const withEnabledAt =
  <T extends { enabled: boolean; enabledAt: number | null }>(extra: (raw: Record<string, unknown>) => Omit<T, "enabled" | "enabledAt"> | undefined): Decode =>
  (raw) => {
    if (!isObj(raw) || typeof raw.enabled !== "boolean" || !isNumOrNull(raw.enabledAt)) return undefined;
    const rest = extra(raw);
    return rest === undefined ? undefined : { ...rest, enabled: raw.enabled, enabledAt: raw.enabledAt };
  };
const enabledOnly: Decode = (raw) => (isObj(raw) && typeof raw.enabled === "boolean" ? { enabled: raw.enabled } : undefined);
/** a style's map, wrapped so a style taken out stays out (an edit merges onto the mirror's raw value at its top level) */
const byStyle =
  (name: "designPalettes" | "designFonts"): Decode =>
  (raw) => {
    if (!isObj(raw) || !isObj(raw.byStyle)) return undefined;
    // a style this build doesn't know, or a font that isn't one, drops only itself (as an import does)
    const map = name === "designFonts" ? Object.fromEntries(Object.entries(raw.byStyle).filter(([d, f]) => isDesignId(d) && isStyleFont(f))) : raw.byStyle;
    return byPatch(name)(map);
  };

/** Spaces travel by address (plan 348 §1): each space's accounts named portably, never by this Mac's ids. */
export interface SyncedSpace {
  id: string;
  name: string;
  mark?: string;
  accounts: string[];
}

function readSpaces(raw: unknown): SyncedSpace[] | undefined {
  if (!Array.isArray(raw) || raw.length > SPACES_MAX) return undefined;
  const out: SyncedSpace[] = [];
  for (const s of raw) {
    if (!isObj(s) || typeof s.id !== "string" || !s.id || s.id.length > 64 || typeof s.name !== "string" || !s.name.trim() || s.name.length > SPACE_NAME_MAX) return undefined;
    if (!Array.isArray(s.accounts) || !s.accounts.every((a) => typeof a === "string" && a.length <= 320)) return undefined;
    if (s.mark !== undefined && (typeof s.mark !== "string" || s.mark.length > 64)) return undefined;
    out.push({ id: s.id, name: s.name, ...(s.mark ? { mark: s.mark } : {}), accounts: [...new Set((s.accounts as string[]).map(addressOf))] });
  }
  return out;
}

/** each setting's check of another device's value: a name this build doesn't know isn't here, and is kept in the mirror only */
const DECODE: Record<SyncedName, Decode> = {
  theme: byPatch("theme"),
  design: byPatch("design"),
  lightTheme: byPatch("lightTheme"),
  darkTheme: byPatch("darkTheme"),
  previousLightTheme: byPatch("previousLightTheme"),
  previousDarkTheme: byPatch("previousDarkTheme"),
  designPalettes: byStyle("designPalettes"),
  designFonts: byStyle("designFonts"),
  motionMs: byPatch("motionMs"),
  htmlMailAppearance: byPatch("htmlMailAppearance"),
  density: byPatch("density"),
  layout: byPatch("layout"),
  previewLines: byPatch("previewLines"),
  autoCategorize: byPatch("autoCategorize"),
  aiCategorize: byPatch("aiCategorize"),
  summaries: withEnabledAt(() => ({})),
  ask: enabledOnly,
  replies: enabledOnly,
  today: (raw) => {
    const v = byPatch("today")(raw);
    return isObj(v) ? { ...DEFAULT_TODAY, ...v } : undefined;
  },
  followups: withEnabledAt((raw) => {
    const n = byPatch("followups")({ nudgeAfterDays: raw.nudgeAfterDays });
    return isObj(n) && typeof n.nudgeAfterDays === "number" ? { nudgeAfterDays: n.nudgeAfterDays } : undefined;
  }),
  dated: withEnabledAt(() => ({})),
  language: byPatch("language"),
  undoSend: byPatch("undoSend"),
  undoSendSeconds: byPatch("undoSendSeconds"),
  characterKeys: byPatch("characterKeys"),
  sendSound: byPatch("sendSound"),
  tips: byPatch("tips"),
  firstScreen: (raw) => (raw === null ? null : byPatch("firstScreen")(raw)),
  keepInboxCount: byPatch("keepInboxCount"),
  accountCounts: byPatch("accountCounts"),
  useSpaces: byPatch("useSpaces"),
  // decoded to this Mac's accounts when applied (readSpaces checks the shape)
  spaces: readSpaces,
};

export const SYNCED_SETTINGS = (Object.keys(DEFAULT_SETTINGS) as (keyof General)[]).filter((k): k is SyncedName => !(DEVICE_ONLY as readonly string[]).includes(k)).sort();
const SYNCED: ReadonlySet<string> = new Set(SYNCED_SETTINGS);

/**
 * Plan 348 §1 (plan 320 §5.4): the AI switches on by default: at a first join an explicit "off" on either side wins and is
 * pushed (privacy only tightens). Off-by-default ones (Reply ready, categorization's AI) have no explicit off to tell.
 */
const AI_SWITCHES: Partial<Record<SyncedName, { off: (v: Record<string, unknown>) => boolean; tighten: (account: Record<string, unknown>) => Record<string, unknown> }>> = {
  summaries: { off: (v) => v.enabled === false, tighten: (a) => ({ ...a, enabled: false, enabledAt: null }) },
  followups: { off: (v) => v.enabled === false, tighten: (a) => ({ ...a, enabled: false, enabledAt: null }) },
  dated: { off: (v) => v.enabled === false, tighten: (a) => ({ ...a, enabled: false, enabledAt: null }) },
  ask: { off: (v) => v.enabled === false, tighten: (a) => ({ ...a, enabled: false }) },
  today: { off: (v) => v.show === false, tighten: (a) => ({ ...a, show: false }) },
};

/** A Mac's own spaces as a record: each space's accounts by address, and the addresses another device put there that this Mac doesn't hold (its shadow, plan 348 §1). */
export function spacesRecord(spaces: readonly Space[], accounts: readonly Account[], mirrored: readonly SyncedSpace[] | null): SyncedSpace[] {
  const byId = new Map(accounts.map((a) => [a.id, addressOf(a.email)]));
  const held = new Set(byId.values());
  const shadow = new Map((mirrored ?? []).map((s) => [s.id, s.accounts.filter((a) => !held.has(a))]));
  return spaces.map((s) => {
    const own = s.accounts.flatMap((id) => byId.get(id) ?? []);
    return { id: s.id, name: s.name, ...(s.mark ? { mark: s.mark } : {}), accounts: [...new Set([...own, ...(shadow.get(s.id) ?? [])])] };
  });
}

/** A space record on this Mac: the accounts it holds by those addresses (a space naming one it doesn't shows the rest). */
export function spacesHere(synced: readonly SyncedSpace[], accounts: readonly Account[]): Space[] {
  return synced.map((s) => {
    const ids = accounts.filter((a) => s.accounts.includes(addressOf(a.email))).map((a) => a.id);
    return { id: s.id, name: s.name, accounts: [...new Set(ids)].slice(0, SPACE_ACCOUNTS_MAX), ...(s.mark ? { mark: s.mark } : {}) };
  });
}

/** a setting's value as its record carries it (spaces aside: they need the accounts) */
function encode(name: SyncedName, value: unknown): unknown {
  return name === "designPalettes" || name === "designFonts" ? { byStyle: value ?? {} } : value;
}

/** favourites are per account (address and provider kind: folder keys are the provider's) */
export const favKey = (a: Pick<Account, "email" | "kind">): string => `${addressOf(a.email)} ${a.kind}`;
const favItems = (list: readonly FavoriteFolder[], accountId: number) => list.filter((f) => f.accountId === accountId).map((f) => ({ folder: f.folder, view: f.view }));

function readFavItems(raw: unknown): Pick<FavoriteFolder, "folder" | "view">[] | undefined {
  if (!Array.isArray(raw) || raw.length > FAVORITES_MAX) return undefined;
  const out: Pick<FavoriteFolder, "folder" | "view">[] = [];
  for (const f of raw) {
    if (!isObj(f)) return undefined;
    const folder = typeof f.folder === "string" && f.folder.length > 0 && f.folder.length <= 1000 ? f.folder : null;
    const view = typeof f.view === "string" && (FOLDER_VIEWS as readonly string[]).includes(f.view) ? (f.view as FavoriteFolder["view"]) : null;
    // exactly one of the two, as the UI's own toggle takes it
    if ((folder === null) === (view === null)) return undefined;
    out.push({ folder, view });
  }
  return out;
}

/** What the settings kinds read and act through: the backend's own commands, in remote mode. */
export interface SettingsKindsHost {
  store: Parameters<typeof readGeneral>[0];
  accounts(): Promise<Account[]>;
  /** the mirror's record of a value, while syncing */
  mirrored(kind: string, key: string): Promise<SyncRecord | null>;
  /** synced general settings written whole, then what Settings' own change sets off (workers, windows), in its queue */
  applySettings(values: Partial<General>): Promise<void>;
  applyTheme(id: string, theme: CustomTheme | null): Promise<void>;
  applySpaces(spaces: Space[]): Promise<void>;
  applyFavorites(accountId: number, items: readonly Pick<FavoriteFolder, "folder" | "view">[]): Promise<void>;
}

/** The records a write of the stored general settings changes (plan 348: every local command that changes one records it). */
export async function appEdits(host: Pick<SettingsKindsHost, "accounts" | "mirrored">, rawBefore: unknown, rawAfter: unknown): Promise<RecordEdit[]> {
  const before = migrate((rawBefore ?? {}) as StoredSettings);
  const after = (rawAfter ?? {}) as StoredSettings;
  const edits: RecordEdit[] = [];
  const value = (s: StoredSettings, name: SyncedName) => s[name] ?? DEFAULT_SETTINGS[name];
  let accounts: Account[] | null = null;
  for (const name of SYNCED_SETTINGS) {
    const was = value(before, name);
    const now = value(after, name);
    if (same(was, now)) continue;
    if (name === "spaces") {
      accounts ??= await host.accounts();
      const mirrored = readSpaces(parseJson((await host.mirrored(SET_KIND, "spaces"))?.value ?? "null")) ?? null;
      edits.push({ kind: SET_KIND, key: name, value: spacesRecord(now as Space[], accounts, mirrored) });
    } else edits.push({ kind: SET_KIND, key: name, value: encode(name, now) });
  }
  const themes = (s: StoredSettings) => new Map((s.customThemes ?? []).map((t) => [t.id, t]));
  const [tb, ta] = [themes(before), themes(after)];
  for (const [id, t] of ta) if (!same(tb.get(id), t)) edits.push({ kind: THEME_KIND, key: id, value: t });
  for (const id of tb.keys()) if (!ta.has(id)) edits.push({ kind: THEME_KIND, key: id, deleted: true });
  const [fb, fa] = [before.favoriteFolders ?? [], after.favoriteFolders ?? []];
  if (!same(fb, fa)) {
    accounts ??= await host.accounts();
    for (const a of accounts) {
      const items = favItems(fa, a.id);
      if (!same(favItems(fb, a.id), items)) edits.push({ kind: FAV_KIND, key: favKey(a), value: items });
    }
  }
  return edits;
}

/** the general settings as records, for a seed or a first join */
async function setValues(host: SettingsKindsHost): Promise<LocalValue[]> {
  const g = await readGeneral(host.store);
  const out: LocalValue[] = [];
  for (const name of SYNCED_SETTINGS) {
    let v: unknown = encode(name, g[name]);
    if (name === "spaces") v = spacesRecord(g.spaces, await host.accounts(), readSpaces(parseJson((await host.mirrored(SET_KIND, "spaces"))?.value ?? "null")) ?? null);
    out.push({ key: name, value: JSON.stringify(v) });
  }
  return out;
}

const page = (all: LocalValue[], after: string | null, limit: number) => all.filter((v) => after === null || v.key > after).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(0, limit);

/** the default for a setting, as its record carries it */
const defaultOf = (name: SyncedName): string => JSON.stringify(encode(name, DEFAULT_SETTINGS[name]));

export function settingsKinds(host: SettingsKindsHost): KindAdapter[] {
  const applySet = async (c: RemoteChange) => {
    if (c.deleted || !SYNCED.has(c.key)) return; // a setting this build doesn't know stays in the mirror, passed on untouched
    const name = c.key as SyncedName;
    const v = DECODE[name](parseJson(c.value));
    if (v === undefined) throw new InvalidRecord();
    if (name === "spaces") return host.applySpaces(spacesHere(v as SyncedSpace[], await host.accounts()));
    await host.applySettings({ [name]: v } as Partial<General>);
  };

  const set: KindAdapter = {
    kind: SET_KIND,
    family: SETTINGS_FAMILY,
    // after the themes a choice may name
    order: 1,
    applyRemote: applySet,
    localValues: async (after, limit) => page(await setValues(host), after, limit),
    differsFromDefault: (key, value) => !SYNCED.has(key) || value !== defaultOf(key as SyncedName),
    // §3: the account's value wins, and this Mac's explicit "off" on an AI switch wins over the account's "on"
    joinKind: async (ctx) => {
      const own = new Map((await setValues(host)).map((v) => [v.key, v.value]));
      for (const [key, value] of own) ctx.keep(SET_KIND, key, value);
      const account = await collect(ctx, SET_KIND);
      for (const r of account.values()) {
        const ownValue = own.get(r.key);
        const sw = AI_SWITCHES[r.key as SyncedName];
        const mine = parseJson(ownValue ?? "null");
        const theirs = parseJson(r.value);
        if (sw && !r.deleted && isObj(mine) && isObj(theirs) && sw.off(mine) && !sw.off(theirs)) {
          const tightened = sw.tighten(theirs);
          await applySet({ ...r, value: JSON.stringify(tightened), anchors: null });
          await ctx.contribute(SET_KIND, r.key, tightened);
          continue;
        }
        await ctx.apply(r);
      }
      for (const [key, value] of own) if (!account.has(key) && value !== defaultOf(key as SyncedName)) await ctx.contribute(SET_KIND, key, parseJson(value));
    },
  };

  const theme: KindAdapter = {
    kind: THEME_KIND,
    family: SETTINGS_FAMILY,
    // before the choices naming them (plan 348 §1); a choice naming one not here yet falls back on read
    order: 0,
    applyRemote: async (c) => {
      if (c.deleted) return host.applyTheme(c.key, null);
      const t = customThemeSchema.safeParse(parseJson(c.value));
      if (!t.success || t.data.id !== c.key) throw new InvalidRecord();
      await host.applyTheme(c.key, t.data);
    },
    localValues: async (after, limit) => page(((await readGeneral(host.store)).customThemes ?? []).map((t) => ({ key: t.id, value: JSON.stringify(t) })), after, limit),
  };

  const favLocal = async (): Promise<(LocalValue & { accountId: number })[]> => {
    const [list, accounts] = await Promise.all([readGeneral(host.store).then((g) => g.favoriteFolders), host.accounts()]);
    return accounts.flatMap((a) => {
      const items = favItems(list, a.id);
      return items.length ? [{ key: favKey(a), value: JSON.stringify(items), accountId: a.id }] : [];
    });
  };
  const accountOf = async (key: string) => (await host.accounts()).find((a) => favKey(a) === key) ?? null;

  const fav: KindAdapter = {
    kind: FAV_KIND,
    family: SETTINGS_FAMILY,
    applyRemote: async (c) => {
      const items = c.deleted ? [] : readFavItems(parseJson(c.value));
      if (items === undefined) throw new InvalidRecord();
      // an account this Mac doesn't hold: kept in the mirror, applied when it's added
      const a = await accountOf(c.key);
      if (a) await host.applyFavorites(a.id, items);
    },
    localValues: async (after, limit) => page(await favLocal(), after, limit),
    differsFromDefault: (_key, value) => value !== "[]",
    // §5: the account's lists win; this Mac's own for accounts the account has none for go in while the 50 allow, the
    // oldest left out (and said)
    joinKind: async (ctx) => {
      const own = await favLocal();
      for (const v of own) ctx.keep(FAV_KIND, v.key, v.value);
      const account = await collect(ctx, FAV_KIND);
      const accounts = await host.accounts();
      const heldKeys = new Set(accounts.map(favKey));
      let used = 0;
      for (const r of account.values()) if (heldKeys.has(r.key) && !r.deleted) used += readFavItems(parseJson(r.value))?.length ?? 0;
      const extra = own.filter((v) => !account.has(v.key));
      const items = extra.map((v) => readFavItems(parseJson(v.value)) ?? []);
      let room = Math.max(0, FAVORITES_MAX - used);
      const total = items.reduce((n, l) => n + l.length, 0);
      // the newest are the last added: the oldest go first
      let drop = Math.max(0, total - room);
      if (drop) ctx.notAdded(FAV_KIND, drop);
      for (let i = 0; i < extra.length; i++) {
        const cut = Math.min(drop, items[i]!.length);
        drop -= cut;
        items[i] = items[i]!.slice(cut);
        room -= items[i]!.length;
        if (cut) await host.applyFavorites(extra[i]!.accountId, items[i]!);
      }
      for (const r of account.values()) await ctx.apply(r);
      for (let i = 0; i < extra.length; i++) if (items[i]!.length) await ctx.contribute(FAV_KIND, extra[i]!.key, items[i]);
    },
  };

  return [theme, set, fav];
}

/** a pulled value this build can't take (logged by kind only, kept in the mirror) */
export class InvalidRecord extends Error {
  constructor() {
    // i18n-ignore: logged by kind only, never shown
    super("invalid record");
    this.name = "InvalidRecord";
  }
}

/** a kind's account records, as the first join pulled them into the mirror */
export async function collect(ctx: FirstJoinContext, kind: string): Promise<Map<string, SyncRecord>> {
  const out = new Map<string, SyncRecord>();
  for await (const r of ctx.accountRecords(kind)) out.set(r.key, r);
  return out;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
