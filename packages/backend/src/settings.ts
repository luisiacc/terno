import {
  DEFAULT_ANTHROPIC_MODEL,
  isLocalProvider,
  keySecretName,
  resolveBaseURL,
  type AiProviderId,
  type Capabilities,
  type CompatiblePreset,
} from "@terno/ai";
import { AI_JOBS, AI_PROVIDER_IDS, aiCanRun, canonicalThemeId, customThemesSchema, COMPATIBLE_PRESETS, DEFAULT_DESIGN, DESIGN_IDS, DESIGN_PALETTE, DEV_AI_PROVIDERS, fitsMode, isDesignId, isStyleFont, JEV_DEFAULT_MODEL, managedRuns, SUMMARY_DEFAULT_MODEL, textRef, type DevAiKeys, themeMode, upgradeThemeTokens, type AiTaskName, type AiTaskTarget, type CustomTheme, type TextRef, type ThemeMode } from "@terno/core";
import type { AiProfile, AiSettings, AppSettings, ManagedAi, SettingsPatch } from "@terno/core/rpc";
import { DEFAULT_AGENTS, DEFAULT_DATED, DEFAULT_TODAY, editSpaces, FAVORITES_MAX, NUDGE_DEFAULT, UNDO_SEND_DEFAULT, withoutAccount, PEOPLE_PINNED_MAX, peoplePins, personKey, type AgentsSetting, type PeoplePinEdit, type PersonPin, type FavoriteFolder, type Space, type SpaceEdit, type SpaceEditError, type SpaceEditResult } from "@terno/core";
import { isLanguageSetting, L, type Localized } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import { unreadableSecrets } from "./keychain";
import type { ProAccess } from "./pro/types";

/** The part of the store settings live in. */
export type SettingsStore = Pick<MailStore, "settings" | "secrets">;

/**
 * Plan 348: a read-modify-write of a settings key that also records its synced values for the account's other devices,
 * in the same unit (`SyncRecorder`). Commands take one only for the person's own changes: never for what another device
 * set (remote mode) or for this Mac's own clean-ups (an account removed, a folder gone in another app).
 */
export interface SyncedWrite {
  update<T, R>(store: Pick<MailStore, "settings">, key: string, fallback: T, fn: (current: T) => { value: T; result: R }): Promise<R>;
}

/** without a recorder: the store's own unit */
const plainWrite: SyncedWrite = { update: (store, key, fallback, fn) => store.settings.update(key, fallback, fn) };

export type General = Omit<AppSettings, "ai">;

/** What is persisted under settings.app. The renderer only ever sees AppSettings. */
export interface StoredSettings extends Partial<General> {
  ai?: {
    provider?: AiProviderId;
    profiles?: Partial<Record<AiProviderId, AiProfile>>;
    /** observed by Test connection (or a ladder downgrade), per provider + endpoint + model */
    capabilities?: Record<string, Capabilities>;
    /** plan 131's per-task choice: kept as it was stored, read by nothing since plan 168 */
    tasks?: Partial<Record<AiTaskName, AiTaskTarget>>;
    monthlyLimitUsd?: number;
    /**
     * plan 298 (revision 7): Pro ran here, so once it ends the user's own provider waits for their word before any mail
     * goes to it; their yes (or setting their AI up again) clears it
     */
    afterPro?: boolean;
  };
  /** plan 123: a Google client of the user's own (before it); dropped on read */
  gmailClientId?: string;
  /** plan 22's photos from Google, removed by plan 258 with the contacts scopes; dropped on read */
  googlePhotos?: unknown;
  googlePhotosPending?: unknown;
  /** plan 18's ghost text switch, removed with the feature by plan 316; dropped on read */
  composeSuggestions?: unknown;
  /** pre-v3 shape, mapped on read */
  aiProvider?: "anthropic" | "fake" | "none";
  aiModel?: string;
  /** plan 15: 2 once the move to designs happened (see migrateAppearance) */
  appearanceVersion?: number;
  /** plan 37: 1 once local mode stopped deciding remote images (see migrateRemoteImages) */
  remoteImagesVersion?: number;
  /** plan 78: 1 once local mode stopped deciding error reports (see migrateErrorReports) */
  errorReportsVersion?: number;
  /** plan 97: 1 once local mode stopped deciding the network (see migrateLocalMail) */
  localMailVersion?: number;
  /** plan 134: 1 once a switch that was on before it sent more mail was turned off (see stampSmartCategorize) */
  smartCategorizeVersion?: number;
  /** before plan 183: whether agents could send (mapped on read, see migrateAgents) */
  allowAgentSend?: boolean;
  /** plan 183: 1 once agents became a choice (see migrateAgents) */
  agentsVersion?: number;
}

export const APPEARANCE_VERSION = 3;

/**
 * Plan 15 (v2): everyone moves to the full Lumen look (Lumen and its own
 * colors): the user asked for it to be the default. A palette chosen before is
 * remembered as "previous", one click away under Colors, but no longer
 * applied. Plan 98 (v3): new installs defaulted to the GitHub palettes; a
 * profile that already existed kept what it showed ("design" where it never
 * chose). Since plan 358 a new install's default is "design" too. `fresh` is read from the raw stored object, before any migration
 * adds a field. Pure: reads apply it until the next write persists it.
 */
export function migrateAppearance(s: StoredSettings, fresh = Object.keys(s).length === 0): StoredSettings {
  const version = s.appearanceVersion ?? 0;
  if (version >= APPEARANCE_VERSION) return s;
  let next = s;
  if (version < 2) {
    const { lightTheme, darkTheme, design: _d, ...rest } = next;
    const previous = (id: string | undefined) => (id && id !== DESIGN_PALETTE ? canonicalThemeId(id) : null);
    next = { ...rest, previousLightTheme: previous(lightTheme), previousDarkTheme: previous(darkTheme) };
  }
  if (!fresh) next = { ...next, lightTheme: next.lightTheme ?? DESIGN_PALETTE, darkTheme: next.darkTheme ?? DESIGN_PALETTE };
  return { ...next, appearanceVersion: APPEARANCE_VERSION };
}

export const REMOTE_IMAGES_VERSION = 1;

/**
 * Plan 37: local mode no longer decides remote images. A profile in local
 * mode that stored "always" (chosen while connected) showed the switch off and
 * loaded nothing; it keeps that: "ask". Pure, like migrateAppearance: reads
 * apply it until the next write persists it with the marker.
 */
export function migrateRemoteImages(s: StoredSettings): StoredSettings {
  if ((s.remoteImagesVersion ?? 0) >= REMOTE_IMAGES_VERSION) return s;
  const local = s.localMode ?? DEFAULT_SETTINGS.localMode;
  return { ...s, ...(local && s.remoteImages === "always" ? { remoteImages: "ask" as const } : {}), remoteImagesVersion: REMOTE_IMAGES_VERSION };
}

export const ERROR_REPORTS_VERSION = 1;

/**
 * Plan 78: local mode no longer decides error reports. A profile in local
 * mode that stored "always" (chosen while connected) showed "never" and sent
 * nothing; it doesn't start sending silently: "ask". Pure, like the others.
 */
export function migrateErrorReports(s: StoredSettings): StoredSettings {
  if ((s.errorReportsVersion ?? 0) >= ERROR_REPORTS_VERSION) return s;
  const local = s.localMode ?? DEFAULT_SETTINGS.localMode;
  return { ...s, ...(local && s.errorReports === "always" ? { errorReports: "ask" as const } : {}), errorReportsVersion: ERROR_REPORTS_VERSION };
}

export const LOCAL_MAIL_VERSION = 1;

/**
 * Plan 97: local mode means Terno keeps its copy of your mail here; it no
 * longer blocks cloud AI. A cloud provider chosen before local mode was
 * turned on was paused, not in use: it doesn't start sending mail text on
 * its own. It goes back to "none" (its profile and saved key stay, so
 * choosing it again is one click), and so does AI categorizing. Pure, like
 * the others.
 */
export function migrateLocalMail(s: StoredSettings): StoredSettings {
  if ((s.localMailVersion ?? 0) >= LOCAL_MAIL_VERSION) return s;
  const local = s.localMode ?? DEFAULT_SETTINGS.localMode;
  const provider = s.ai?.provider ?? s.aiProvider;
  const profile = provider ? s.ai?.profiles?.[provider] : undefined;
  // what local mode let through: an endpoint on this Mac (a local kind pointed elsewhere was blocked too; a custom
  // name that resolved to loopback can't be told apart here, and is cleared: the safe side, Codex review R1)
  const paused = local && provider !== undefined && provider !== "none" && !isLocalProvider({ id: provider, baseURL: profile?.baseURL, preset: profile?.preset });
  if (!paused) return { ...s, localMailVersion: LOCAL_MAIL_VERSION };
  const { aiProvider: _p, aiModel: _m, ...rest } = s;
  return { ...rest, ai: { ...s.ai, provider: "none" }, aiCategorize: false, localMailVersion: LOCAL_MAIL_VERSION };
}

export const AGENTS_VERSION = 1;

/**
 * Plan 183: agents became the user's choice, stamped once. A profile without
 * the stamp takes the default (on, read only: owner, 2026-11-24), whatever it
 * allowed before: the least an agent can do, and a profile seeded before its
 * first start (the demo, the smokes) behaves like a fresh one. Pure, like the others.
 */
export function migrateAgents(s: StoredSettings): StoredSettings {
  if ((s.agentsVersion ?? 0) >= AGENTS_VERSION) return s;
  const { allowAgentSend: _old, ...rest } = s;
  return { ...rest, agents: DEFAULT_AGENTS, agentsVersion: AGENTS_VERSION };
}

/**
 * Plan 211: the offers are gone, and their answers aren't shown: an install's answers are carried over once, at startup,
 * as the accounts already checked (`upgradeChecks`). They stay in the row as written (Codex code review, round 2: dropped
 * on a write, an upgrade that failed and ran again after a settings change would read no answer and check what was
 * declined); only what's read leaves them out.
 */
export function withoutOffers(s: StoredSettings): StoredSettings {
  const dated = s.dated as (StoredSettings["dated"] & { scanAnswered?: unknown; offerDismissed?: unknown }) | undefined;
  const followups = s.followups as (StoredSettings["followups"] & { scanAnswered?: unknown }) | undefined;
  if (!(dated && ("scanAnswered" in dated || "offerDismissed" in dated)) && !(followups && "scanAnswered" in followups)) return s;
  const out = { ...s };
  if (dated) {
    const { scanAnswered: _a, offerDismissed: _d, ...rest } = dated;
    out.dated = rest as NonNullable<StoredSettings["dated"]>;
  }
  if (followups) {
    const { scanAnswered: _a, ...rest } = followups;
    out.followups = rest as NonNullable<StoredSettings["followups"]>;
  }
  return out;
}

/** Plan 211 (revision 10): whether the stored install answered each check's offer (yes or no), from the row as written. */
export async function readOfferAnswers(store: Pick<SettingsStore, "settings">): Promise<{ dated: boolean; followups: boolean }> {
  const raw = await store.settings.get<{ dated?: { scanAnswered?: unknown }; followups?: { scanAnswered?: unknown } }>("app", {});
  return { dated: raw.dated?.scanAnswered === true, followups: raw.followups?.scanAnswered === true };
}

/** Every read-time migration, in order. */
export function migrate(s: StoredSettings): StoredSettings {
  const fresh = Object.keys(s).length === 0;
  return migrateAgents(migrateLocalMail(migrateErrorReports(migrateRemoteImages(migrateAppearance(s, fresh)))));
}

export const DEFAULT_SETTINGS: General = {
  devAi: false,
  // new installs start local; migration v3 writes false for installs that predate it
  localMode: true,
  theme: "system",
  // plan 358: Atelier in its own colors (plan 98 had Lumen in the GitHub palettes)
  design: DEFAULT_DESIGN,
  lightTheme: DESIGN_PALETTE,
  darkTheme: DESIGN_PALETTE,
  previousLightTheme: null,
  previousDarkTheme: null,
  designPalettes: {},
  designFonts: {},
  motionMs: 75,
  htmlMailAppearance: "auto",
  customThemes: [],
  density: "comfortable",
  // plan 24: nothing changes for anyone who doesn't choose List
  layout: "split",
  // plan 187: one line, as before
  previewLines: 1,
  // plan 423: the phone's own, two lines as its rows always had (owner 2026-12-12)
  phonePreviewLines: 2,
  // plan 427: the sender's line over the subject (owner 2026-12-12)
  phoneSenderLine: "above",
  // plan 454: rows, as before (owner 2026-12-14: cards off by default)
  phoneListCards: false,
  // plan 530: off (owner 2026-12-21)
  phoneFunMode: false,
  // plan 455: today's swipes (plan 397): right reads or unreads, left archives
  phoneSwipeRight: "read",
  phoneSwipeLeft: "archive",
  remoteImages: "ask",
  // plan 183: on at read until the user turns agents off (owner, 2026-11-24)
  agents: DEFAULT_AGENTS,
  syncWindowDays: 180,
  autoCategorize: "auto",
  aiCategorize: false,
  aiCategorizeWidened: false,
  // plan 157: on with AI; the worker reads `summaryCanRun` and the switch, so this alone sends nothing
  summaries: { enabled: true, enabledAt: null },
  ask: { enabled: true },
  replies: { enabled: false },
  today: DEFAULT_TODAY,
  // plan 211: on by default wherever AI runs (the workers read the AI gate, so this alone sends nothing); a stored false stays
  followups: { enabled: true, enabledAt: null, nudgeAfterDays: NUDGE_DEFAULT },
  // plan 211: on by default too (plan 204 had it off, with Today's header offering it)
  dated: DEFAULT_DATED,
  errorReports: "ask",
  // new installs follow the system: English unless it's a language Terno ships
  language: "system",
  // plan 158: on until turned off: a send is the action people regret most
  undoSend: true,
  undoSendSeconds: UNDO_SEND_DEFAULT,
  // plan 188: on until turned off (Settings → General)
  characterKeys: true,
  // plan 170: like Mail's, on until turned off
  sendSound: true,
  // plan 444: off until turned on (Settings → General → Sounds)
  uiSounds: false,
  // plan 505: off until turned on (Settings → AI)
  hideAi: false,
  // plan 333: on until turned off (Settings → General)
  tips: true,
  // plan 22: website icons are on in either mode until turned off
  senderIcons: true,
  // plan 328: off until the user turns it on and macOS grants access (a profile from before it reads off too)
  contactPhotos: false,
  // plan 107: folders below Starred
  favoriteFolders: [],
  // plan 326: off until turned on (Settings → Spaces)
  useSpaces: false,
  spaces: [],
  // plan 41: like Mail, the count and the notifications are on until turned off
  dockBadge: true,
  // plan 475 §11: off until turned on (Settings → Calendar), on each device
  calendarEnabled: false,
  addAccountCalendar: null,
  calendarDefaults: { calendarId: null, duration: 60, reminder: null, weekStart: null, zone: null },
  calendarWorkHours: {
    enabled: false,
    days: Array.from({ length: 7 }, (_, i) => ({ enabled: i > 0 && i < 6, start: 540, end: 1080 })),
  },
  // plan 207: asked once What matters is offered; until then the Inbox
  firstScreen: null,
  // with What matters first, the Inbox's number goes until this is turned on
  keepInboxCount: false,
  // the owner: off until turned on (Settings → Accounts)
  accountCounts: false,
  notifications: true,
  notificationPreview: true,
  phoneMailPush: false,
  // plan 443: the sidebar's Accounts open, none kept while collapsed
  sidebarAccountsFolded: false,
  sidebarPinnedAccounts: [],
  // plan 456: nobody pinned to People's top
  peoplePinned: [],
};

const DEFAULT_PROVIDER: AiProviderId = "none";
const DEFAULT_PROFILES: Partial<Record<AiProviderId, AiProfile>> = {
  anthropic: { model: DEFAULT_ANTHROPIC_MODEL },
  openai: { model: "" },
  ollama: { model: "" },
  lmstudio: { model: "" },
  compatible: { model: "", preset: "custom" },
  jev: { model: JEV_DEFAULT_MODEL },
  fake: { model: "demo" },
};

/** Background AI's monthly ceiling until the user sets another: plenty for normal use, far from a surprise bill. */
export const DEFAULT_MONTHLY_LIMIT_USD = 10;

/** The last 4 characters of each saved key, so the UI can say which key is stored without ever seeing it. */
const KEY_HINTS = "ai:keyHints";
/** The endpoint origin each saved key was saved (or confirmed) for: a key never goes anywhere else. */
const KEY_ORIGINS = "ai:keyOrigins";

/** Where a provider profile sends its requests (and so its key), as an origin. */
export function endpointOrigin(provider: AiProviderId, profile: Pick<AiProfile, "baseURL" | "preset"> | undefined): string | null {
  const url = resolveBaseURL({ id: provider, baseURL: profile?.baseURL, preset: profile?.preset });
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function keyOrigins(store: SettingsStore): Promise<Record<string, string>> {
  return store.settings.get<Record<string, string>>(KEY_ORIGINS, {});
}

export async function bindKeyOrigin(store: SettingsStore, secretName: string, origin: string | null): Promise<void> {
  await store.settings.update<Record<string, string>, void>(KEY_ORIGINS, {}, (origins) => {
    const next = { ...origins };
    if (origin) next[secretName] = origin;
    else delete next[secretName];
    return { value: next, result: undefined };
  });
}

/**
 * Keys saved before origins were recorded are bound to the endpoint they
 * serve now. Runs before anything can change an endpoint (a settings
 * change, an import), so an unbound key at use time still points where the
 * user saved it.
 */
export async function pinKeyOrigins(store: SettingsStore): Promise<void> {
  const s = await stored(store);
  const { profiles } = aiState(s, false);
  const origins = await keyOrigins(store);
  const missing: [string, string][] = [];
  for (const provider of AI_PROVIDER_IDS) {
    const presets = provider === "compatible" ? COMPATIBLE_PRESETS : [undefined];
    for (const preset of presets) {
      const name = keySecretName(provider, preset);
      if (origins[name] || !(await store.secrets.has(name))) continue;
      const profile = profiles[provider];
      const own = provider !== "compatible" || (profile?.preset ?? "custom") === preset ? profile : { preset };
      const origin = endpointOrigin(provider, own);
      if (origin) missing.push([name, origin]);
    }
  }
  for (const [name, origin] of missing) await bindKeyOrigin(store, name, origin);
}

async function stored(store: Pick<SettingsStore, "settings">): Promise<StoredSettings> {
  return migrate(await store.settings.get<StoredSettings>("app", {}));
}

export function capabilityKey(provider: AiProviderId, profile: AiProfile): string {
  return [provider, profile.preset ?? "", profile.baseURL ?? "", profile.model].join("|");
}

function aiState(s: StoredSettings, hasLegacyKey: boolean) {
  // pre-v3 installs that saved an Anthropic key without ever touching the selector were using Anthropic (the old default)
  const legacy = s.aiProvider ?? (hasLegacyKey ? "anthropic" : DEFAULT_PROVIDER);
  const provider: AiProviderId = s.ai?.provider ?? legacy;
  const profiles: Partial<Record<AiProviderId, AiProfile>> = { ...DEFAULT_PROFILES, ...s.ai?.profiles };
  if (!s.ai?.profiles?.anthropic && s.aiModel) profiles.anthropic = { model: s.aiModel };
  return { provider, profiles, capabilities: s.ai?.capabilities ?? {} };
}

/** Read on every ingestion slice: skips the AI and key lookups readSettings does. */
export async function readAutoCategorize(store: SettingsStore): Promise<AppSettings["autoCategorize"]> {
  return (await stored(store)).autoCategorize ?? DEFAULT_SETTINGS.autoCategorize;
}

/** Plan 41: the Dock badge and notifications, read at start and when settings change; plan 207: which number the badge shows. */
export async function readAttention(store: SettingsStore): Promise<Pick<AppSettings, "dockBadge" | "firstScreen" | "notifications" | "notificationPreview">> {
  const s = await stored(store);
  return {
    dockBadge: s.dockBadge ?? DEFAULT_SETTINGS.dockBadge,
    firstScreen: s.firstScreen ?? DEFAULT_SETTINGS.firstScreen,
    notifications: s.notifications ?? DEFAULT_SETTINGS.notifications,
    notificationPreview: s.notificationPreview ?? DEFAULT_SETTINGS.notificationPreview,
  };
}

/** Plan 475: Calendar's switch on this device, read by every calendar call (light: no secrets). */
export async function readCalendarEnabled(store: SettingsStore): Promise<boolean> {
  return (await stored(store)).calendarEnabled ?? DEFAULT_SETTINGS.calendarEnabled;
}

/** Local mode alone: read on every outbound request, so it skips everything else. */
export async function readLocalMode(store: SettingsStore): Promise<boolean> {
  return (await stored(store)).localMode ?? DEFAULT_SETTINGS.localMode;
}

/** Plan 183: whether agents are on and at which level; light (no secrets), since the gate reads it on every agent call. */
export async function readAgents(store: SettingsStore): Promise<AgentsSetting> {
  return { ...DEFAULT_AGENTS, ...(await stored(store)).agents };
}

/** Plan 22: whether website icons may be fetched: in either mode, unless the user turned them off. */
export async function readSiteIcons(store: SettingsStore): Promise<boolean> {
  return (await stored(store)).senderIcons ?? DEFAULT_SETTINGS.senderIcons;
}

/** Plan 328: whether Photos from Contacts is on (the stored switch; the host may still have no source). */
export async function readContactPhotos(store: SettingsStore): Promise<boolean> {
  return (await stored(store)).contactPhotos ?? DEFAULT_SETTINGS.contactPhotos;
}

/** Plan 328: the switch, written by `contactPhotos.enable` once macOS granted access, or off when access was lost. */
export async function setContactPhotos(store: SettingsStore, on: boolean): Promise<void> {
  await store.settings.update<StoredSettings, void>("app", {}, (raw) => ({ value: { ...migrate(raw), contactPhotos: on }, result: undefined }));
}

/** Plan 107: the folders below Starred, in the order added. */
export async function readFavoriteFolders(store: SettingsStore): Promise<FavoriteFolder[]> {
  return (await stored(store)).favoriteFolders ?? [];
}

/** Plan 326: the spaces, in their order. */
export async function readSpaces(store: SettingsStore): Promise<Space[]> {
  return (await stored(store)).spaces ?? [];
}

/**
 * Plan 326: one change to the spaces, read and written in one turn of the stored settings (another window's change made
 * meanwhile stays). Null when it changed nothing (a removed account no space held).
 */
export async function editStoredSpaces(store: SettingsStore, change: { edit: SpaceEdit; live: ReadonlySet<number>; newId: () => string } | { removedAccount: number }, sync: SyncedWrite = plainWrite): Promise<SpaceEditResult | { error: SpaceEditError } | null> {
  return sync.update<StoredSettings, SpaceEditResult | { error: SpaceEditError } | null>(store, "app", {}, (raw) => {
    const s = migrate(raw);
    const list = s.spaces ?? [];
    if ("removedAccount" in change) {
      const next = withoutAccount(list, change.removedAccount);
      return next ? { value: { ...s, spaces: next }, result: { spaces: next, space: null, index: -1 } } : { value: s, result: null };
    }
    const r = editSpaces(list, change.edit, change.live, change.newId);
    return "error" in r ? { value: s, result: r } : { value: { ...s, spaces: r.spaces }, result: r };
  });
}

/**
 * Plan 456: one person pinned to People's top or not, read and written in one turn of the stored settings (a pin made
 * meanwhile in another window or on another device stays). Pinning puts them first, or at `at` (Undo of an unpin); one
 * pinned already stays where they are. `at` answers where an unpinned one was (-1: they weren't); `pin`, the record added
 * or taken away (an Undo puts back that one, not another spelling of their address); `changed` false: nothing to undo.
 * "full": past the cap, nothing changed.
 */
export async function editPeoplePins(store: SettingsStore, pin: PersonPin, on: boolean, at: number | undefined, sync: SyncedWrite = plainWrite): Promise<PeoplePinEdit | "full"> {
  return sync.update<StoredSettings, PeoplePinEdit | "full">(store, "app", {}, (raw) => {
    const s = migrate(raw);
    const list = peoplePins(s.peoplePinned) ?? [];
    const key = personKey(pin.email);
    const was = list.findIndex((p) => personKey(p.email) === key);
    if (on) {
      if (was >= 0) return { value: s, result: { pins: list, at: was, changed: false } };
      if (list.length >= PEOPLE_PINNED_MAX) return { value: s, result: "full" };
      const [kept] = peoplePins([pin]) ?? [];
      if (!kept) return { value: s, result: { pins: list, at: -1, changed: false } };
      const i = Math.min(at ?? 0, list.length);
      const pins = [...list.slice(0, i), kept, ...list.slice(i)];
      return { value: { ...s, peoplePinned: pins }, result: { pins, at: i, changed: true, pin: kept } };
    }
    if (was < 0) return { value: s, result: { pins: list, at: -1, changed: false } };
    const pins = list.filter((_, i) => i !== was);
    return { value: { ...s, peoplePinned: pins }, result: { pins, at: was, changed: true, pin: list[was] } };
  });
}

const sameFavorite = (a: FavoriteFolder, b: FavoriteFolder) => a.accountId === b.accountId && a.folder === b.folder && a.view === b.view;

/**
 * Plan 107: one folder (or standard row) below Starred, or not: never twice, at most FAVORITES_MAX, in the order added.
 * Ones `live` says are gone (deleted or renamed in another app) go first (Codex code review #8: 50 of them, invisible,
 * filled the limit for good).
 */
export async function setFavoriteFolder(store: SettingsStore, target: FavoriteFolder, on: boolean, live: (f: FavoriteFolder) => boolean = () => true, sync: SyncedWrite = plainWrite): Promise<FavoriteFolder[]> {
  return sync.update<StoredSettings, FavoriteFolder[]>(store, "app", {}, (raw) => {
    const s = migrate(raw);
    const list = (s.favoriteFolders ?? []).filter(live);
    const rest = list.filter((f) => !sameFavorite(f, target));
    if (on && rest.length === list.length && list.length >= FAVORITES_MAX) throw new SettingsError(L("errors.folder.favoritesMax", { max: FAVORITES_MAX }));
    const next = on ? (rest.length === list.length ? [...list, target] : list) : rest;
    return { value: { ...s, favoriteFolders: next }, result: next };
  });
}

/**
 * Plan 107: favorites follow an account's folders: `renamed` keys move (an IMAP rename gives a folder a new key), and
 * the `deleted` ones go, or all of a removed account's (`deleted: "all"`). `listed`: the account's whole list as just
 * stored (its authoritative catalog): one of its own folders not in it went in another app, and goes too (Codex code
 * review round 24 #3: invisible, it still counted toward the limit when another account's folder was favorited).
 * Nothing is written when none is touched (null). `sync`: the person's own rename or deletion here is recorded for the
 * account's other devices (plan 348's code review, A14); a removed account's clean-up stays this Mac's.
 */
export async function followFavoriteFolders(store: SettingsStore, accountId: number, change: { renamed?: readonly { from: string; to: string }[]; deleted?: readonly string[] | "all"; listed?: ReadonlySet<string> }, sync: SyncedWrite = plainWrite): Promise<FavoriteFolder[] | null> {
  // a pass with nothing to follow reads and writes nothing more (it runs on every one that stores a list)
  if (!change.renamed?.length && !change.deleted?.length) {
    const listed = change.listed;
    if (!listed || (await readFavoriteFolders(store)).every((f) => f.accountId !== accountId || f.folder === null || listed.has(f.folder))) return null;
  }
  return sync.update<StoredSettings, FavoriteFolder[] | null>(store, "app", {}, (raw) => {
    const s = migrate(raw);
    const list = s.favoriteFolders ?? [];
    const moved = new Map(change.renamed?.map((m) => [m.from, m.to]));
    const gone = change.deleted === "all" ? null : new Set(change.deleted);
    let touched = false;
    const next: FavoriteFolder[] = [];
    for (const f of list) {
      if (f.accountId !== accountId) { next.push(f); continue; }
      if (gone === null || (f.folder !== null && gone.has(f.folder))) { touched = true; continue; }
      const to = f.folder !== null ? moved.get(f.folder) : undefined;
      const kept = to === undefined || to === f.folder ? f : { ...f, folder: to };
      if (change.listed && kept.folder !== null && !change.listed.has(kept.folder)) { touched = true; continue; }
      if (kept !== f) touched = true;
      // once each, whichever way it got there: a stale favorite left under the new key (its folder went in another app
      // before the list was read again) is the moved one's twin (Codex code review round 16 #2: kept beside it)
      if (next.some((n) => sameFavorite(n, kept))) { touched = true; continue; }
      next.push(kept);
    }
    return touched ? { value: { ...s, favoriteFolders: next }, result: next } : { value: s, result: null };
  });
}

/** What the host enforces outside the backend: the network fence and whether error reports may go. */
export async function readPolicy(store: SettingsStore): Promise<{ localMode: boolean; errorReports: AppSettings["errorReports"]; language: AppSettings["language"] }> {
  const s = await stored(store);
  return { localMode: s.localMode ?? DEFAULT_SETTINGS.localMode, errorReports: s.errorReports ?? DEFAULT_SETTINGS.errorReports, language: languageOf(s) };
}

/** A stored language Terno no longer ships (or garbage) reads as "system". */
function languageOf(s: StoredSettings): AppSettings["language"] {
  return isLanguageSetting(s.language) ? s.language : DEFAULT_SETTINGS.language;
}

/**
 * Theme ids saved under their Única names read as their successors; a stored
 * id that no longer resolves (or is of the other mode) falls back to "Style
 * colors"; a remembered previous palette that no longer resolves is forgotten.
 * A style's kept palettes read like the slots, and a style that's gone goes.
 */
function resolveThemes(g: General): General {
  // (plan 194: and a retired token under its successor, so a theme saved before keeps its colors)
  const customThemes = g.customThemes.map((t) => ({ ...t, extends: canonicalThemeId(t.extends) as CustomTheme["extends"], tokens: upgradeThemeTokens(t.tokens) }));
  const pick = (id: string, mode: ThemeMode) => (fitsMode(canonicalThemeId(id), mode, customThemes) ? canonicalThemeId(id) : DESIGN_PALETTE);
  const previous = (id: string | null, mode: ThemeMode) => (id && id !== DESIGN_PALETTE && themeMode(canonicalThemeId(id), customThemes) === mode ? canonicalThemeId(id) : null);
  return {
    ...g,
    customThemes,
    design: isDesignId(g.design) ? g.design : DEFAULT_DESIGN,
    lightTheme: pick(g.lightTheme, "light"),
    darkTheme: pick(g.darkTheme, "dark"),
    previousLightTheme: previous(g.previousLightTheme, "light"),
    previousDarkTheme: previous(g.previousDarkTheme, "dark"),
    designPalettes: Object.fromEntries(
      DESIGN_IDS.flatMap((d) => {
        const kept = g.designPalettes[d];
        return kept ? [[d, { light: pick(kept.light, "light"), dark: pick(kept.dark, "dark") }]] : [];
      }),
    ),
    // plan 245: a style or font that's gone goes, as does a family that isn't a plain name (plan 248); the style draws its own
    designFonts: Object.fromEntries(DESIGN_IDS.flatMap((d) => (isStyleFont(g.designFonts?.[d]) ? [[d, g.designFonts[d]]] : []))),
  };
}

const KEY_SUMMARY_PROVIDERS = ["anthropic", "openai", "jev"] as const;

/** The named providers' keys, for rows that offer another provider than the current one. */
function keySummary(
  profiles: Partial<Record<AiProviderId, AiProfile>>,
  origins: Record<string, string>,
  unreadable: Set<string>,
  hints: Record<string, string>,
  hasSecret: ReadonlyMap<string, boolean>,
): AiSettings["keys"] {
  const out: AiSettings["keys"] = {};
  for (const provider of KEY_SUMMARY_PROVIDERS) {
    const secret = keySecretName(provider);
    const bound = origins[secret] ?? null;
    // plan 168: each key's own state, since any of them may be the one a job routes to (as the configured one's below)
    out[provider] = { hasKey: hasSecret.get(secret) === true, keyHint: hints[secret] ?? null, keyUnreadable: unreadable.has(secret), keyOrigin: bound, keyConfirmed: bound === null || bound === endpointOrigin(provider, profiles[provider]) };
  }
  return out;
}

/**
 * Plan 134: the switch now sends all new mail nothing else placed, with samples from the user's categories, where it
 * used to send only what the engine was unsure of. Whoever turned it on agreed to the narrower thing: off, once, with a
 * line in Settings → Categories. At boot, before any sync, since no mail may go in between.
 */
export async function stampSmartCategorize(store: SettingsStore): Promise<void> {
  const raw = await store.settings.get<StoredSettings>("app", {});
  if (raw.smartCategorizeVersion === 1) return;
  // an empty row is how a new install is told from an old one (migrateAppearance), and it has no switch to reset:
  // turning the switch on later stamps it (patchedSettings)
  if (Object.keys(raw).length === 0) return;
  await store.settings.update<StoredSettings, void>("app", {}, (latest) => {
    // the user may have turned it on since the read above: that's the new switch, and stays
    if (latest.smartCategorizeVersion === 1) return { value: latest, result: undefined };
    // only the stamp: read-time migrations stay unwritten until a write of the user's
    const wasOn = migrate(latest).aiCategorize === true;
    return { value: { ...latest, smartCategorizeVersion: 1, ...(wasOn ? { aiCategorize: false, aiCategorizeWidened: true } : {}) }, result: undefined };
  });
}

/** One read, for ingest's question on a live slice. */
export async function readSmartCategorize(store: SettingsStore): Promise<boolean> {
  const s = await stored(store);
  return s.hideAi !== true && s.aiCategorize === true && (s.autoCategorize ?? DEFAULT_SETTINGS.autoCategorize) !== "off";
}

/** Plan 146: a local build's keys, by store, since all that reads settings has one and none of it may miss them. */
const devAiByStore = new WeakMap<SettingsStore, DevAiKeys>();

export function provideDevAi(store: SettingsStore, keys: DevAiKeys): void {
  devAiByStore.set(store, keys);
}

/** Plan 298: Pro as the AI sees it, by store as Dev mode's keys are: everything that reads settings reads Terno AI's state. */
const proByStore = new WeakMap<SettingsStore, ProAccess>();

export function provideProAccess(store: SettingsStore, pro: ProAccess): void {
  proByStore.set(store, pro);
}

export const MANAGED_OFF: ManagedAi = { state: "off", pausedUntil: null };

/** Plan 298 (revisions 7 and 8): Terno AI's readiness, from Pro, the user's yes and the guard's pause. Never a cloud call. */
export function managedAiState(pro: ProAccess | null | undefined): ManagedAi {
  if (!pro?.isPro()) return MANAGED_OFF;
  if (!pro.managedConsent()) return { state: "needsConsent", pausedUntil: null };
  // null once the pause is over, by Pro's own clock
  const until = pro.pausedUntil();
  return until !== null ? { state: "paused", pausedUntil: until } : { state: "on", pausedUntil: null };
}

export function managedAi(store: SettingsStore): ManagedAi {
  return managedAiState(proByStore.get(store));
}

/** Plan 298 (revision 7): Pro is on here: when it ends, the user's own provider waits for their word. */
export async function rememberPro(store: SettingsStore): Promise<void> {
  if ((await stored(store)).ai?.afterPro) return;
  // migrated first, as every write is: a raw field in an empty row would make a new install read as an old one (its
  // palettes turned to the style's own, migrateAppearance) the moment Pro starts
  await store.settings.update<StoredSettings, void>("app", {}, (raw) => {
    const s = migrate(raw);
    return { value: { ...s, ai: { ...s.ai, afterPro: true } }, result: undefined };
  });
}

/** The user said their own provider may have their mail again (or set it up again). */
export async function confirmOwnAi(store: SettingsStore): Promise<void> {
  if (!(await stored(store)).ai?.afterPro) return;
  await store.settings.update<StoredSettings, void>("app", {}, (raw) => {
    const s = migrate(raw);
    const { afterPro: _was, ...ai } = s.ai ?? {};
    return { value: { ...s, ai }, result: undefined };
  });
}

const OWN_CONFIRM: ManagedAi = { state: "ownNeedsConfirm", pausedUntil: null };

/**
 * Plan 150: the renderer's `aiAllowed`: a local build's AI runs only with Dev mode's switch on. No read off a local build.
 * Plan 298: Terno AI runs whatever the switch says (a local build pointed at a local cloud is how Pro is tried).
 * Plan 505: none of it while AI is hidden.
 */
export function isAiAllowed(store: SettingsStore, s: Pick<StoredSettings, "hideAi" | "devAi">): boolean {
  return s.hideAi !== true && (!devAiByStore.has(store) || managedRuns({ managed: managedAi(store) }) || s.devAi === true);
}

export async function aiAllowed(store: SettingsStore): Promise<boolean> {
  return isAiAllowed(store, await stored(store));
}

/** Plan 505: AI is hidden; light, since every AI task asks it. */
export async function readAiHidden(store: SettingsStore): Promise<boolean> {
  return (await stored(store)).hideAi === true;
}

/** The environment's keys while Dev mode's switch is on; null for everyone else, whatever is stored. */
export async function activeDevAi(store: SettingsStore): Promise<DevAiKeys | null> {
  const keys = devAiByStore.get(store);
  return keys && (await stored(store)).devAi === true ? keys : null;
}

/** Plan 146 §1: the environment's keys over the saved settings, which it leaves as they are; `routeFor` routes them as Pro's (plan 168). */
function withDevAi(ai: AiSettings, keys: DevAiKeys): AiSettings {
  const provider = keys.anthropic ? "anthropic" : keys.openai ? "openai" : "none";
  const profiles = { ...ai.profiles };
  // no saved endpoint: these keys go only to their provider
  for (const id of DEV_AI_PROVIDERS) if (profiles[id]) profiles[id] = { model: profiles[id].model };
  profiles.anthropic = { model: profiles.anthropic?.model || DEFAULT_ANTHROPIC_MODEL };
  profiles.openai = { model: profiles.openai?.model || SUMMARY_DEFAULT_MODEL };
  const summary = (id: (typeof DEV_AI_PROVIDERS)[number]) => ({ hasKey: Boolean(keys[id]), keyHint: null, keyUnreadable: false, keyOrigin: null, keyConfirmed: true });
  return {
    ...ai,
    fromEnv: true,
    provider,
    model: provider === "none" ? "" : profiles[provider]!.model,
    baseURL: null,
    preset: null,
    hasKey: provider !== "none",
    keyUnreadable: false,
    keyHint: null,
    keyOrigin: null,
    keyConfirmed: true,
    needsKey: false,
    local: false,
    capabilities: null,
    profiles,
    keys: { anthropic: summary("anthropic"), openai: summary("openai"), jev: summary("jev") },
  };
}

/** Plan 559: AI feature switches gated by `hideAi` (plan 505). */
export type FeatureFlags = Pick<AppSettings, "hideAi" | "aiCategorize" | "summaries" | "ask" | "replies" | "followups" | "dated" | "today">;

/**
 * Plan 505: hidden, each AI feature reads as switched off, so every worker takes its own switch's way: it stops, queues
 * nothing, says nothing, and keeps what it has. What's saved stays as it is, for when AI is shown again.
 */
function hiddenFeatureFlags<T extends Pick<FeatureFlags, "aiCategorize" | "summaries" | "ask" | "replies" | "followups" | "dated" | "today">>(s: T): T {
  return {
    ...s,
    aiCategorize: false,
    summaries: { ...s.summaries, enabled: false },
    ask: { ...s.ask, enabled: false },
    replies: { ...s.replies, enabled: false },
    followups: { ...s.followups, enabled: false },
    dated: { ...s.dated, enabled: false },
    today: { ...s.today, show: false, notify: false, digest: false },
  };
}

function withAiHidden(s: AppSettings): AppSettings {
  return { ...hiddenFeatureFlags(s), ai: { ...s.ai, hidden: true } };
}

/**
 * What every gate reads, with Dev mode's overlay when it's on, and Terno AI's readiness (plan 298), which overlays
 * nothing: what's saved stays as it is, and `routeFor` sends every job to Pro's routing while it runs.
 */
export async function readSettings(store: SettingsStore): Promise<AppSettings> {
  const { settings, afterPro } = await storedView(store);
  const pro = managedAi(store);
  const keys = devAiByStore.get(store);
  // under Pro, Terno AI runs: Dev mode's keys don't stand in for it
  const ai = keys && settings.devAi && pro.state === "off" ? withDevAi(settings.ai, keys) : settings.ai;
  // revision 7: after Pro, what's set up here waits for the user's word; with nothing set up there's nothing to ask
  const managed = pro.state === "off" && afterPro && AI_JOBS.some((job) => aiCanRun(job, ai)) ? OWN_CONFIRM : pro;
  const read = { ...settings, ...(keys ? {} : { devAi: false }), ai: { ...ai, managed } };
  return settings.hideAi ? withAiHidden(read) : read;
}

/** The user's own settings, for what writes them down or works out what they were: an export never records the overlay. */
export async function readStoredSettings(store: SettingsStore): Promise<AppSettings> {
  return (await storedView(store)).settings;
}

async function storedView(store: SettingsStore): Promise<{ settings: AppSettings; afterPro: boolean }> {
  const s = withoutOffers(await stored(store));
  const { aiProvider: _p, aiModel: _m, ai: _ai, appearanceVersion: _v, remoteImagesVersion: _r, errorReportsVersion: _e, localMailVersion: _l, smartCategorizeVersion: _c, gmailClientId: _g, googlePhotos: _gp, googlePhotosPending: _gpp, composeSuggestions: _cs, agentsVersion: _av, allowAgentSend: _as, ...general } = s;
  const anthropicSecret = keySecretName("anthropic");
  // plan 559: reuse the legacy Anthropic check and the active provider's check across keySummary, and read keyHints once
  const legacyAnthropic = s.aiProvider === undefined && !s.ai?.provider ? await store.secrets.has(anthropicSecret) : undefined;
  const { provider, profiles, capabilities } = aiState(s, legacyAnthropic === true);
  const profile = profiles[provider] ?? { model: "" };
  const secret = keySecretName(provider, profile.preset);
  const knownHas = new Map<string, boolean>();
  if (legacyAnthropic !== undefined) knownHas.set(anthropicSecret, legacyAnthropic);
  const neededSecrets = [...new Set([secret, ...KEY_SUMMARY_PROVIDERS.map((p) => keySecretName(p))])].filter((name) => !knownHas.has(name));
  const [origins, unreadable, hints, checkedSecrets] = await Promise.all([
    keyOrigins(store),
    unreadableSecrets(store),
    store.settings.get<Record<string, string>>(KEY_HINTS, {}),
    Promise.all(neededSecrets.map(async (name) => [name, await store.secrets.has(name)] as const)),
  ]);
  for (const [name, present] of checkedSecrets) knownHas.set(name, present);
  const hasKey = knownHas.get(secret) === true;
  const bound = origins[secret] ?? null;
  const ai: AiSettings = {
    provider,
    model: profile.model,
    baseURL: profile.baseURL ?? null,
    preset: profile.preset ?? null,
    hasKey,
    keyUnreadable: unreadable.has(secret),
    keyHint: hints[secret] ?? null,
    keyOrigin: bound,
    // unbound: saved before origins were recorded and its endpoint never changed since (pinKeyOrigins)
    keyConfirmed: bound === null || bound === endpointOrigin(provider, profile),
    needsKey: provider === "anthropic" || provider === "openai" || (provider === "compatible" && (profile?.preset ?? "custom") !== "custom"),
    local: isLocalProvider({ id: provider, baseURL: profile.baseURL, preset: profile.preset }),
    capabilities: capabilities[capabilityKey(provider, profile)] ?? null,
    profiles,
    keys: keySummary(profiles, origins, unreadable, hints, knownHas),
    monthlyLimitUsd: s.ai?.monthlyLimitUsd ?? DEFAULT_MONTHLY_LIMIT_USD,
  };
  return { settings: { ...resolveThemes({ ...DEFAULT_SETTINGS, ...general, language: languageOf(s) }), ai }, afterPro: s.ai?.afterPro === true };
}

export class SettingsError extends Error {
  readonly expected = true;
  /** set when the message is a catalog message (L()): the renderer translates it */
  readonly i18n?: TextRef;
  constructor(message: string | Localized) {
    super(typeof message === "string" ? message : message.message);
    this.name = "SettingsError";
    const i18n = textRef(message);
    if (i18n) this.i18n = i18n;
  }
}

/**
 * Applies a settings patch. Selecting a cloud provider while local mode is on
 * is refused; turning local mode on with a cloud provider keeps it dormant.
 */
export async function updateSettings(store: SettingsStore, patch: SettingsPatch, now: number = Date.now(), sync: SyncedWrite = plainWrite): Promise<AppSettings> {
  // plan 298 (revision 8): under Pro the providers are kept as they were, refused here, not only hidden
  if (patch.ai && managedAi(store).state !== "off") throw new SettingsError(L("errors.ai.managed.providersLocked"));
  if (patch.ai) await pinKeyOrigins(store);
  const hasLegacyKey = await store.secrets.has(keySecretName("anthropic"));
  await sync.update<StoredSettings, void>(store, "app", {}, (s) => ({ value: patchedSettings(migrate(s), patch, hasLegacyKey, now), result: undefined }));
  return readSettings(store);
}

/** Plan 348: the general settings with their defaults, read light (no AI state, no keys): what's synced reads this. */
export async function readGeneral(store: SettingsStore): Promise<General> {
  const s = await stored(store);
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(s).filter(([k]) => k in DEFAULT_SETTINGS)) } as General;
}

/**
 * Plan 559: AI feature switches with their defaults and `hideAi` (plan 505) applied, read light (one settings row, no
 * provider or secret lookups). Use this instead of `readGeneral` for any switch gated by `withAiHidden`.
 */
export async function readFeatureFlags(store: Pick<SettingsStore, "settings">): Promise<FeatureFlags> {
  const s = withoutOffers(await stored(store));
  const flags: FeatureFlags = {
    hideAi: s.hideAi !== undefined ? s.hideAi : DEFAULT_SETTINGS.hideAi,
    aiCategorize: s.aiCategorize !== undefined ? s.aiCategorize : DEFAULT_SETTINGS.aiCategorize,
    summaries: s.summaries !== undefined ? s.summaries : DEFAULT_SETTINGS.summaries,
    ask: s.ask !== undefined ? s.ask : DEFAULT_SETTINGS.ask,
    replies: s.replies !== undefined ? s.replies : DEFAULT_SETTINGS.replies,
    followups: s.followups !== undefined ? s.followups : DEFAULT_SETTINGS.followups,
    dated: s.dated !== undefined ? s.dated : DEFAULT_SETTINGS.dated,
    today: s.today !== undefined ? s.today : DEFAULT_SETTINGS.today,
  };
  return flags.hideAi ? hiddenFeatureFlags(flags) : flags;
}

/**
 * Plan 348 §1, §3: values another device set, written whole in remote mode: no patch rules, a switch's `enabledAt` as it
 * came (never restamped here), and a palette naming a custom theme that hasn't arrived kept as it is (it falls back on
 * read, as a deleted theme in use does). Validated by the caller, one setting at a time. What matters' setting is merged
 * onto this Mac's: its morning notice is this Mac's own (plan 348's code review, A3). With `themes`, custom themes as
 * another device has them (null: gone), in the same write (the code review's G14: a slice's settings in one write).
 */
export async function writeSyncedSettings(store: SettingsStore, values: Partial<General>, themes?: ReadonlyMap<string, CustomTheme | null>): Promise<void> {
  await store.settings.update<StoredSettings, void>("app", {}, (raw) => {
    const s = migrate(raw);
    const next: StoredSettings = { ...s, ...values, ...(values.today ? { today: { ...DEFAULT_TODAY, ...s.today, ...values.today, notify: (s.today ?? DEFAULT_TODAY).notify } } : {}) };
    if (themes?.size) next.customThemes = syncedThemes(s.customThemes ?? [], themes);
    return { value: next, result: undefined };
  });
}

/**
 * Custom themes with another device's changes: each replaced where it was, gone, or added after the rest, and never past
 * the themes' own bounds here (count, bytes): an addition that doesn't fit waits in the mirror, and the records sync's
 * settle makes the room its rule says (plan 348's code review, A6).
 */
function syncedThemes(list: readonly CustomTheme[], changes: ReadonlyMap<string, CustomTheme | null>): CustomTheme[] {
  let next = list.flatMap((t) => (changes.has(t.id) ? (changes.get(t.id) ? [changes.get(t.id)!] : []) : [t]));
  if (!customThemesSchema.safeParse(next).success) next = [...list];
  for (const [id, theme] of changes) {
    if (!theme || next.some((t) => t.id === id)) continue;
    const added = [...next, theme];
    if (customThemesSchema.safeParse(added).success) next = added;
  }
  return next;
}

/**
 * Plan 348: accounts' favorites as another device keeps them (`{ folder, view }` in their order, by account id): each
 * account's own replaced where they were, new ones after, and never past FAVORITES_MAX across accounts (a list written
 * here loses its oldest first; the records sync's settle keeps the same ones as every device, the code review's G6).
 * Null when nothing changed.
 */
export async function writeSyncedFavorites(store: SettingsStore, byAccount: ReadonlyMap<number, readonly Pick<FavoriteFolder, "folder" | "view">[]>): Promise<FavoriteFolder[] | null> {
  return store.settings.update<StoredSettings, FavoriteFolder[] | null>("app", {}, (raw) => {
    const s = migrate(raw);
    const list = s.favoriteFolders ?? [];
    let next = list;
    for (const [accountId, items] of byAccount) {
      const others = next.filter((f) => f.accountId !== accountId);
      const mine: FavoriteFolder[] = [];
      for (const i of items) if (!mine.some((m) => m.folder === i.folder && m.view === i.view)) mine.push({ accountId, folder: i.folder, view: i.view });
      // where its first one was (its place in the sidebar's order), else after the rest
      const first = next.findIndex((f) => f.accountId === accountId);
      const at = first < 0 ? others.length : next.slice(0, first).filter((f) => f.accountId !== accountId).length;
      next = [...others.slice(0, at), ...mine, ...others.slice(at)];
    }
    for (let over = next.length - FAVORITES_MAX; over > 0; over--) {
      const drop = next.findIndex((f) => byAccount.has(f.accountId));
      next = next.filter((_, i) => i !== (drop < 0 ? 0 : drop));
    }
    if (JSON.stringify(next) === JSON.stringify(list)) return { value: s, result: null };
    return { value: { ...s, favoriteFolders: next }, result: next };
  });
}

function patchedSettings(s: StoredSettings, patch: SettingsPatch, hasLegacyKey: boolean, now: number): StoredSettings {
  const { ai: aiPatch, summaries: summariesPatch, ask: askPatch, followups: followupsPatch, dated: datedPatch, replies: repliesPatch, today: todayPatch, agents: agentsPatch, calendarWorkHours, calendarDefaults, ...rest } = patch;
  const general: Partial<General> = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  if (calendarDefaults) general.calendarDefaults = { ...(s.calendarDefaults ?? DEFAULT_SETTINGS.calendarDefaults), ...calendarDefaults };
  if (calendarWorkHours) {
    // Apply one control to the latest stored week, including changes queued by another window.
    const was = s.calendarWorkHours ?? DEFAULT_SETTINGS.calendarWorkHours;
    const days = [...was.days];
    if (calendarWorkHours.day) {
      const { index, enabled, start, end } = calendarWorkHours.day;
      const day = days[index]!;
      const next = { enabled: enabled ?? day.enabled, start: start ?? day.start, end: end ?? day.end };
      if (next.start >= next.end) throw new SettingsError(L("settings.calendar.hoursInvalid"));
      days[index] = next;
    }
    general.calendarWorkHours = { enabled: calendarWorkHours.enabled ?? was.enabled, days };
  }
  if (summariesPatch) {
    // the moment it went on: mail from before it is never sent (off and on again starts over)
    const was = s.summaries ?? DEFAULT_SETTINGS.summaries;
    const enabledAt = !summariesPatch.enabled ? null : was.enabled ? was.enabledAt : now;
    general.summaries = { ...was, enabled: summariesPatch.enabled, enabledAt };
  }
  if (followupsPatch) {
    const was = s.followups ?? DEFAULT_SETTINGS.followups;
    const enabled = followupsPatch.enabled ?? was.enabled;
    // the moment it went on: what was sent before it is the check's, never a live read
    general.followups = { ...was, ...followupsPatch, enabled, enabledAt: !enabled ? null : was.enabled ? was.enabledAt : now };
  }
  if (datedPatch) {
    const was = { ...DEFAULT_DATED, ...s.dated };
    const enabled = datedPatch.enabled ?? was.enabled;
    // the moment it went on: mail from before it is the 14-day check's, never a live read
    general.dated = { ...was, ...datedPatch, enabled, enabledAt: !enabled ? null : was.enabled ? was.enabledAt : now };
  }
  if (todayPatch) general.today = { ...DEFAULT_TODAY, ...s.today, ...todayPatch };
  // plan 183: merged onto what is stored now, so a window's older copy can't bring a sibling back
  if (agentsPatch) general.agents = { ...(s.agents ?? DEFAULT_AGENTS), ...Object.fromEntries(Object.entries(agentsPatch).filter(([, v]) => v !== undefined)) };
  if (repliesPatch) general.replies = { enabled: repliesPatch.enabled };
  if (askPatch) general.ask = { ...(s.ask ?? DEFAULT_SETTINGS.ask), enabled: askPatch.enabled };
  const state = aiState(s, hasLegacyKey);
  let { provider } = state;
  const profiles = { ...state.profiles };
  if (aiPatch) {
    if (aiPatch.provider !== undefined) {
      provider = aiPatch.provider;
    }
    const current: AiProfile = { ...(profiles[provider] ?? { model: "" }) };
    if (aiPatch.model !== undefined) current.model = aiPatch.model;
    if (aiPatch.baseURL !== undefined) {
      if (aiPatch.baseURL) current.baseURL = aiPatch.baseURL;
      else delete current.baseURL;
    }
    if (aiPatch.preset !== undefined) {
      if (aiPatch.preset) current.preset = aiPatch.preset;
      else delete current.preset;
    }
    if (provider === "compatible" && !current.preset) current.preset = "custom";
    profiles[provider] = current;
  }
  // a theme must exist and belong to its mode; deleting a custom theme in use falls back on read
  const custom = (general.customThemes as CustomTheme[] | undefined) ?? s.customThemes ?? [];
  for (const [key, mode] of [["lightTheme", "light"], ["darkTheme", "dark"]] as const) {
    const id = general[key] as string | undefined;
    if (id !== undefined && !fitsMode(id, mode, custom)) throw new SettingsError(L(mode === "light" ? "errors.themeUnknownLight" : "errors.themeUnknownDark", { id }));
  }
  const { aiProvider: _p, aiModel: _m, ...kept } = s;
  const monthlyLimitUsd = aiPatch?.monthlyLimitUsd ?? s.ai?.monthlyLimitUsd;
  // plan 168: a task's old choice (`s.ai.tasks`) rides along as it was: nothing writes or reads it, and nothing deletes it
  // plan 298 (revision 7): the user setting their own AI up again is their word for it
  const { afterPro: _afterPro, ...ownAi } = s.ai ?? {};
  const setUp = aiPatch !== undefined && (aiPatch.provider !== undefined || aiPatch.model !== undefined || aiPatch.baseURL !== undefined || aiPatch.preset !== undefined);
  return { ...kept, ...general, ...(patch.aiCategorize !== undefined ? { smartCategorizeVersion: 1 } : {}), ai: { ...(setUp ? ownAi : s.ai), provider, profiles, ...(monthlyLimitUsd !== undefined ? { monthlyLimitUsd } : {}) } };
}

/** What was observed for a provider, endpoint and model (plan 131: a task's model isn't the configured one's). */
export async function capabilitiesFor(store: SettingsStore, target: { provider: AiProviderId; model: string; baseURL?: string; preset?: CompatiblePreset }): Promise<Capabilities | null> {
  const s = await stored(store);
  const { provider, ...profile } = target;
  return s.ai?.capabilities?.[capabilityKey(provider, profile)] ?? null;
}

export async function saveCapabilities(store: SettingsStore, provider: AiProviderId, profile: AiProfile, capabilities: Capabilities): Promise<void> {
  await store.settings.update<StoredSettings, void>("app", {}, (raw) => {
    const s = migrate(raw);
    const ai = s.ai ?? {};
    return { value: { ...s, ai: { ...ai, capabilities: { ...ai.capabilities, [capabilityKey(provider, profile)]: capabilities } } }, result: undefined };
  });
}

export async function setKeyHint(store: SettingsStore, provider: AiProviderId, preset: CompatiblePreset | null | undefined, hint: string | null): Promise<void> {
  const name = keySecretName(provider, preset);
  await store.settings.update<Record<string, string>, void>(KEY_HINTS, {}, (hints) => {
    const next = { ...hints };
    if (hint) next[name] = hint;
    else delete next[name];
    return { value: next, result: undefined };
  });
}
