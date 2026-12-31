import { DEVICES_UNAVAILABLE, FREE_PLAN, inAllInbox, separatesTabs, type Space, type Account, type DevicesState, type PlanState, type DevAiProvider, type Category, type Counts, type Filter, type FilterRule, type Folder, type ListFilter, type ReminderKind, type Tab, type View } from "@terno/core";
import type { AppSettings, HostInfo, OwnerIdentity, ThreadScope } from "@terno/core/rpc";
import type { Surface } from "@terno/core";
import type { InboxPill } from "@terno/client/inbox-pills";
import { inPlainInbox, inSeparateTab } from "@terno/client/thread-actions";
import { create } from "zustand";
import type { PrintTarget } from "~/lib/print-open";
import { loadPills, pillAt, pillKey, type InboxPills } from "~/lib/pill-memory";
import { LEGACY_FILTERS, loadListFilters } from "~/lib/unread-filter";
import { spaceAccounts } from "~/state/space-scope";

export type DialogName = "settings" | "shortcuts" | "palette" | "categoryPicker" | "filters" | "addAccount" | "print" | "remind" | "todayLater" | "personLater" | "firstScreen" | "proOffer" | null;
export type SettingsTab = "account" | "general" | "whatMatters" | "appearance" | "accounts" | "spaces" | "calendar" | "categories" | "filters" | "snippets" | "signatures" | "ai" | "speech" | "agents" | "dev" | "storage" | "about";

/** The draft being written (lib/drafts holds its content); seq changes each time it is (re)opened, for focus. */
export interface ComposeState {
  key: string;
  seq: number;
  readonly storedFocusSeq?: number;
  /** plan 133: opened for the AI row: focus goes to it instead of To */
  readonly target?: "ai";
}

/** "Select all N": the selection is every thread of the current view or search, acted on by the backend. */
export interface ScopeSelection {
  /** the list it was taken on (listKey()): any other list ends it */
  key: string;
  scope: ThreadScope;
  /** "Entrada", "Facturas", "«factura»"… */
  label: string;
  count: number;
}

export interface AppState {
  ready: boolean;
  fatal: string | null;
  version: string;
  accounts: Account[];
  categories: Category[];
  /** what the window shows: in a space, the space's (lib/spaces `windowCounts`) */
  counts: Counts;
  /** plan 326: every account's, as the backend pushes them (Settings, the web's badge) */
  wholeCounts: Counts;
  settings: AppSettings | null;
  /** the person this install belongs to (the Terno account); null until the first verified mailbox */
  owner: OwnerIdentity | null;
  /** demo build: no owner, no first-run */
  demo: boolean;
  /** plan 146: which of Dev mode's variables are set; null outside a local build, and no section */
  devAi: Record<DevAiProvider, boolean> | null;
  /** plan 297: this install's plan and whether Pro can be offered here */
  plan: PlanState;
  /** plan 320: Settings → My Account → Devices, as the backend last said (asked as it opens, then the `devices` event) */
  devices: DevicesState;
  /** what the backend's host can do (the web can't run IMAP or agents) */
  host: HostInfo | null;

  view: View;
  accountId: number | null;
  categoryId: number | null;
  /** plan 68: one of the account's own folders (with accountId; its view "all") */
  folder: string | null;
  /** plan 68: every account's own folders */
  folders: Folder[];
  /** plan 86: a Gmail account's Promotions or Social (with accountId; its view "inbox") */
  gmailTab: Tab | null;
  /**
   * plan 576: the Inbox's pill shown (Important, Newsletters, Promotions, All). It narrows the list only where the
   * pills show: read it through `state/inbox-pills`'s `listPill`, never raw.
   */
  inboxPill: InboxPill;
  /** plan 579: the pill each Inbox was left on, taken on the way into it (`keepPillOfInbox`) */
  inboxPills: InboxPills;
  /** "Revisar": the engine's pending suggestions for this category */
  reviewCategoryId: number | null;
  /** plan 87: the Reminders list (view "all", no account, category, folder or review) */
  reminders: boolean;
  /** plan 142: the Follow-ups list, likewise */
  followups: boolean;
  /** plan 282: Put away, likewise */
  putAway: boolean;
  /** plan 145: Today, a list of its own */
  today: boolean;
  /** plan 281: People, a list of its own (of people, not conversations) */
  people: boolean;
  /**
   * Plan 475: what the window shows. Mail stays laid out (hidden and inert) under Calendar, so its place, scroll and drafts
   * are as they were when you come back; shown only while Calendar is on (`shownSurface`).
   */
  surface: Surface;
  /** plan 281: the person People has selected (`personKey`'s), whose page the reader shows while no conversation is open */
  person: string | null;
  /** plan 143: a sentence's preview is the list: its id with the backend */
  actionPreview: string | null;
  /** plan 108: the account the sidebar is focused on ("solo", never keyboard focus); while set, accountId is it */
  soloAccountId: number | null;
  /** plan 326: the window's space (lib/spaces); null: every account. While set, "every account" is the space's */
  spaceId: string | null;
  /** plan 326: the spaces, as the backend's newest snapshot has them (lib/spaces `applySpaces`; never from a settings reply) */
  spaces: readonly Space[];
  query: string;
  /** mailboxes with the unread filter on (lib/unread-filter: the current list's flag is derived from this) */
  /** each mailbox's quick filter (plan 12's unread filter, generalized in plan 15) */
  listFilters: ReadonlyMap<string, ListFilter>;
  /** the quick filters the backend knows (plan 17, Codex R12): an older one knows only plan 15's */
  supportedFilters: readonly ListFilter[];
  selectedId: number | null;
  /** multi-selection (x, ⌘-click, ⇧-click, ⇧J/⇧K, ⌘A) */
  checked: ReadonlySet<number>;
  /** where ⇧-click and ⇧J/⇧K ranges start */
  anchorId: number | null;
  /** "Seleccionar las N conversaciones de …" accepted */
  scope: ScopeSelection | null;
  /** the thread context menu is open: global shortcuts wait (its own keys apply) */
  menuOpen: boolean;
  /** "Crear filtro desde este remitente…", Ajustes → Filtros → Editar: what the filter builder opens with (an id edits that filter) */
  /** `note`: what the builder says beside its count, opened from a sentence's preview (plan 161) */
  filterPrefill: { id?: number; name: string; rule: FilterRule; enabled?: boolean; source?: Filter["source"]; auto?: boolean; returnTo?: "settings"; note?: string } | null;
  /** plan 24: in the List layout, the selected conversation is the page (not just the list's cursor); Split ignores it */
  readerOpen: boolean;

  compose: ComposeState | null;
  /** plan 182: a new message just sent, shown in the pane (its draft id) through its Undo window, until it opens as its conversation */
  heldView: number | null;
  /** an inline draft to focus (set when one is opened explicitly; seq makes each request distinct) */
  draftFocus: { key: string; target: "body" | "to" | "ai"; seq: number; readonly leased?: true; readonly move?: import("~/lib/compose-focus-move").InlineFocusMove } | null;
  /** a conversation's draft opened explicitly (from the strip): shown inline instead of its newest one */
  draftShown: { threadId: number; key: string } | null;
  dialog: DialogName;
  /** what the print sheet prints (set with dialog "print") */
  printTarget: PrintTarget | null;
  /** plan 87: what the reminder dialog sets a reminder on (set with dialog "remind") */
  /** plan 446: `start`, the time Ask read from a sentence, prefilled in the custom form */
  remindTarget: { ids: number[]; kind?: ReminderKind; custom: boolean; start?: number } | null;
  /** the category picker toggles categories (l) or moves exclusively (v, "Mover a…") */
  pickerMode: "toggle" | "move";
  settingsTab: SettingsTab;
  /** plan 492: the selected account in Settings, null on the overview and other tabs */
  settingsAccount: number | null;
  /** e.g. "g" while waiting for the second key of a sequence */
  pendingKeys: string | null;
  /** the categorization snackbar is up (its keys win: 1–5, z, Esc) */
  snackbar: boolean;
}

export const EMPTY_COUNTS: Counts = { inboxUnread: 0, inboxUnreadByAccount: {}, categoryUnread: {}, categoryTotal: {}, categorySuggestions: {} };

/** The same numbers, field by field (a record by its keys, in any order; an absent field differs from null and from 0). */
export function sameCounts(a: Counts, b: Counts): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Counts>;
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    if (x === y) continue;
    if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false;
    const xs = Object.keys(x);
    if (xs.length !== Object.keys(y).length) return false;
    for (const id of xs) if (!Object.hasOwn(y, id) || (x as Record<string, number>)[id] !== (y as Record<string, number>)[id]) return false;
  }
  return true;
}

/**
 * The backend's counts (a push or an answer), published only when a number differs from what the window shows (plan
 * 234): the backend says "counts" whenever they may have moved, mostly with the same numbers, and every reader of
 * `counts` would render again for nothing. Compared with what's on screen, so an optimistic guess the backend doesn't
 * confirm is corrected, and one it does stays as it is.
 */
export function publishCounts(counts: Counts): void {
  if (!sameCounts(useApp.getState().counts, counts)) setApp({ counts });
}

export const useApp = create<AppState>(() => ({
  ready: false,
  fatal: null,
  version: "",
  accounts: [],
  categories: [],
  counts: EMPTY_COUNTS,
  wholeCounts: EMPTY_COUNTS,
  settings: null,
  owner: null,
  demo: false,
  devAi: null,
  plan: FREE_PLAN,
  devices: DEVICES_UNAVAILABLE,
  host: null,
  view: "inbox",
  accountId: null,
  categoryId: null,
  folder: null,
  folders: [],
  gmailTab: null,
  inboxPill: "main",
  inboxPills: loadPills(),
  reviewCategoryId: null,
  reminders: false,
  followups: false,
  putAway: false,
  today: false,
  people: false,
  surface: "mail",
  person: null,
  actionPreview: null,
  soloAccountId: null,
  spaceId: null,
  spaces: [],
  query: "",
  listFilters: loadListFilters(),
  supportedFilters: LEGACY_FILTERS,
  selectedId: null,
  checked: new Set(),
  anchorId: null,
  scope: null,
  menuOpen: false,
  filterPrefill: null,
  // List starts on its list: only an explicit open (or a reload on a conversation) shows one (plan 24, R7)
  readerOpen: false,
  compose: null,
  heldView: null,
  draftFocus: null,
  draftShown: null,
  dialog: null,
  printTarget: null,
  remindTarget: null,
  pickerMode: "toggle",
  settingsTab: "general",
  settingsAccount: null,
  pendingKeys: null,
  snackbar: false,
}));

let selectionWriteRevision = 0;
let composeSelectionRetirement: { retire: () => void } | undefined;
export const getSelectionWriteRevision = (): number => selectionWriteRevision;
export const markSelectionIntent = (): void => { selectionWriteRevision++; composeSelectionRetirement?.retire(); };

/**
 * Plan 158: the thread the app opened by itself (a list's first page: the first load, another mailbox, a search's top
 * hit), until the user chooses it. It decides only where the app goes next (What matters' Done, Undo), never whether
 * it's read: what the reader shows is read either way (plan 225, lib/read-on-show).
 */
const openedSelf: { id: number | null } = { id: null };
export const openedByApp = (id: number): boolean => openedSelf.id === id;
/** The user chose what's open (the row, Enter, a reply, a press in the reader): from here on it's an open like any other. */
export function chooseOpenThread(): void {
  openedSelf.id = null;
}
/**
 * Plan 395: the way the cursor last moved onto the open row (k, ↑ or ⇧K up; anything else down), so a removal steps on
 * the same way. Any write that moves the selection elsewhere forgets it (a click, another mailbox, a reload's pick);
 * the steps that keep it (`move`, the step past a removal, Undo) write it again after their own write.
 */
export type Travel = 1 | -1;
const travel: { id: number | null; dir: Travel } = { id: null, dir: 1 };
export function noteTravel(id: number | null, dir: Travel): void {
  travel.id = id;
  travel.dir = dir;
}
/** Which way a removal of `id` steps first: up only while the keys brought the cursor up onto it. */
export const travelOf = (id: number | null): Travel => (id !== null && travel.id === id ? travel.dir : 1);
/** A plain click on a row: down again, even on the row the keys reached. */
export const forgetTravel = (): void => noteTravel(null, 1);
useApp.subscribe((s, prev) => {
  // (another list too, even one that opens on the same row: a search for it, and back, Codex code review)
  const otherList = s.query !== prev.query || s.view !== prev.view || s.accountId !== prev.accountId || s.categoryId !== prev.categoryId || s.folder !== prev.folder || s.gmailTab !== prev.gmailTab || s.inboxPill !== prev.inboxPill || s.reviewCategoryId !== prev.reviewCategoryId || s.reminders !== prev.reminders || s.followups !== prev.followups || s.putAway !== prev.putAway || s.today !== prev.today || s.people !== prev.people || s.actionPreview !== prev.actionPreview;
  if (otherList || (s.selectedId !== prev.selectedId && travel.id !== s.selectedId)) forgetTravel();
});

/** A selection write is the user's: on the same thread it chooses it, anywhere else what the app opened isn't open any more. */
function noteSelectionWrite(): void {
  markSelectionIntent();
  chooseOpenThread();
}
export function subscribeComposeSelectionIntent(retire: () => void): () => void {
  const registration = { retire };
  composeSelectionRetirement = registration;
  return () => { if (composeSelectionRetirement === registration) composeSelectionRetirement = undefined; };
}

export function setApp(partial: AppState | Partial<AppState> | ((state: AppState) => AppState | Partial<AppState>), replace?: false): void;
export function setApp(partial: AppState | ((state: AppState) => AppState), replace: true): void;
export function setApp(partial: AppState | Partial<AppState> | ((state: AppState) => AppState | Partial<AppState>), replace?: boolean): void {
  const update = typeof partial === "function" ? (state: AppState) => {
    const next = partial(state);
    if (!Object.is(next, useApp.getState()) && next != null && Object.hasOwn(next, "selectedId")) noteSelectionWrite();
    return next;
  } : partial;
  if (typeof update !== "function" && !Object.is(update, useApp.getState()) && update != null && Object.hasOwn(update, "selectedId")) noteSelectionWrite();
  if (replace) useApp.setState(update as AppState | ((state: AppState) => AppState), true);
  else useApp.setState((state) => keepFolderValid(state, typeof update === "function" ? update(state) : update));
}

/**
 * Plan 68 (Codex R2): a folder is its account's, alone, in "all". Any write that leaves it otherwise (a search
 * scope across accounts, a tab back to the Inbox) leaves the folder too, so a list is never asked for an invalid one.
 */
function keepFolderValid(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  // (People after the focus: its account is the focused one, as the focus stands after this write, plan 287)
  next = keepPeopleValid(state, keepSoloValid(state, keepSpaceValid(state, keepTodayValid(state, keepActionPreviewValid(state, keepPutAwayValid(state, keepFollowupsValid(state, keepRemindersValid(state, keepReviewValid(state, next)))))))));
  const m = { ...state, ...next };
  const out = m.folder !== null && (m.accountId === null || m.categoryId !== null || m.reviewCategoryId !== null || ownList(m) || m.view !== "all") ? { ...next, folder: null } : next;
  // plan 86: a Gmail tab is its account's Inbox, alone, likewise
  return keepPillOfInbox(state, m.gmailTab !== null && (m.accountId === null || m.categoryId !== null || m.reviewCategoryId !== null || ownList(m) || m.folder !== null || m.view !== "inbox") ? { ...out, gmailTab: null } : out);
}

/** The Inbox itself, or a search over it: where the pills are, or come back to. */
export const overInbox = (s: Omit<Parameters<typeof inPlainInbox>[0], "query"> & Parameters<typeof ownList>[0]): boolean => inPlainInbox({ ...s, query: "" }) && !ownList(s);

/**
 * Plan 579: a write that arrives in an Inbox (from elsewhere, from another account's or space's, a launch) and names no
 * pill shows the one that Inbox was left on: every way there is a write, so none can miss it. A search over it, and an
 * Inbox you're already in, keep the pill shown.
 */
function keepPillOfInbox(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  if (Object.hasOwn(next, "inboxPill")) return next;
  const m = { ...state, ...next };
  if (!overInbox(m) || (overInbox(state) && pillKey(m) === pillKey(state) && state.ready === m.ready)) return next;
  return { ...next, inboxPill: pillAt(m) };
}

/**
 * Plan 108: focus on an account lasts while you're in it. A write that takes you to another account or to all of
 * them (Reminders, a category across accounts, a notification, the palette) ends it in the same write.
 */
function keepSoloValid(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  const m = { ...state, ...next };
  return m.soloAccountId !== null && m.accountId !== m.soloAccountId ? { ...next, soloAccountId: null } : next;
}

/**
 * Plan 326: a write that names an account outside the window's space (where nothing in the space leads) leaves the
 * space for every account, in the same write: never a space's window showing another account's mail. Switching
 * (lib/spaces) writes the space and its place together, so it never reads as leaving.
 */
function keepSpaceValid(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  const m = { ...state, ...next };
  if (m.spaceId === null) return next;
  const ids = spaceAccounts(m);
  if (ids === null) return { ...next, spaceId: null };
  const outside = (id: number | null) => id !== null && !ids.includes(id);
  return outside(m.accountId) || outside(m.soloAccountId) ? { ...next, spaceId: null } : next;
}

/** Reminders, Follow-ups, Put away, What matters and People: lists of their own (every account; no category, folder or filter) */
export const ownList = (s: Pick<AppState, "reminders" | "followups" | "putAway" | "today" | "people">): boolean => s.reminders || s.followups || s.putAway || s.today || s.people;

/**
 * Plan 483: an Archive list (the plain Archive, a category's Archived), not a search: Archive does nothing to its rows,
 * so the reader, the palette and `e` offer Move to Inbox, or nothing, in its place.
 */
export const inArchiveList = (s: Pick<AppState, "view" | "query" | "reviewCategoryId" | "folder" | "reminders" | "followups" | "putAway" | "today" | "people">): boolean =>
  s.view === "archive" && s.query.trim() === "" && s.reviewCategoryId === null && s.folder === null && !ownList(s);

/** The lists of their own that only another place leaves (What matters, with its preview rule, is apart) */
const OWN_LISTS = ["reminders", "followups", "putAway"] as const;

/**
 * Plans 87, 142, 282: Reminders, Follow-ups and Put away are lists of every account: any other list (a tab, an account,
 * a category, a folder, another of them, a search: a search looks everywhere) leaves the one you're in.
 */
function keepOwnListValid(flag: (typeof OWN_LISTS)[number]) {
  return (state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> => {
    if (!state[flag] || Object.hasOwn(next, flag)) return next;
    const m = { ...state, ...next };
    const other = m.view !== "all" || m.accountId !== null || m.categoryId !== null || m.reviewCategoryId !== null || m.folder !== null || OWN_LISTS.some((l) => l !== flag && m[l]) || m.people || m.query.trim() !== "";
    return other ? { ...next, [flag]: false } : next;
  };
}
const keepRemindersValid = keepOwnListValid("reminders");
const keepFollowupsValid = keepOwnListValid("followups");
const keepPutAwayValid = keepOwnListValid("putAway");

/**
 * Plan 158: a search typed in Review leaves it, as one from the palette does: Review's suggestions don't answer a
 * query, and typing there changed nothing at all.
 */
function keepReviewValid(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  if (state.reviewCategoryId === null || Object.hasOwn(next, "reviewCategoryId") || !Object.hasOwn(next, "query")) return next;
  return (next.query ?? "").trim() !== "" ? { ...next, reviewCategoryId: null } : next;
}

/** Plan 145: likewise for Today. */
function keepTodayValid(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  if (!state.today || Object.hasOwn(next, "today")) return next;
  const m = { ...state, ...next };
  const other = m.view !== "all" || m.accountId !== null || m.categoryId !== null || m.reviewCategoryId !== null || m.folder !== null || m.reminders || m.followups || m.putAway || m.people || m.actionPreview !== null || m.query.trim() !== "";
  return other ? { ...next, today: false } : next;
}

/**
 * Plan 281: likewise for People (its chosen person kept, for when it's back). Plan 287: People is every account's, or the
 * focused account's (its `accountId`); a write that ends the focus without going anywhere keeps it, for every account.
 */
function keepPeopleValid(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  const m = { ...state, ...next };
  if (!m.people) return next;
  const account = m.soloAccountId ?? null;
  // People asked for: its account is the focus's (navigate makes it so; any other write is held to it)
  if (!state.people || Object.hasOwn(next, "people")) return m.accountId === account ? next : { ...next, accountId: account };
  if (state.soloAccountId !== null && account === null && !Object.hasOwn(next, "accountId")) return { ...next, accountId: null };
  const other = m.view !== "all" || m.accountId !== account || m.categoryId !== null || m.reviewCategoryId !== null || m.folder !== null || m.reminders || m.followups || m.putAway || m.today || m.actionPreview !== null || m.query.trim() !== "";
  // (the person chosen stays chosen: coming back to People finds them)
  return other ? { ...next, people: false } : next;
}

/** Plan 143: any other list ends a preview too (and the backend lets go of it). */
function keepActionPreviewValid(state: AppState, next: AppState | Partial<AppState>): AppState | Partial<AppState> {
  if (!state.actionPreview || Object.hasOwn(next, "actionPreview")) return next;
  const m = { ...state, ...next };
  // (its view is the rule's scope, plan 161: Inbox or All Mail; another one is another place)
  const other = m.view !== state.view || m.accountId !== null || m.categoryId !== null || m.reviewCategoryId !== null || m.folder !== null || m.gmailTab !== null || ownList(m) || m.query.trim() !== "";
  return other ? { ...next, actionPreview: null } : next;
}

/**
 * Plan 158: the app moves the selection itself (Archive or Delete going on to the next conversation, an Undo putting back
 * one it had opened): that one is opened by the app, as a first load's is.
 */
export function setAppOpened(selectedId: number | null): void {
  setApp({ selectedId });
  openedSelf.id = selectedId;
}

/** First-page selection is passive; nested explicit writes still use setApp. */
export function setListAutoSelection(selectedId: number | null): void {
  openedSelf.id = selectedId;
  useApp.setState({ selectedId });
}
export const getApp = useApp.getState;

/** Plan 475: the surface the window shows: Calendar only while it's on (turned off in another window, Mail comes back). */
export const shownSurface = (s: Pick<AppState, "surface" | "settings">): Surface => (s.surface === "calendar" && s.settings?.calendarEnabled === true ? "calendar" : "mail");
/**
 * Plan 475: Calendar is over Mail (laid out under it, unseen and inert). What Mail does on its own while it's seen (reading
 * by looking, a dwell, ⌘↩ on a preview, a menu's command on the conversation) waits while it's hidden.
 */
export const mailHidden = (): boolean => shownSurface(getApp()) === "calendar";

/**
 * Plan 473: the user is going somewhere (a sidebar place, the palette's Go to, a shortcut, a notification, a space, an
 * account's focus): the place this task ends on is a Back step. One per task: the writes after the first that moves the
 * place (a space's own place, a focus after its Inbox) are the same step. An object's property, not a module let (React
 * Compiler).
 */
const visitMark: { state: "idle" | "pending" | "spent" } = { state: "idle" };
export function markVisit(): void {
  if (visitMark.state !== "idle") return;
  visitMark.state = "pending";
  queueMicrotask(() => (visitMark.state = "idle"));
}
/** The place just moved: was it the user's visit (once per task)? */
export function takeVisit(): boolean {
  if (visitMark.state !== "pending") return false;
  visitMark.state = "spent";
  return true;
}

/** Where `navigate` can go: what isn't said is as `arrivingAt` has it. */
export interface Destination { view?: View; accountId?: number | null; categoryId?: number | null; reviewCategoryId?: number | null; folder?: string | null; reminders?: boolean; followups?: boolean; putAway?: boolean; today?: boolean; people?: boolean; gmailTab?: Tab | null; /** plan 576: the Inbox's pill; not said, the one it was left on (plan 579) */ inboxPill?: InboxPill }

/** What going there writes (plan 581: also asked before going, `projected`). */
export function arrivingAt(s: AppState, to: Destination): Partial<AppState> {
  // plan 68: a folder is its account's, alone (no category, no review), its view "all"; anywhere else leaves it
  const folder = to.folder ?? null;
  // plan 87: Reminders is a list of its own, of every account
  const reminders = !folder && to.reminders === true;
  // plan 142: Follow-ups, the same way
  const followups = !folder && !reminders && to.followups === true;
  // plan 282: Put away, the same way
  const putAway = !folder && !reminders && !followups && to.putAway === true;
  const today = !folder && !reminders && !followups && !putAway && to.today === true;
  // plan 281: People, likewise (its selected person kept while it stays there)
  const people = !folder && !reminders && !followups && !putAway && !today && to.people === true;
  const own = reminders || followups || putAway || today || people;
  // plan 86: a Gmail tab likewise, its view "inbox"
  const gmailTab = folder || own ? null : (to.gmailTab ?? null);
  const place = {
    reviewCategoryId: folder || own || gmailTab ? null : (to.reviewCategoryId ?? null),
    reminders,
    followups,
    putAway,
    today,
    people,
    // plan 483: a category is its Inbox, or its Archived when asked for (never All Mail: archiving there takes it away)
    view: folder || own ? ("all" as const) : gmailTab ? ("inbox" as const) : to.categoryId ? (to.view === "archive" ? ("archive" as const) : ("inbox" as const)) : (to.view ?? s.view),
    // (plan 287: People in a focused account is that account's; the other lists are every account's, leaving the focus)
    accountId: people ? s.soloAccountId : own ? null : to.accountId === undefined ? s.accountId : to.accountId,
    categoryId: folder || own || gmailTab || to.categoryId === undefined ? null : to.categoryId,
    folder,
    gmailTab,
    ...(to.inboxPill && { inboxPill: to.inboxPill }),
  };
  // plan 158: already there (g i in the Inbox): the cursor, the conversation and the checks stay; List's page still closes
  const here = !s.query && !s.actionPreview && (Object.keys(place) as (keyof typeof place)[]).every((k) => s[k] === place[k]);
  if (here) return { readerOpen: false };
  return {
    ...place,
    actionPreview: null,
    query: "",
    selectedId: null,
    checked: new Set(),
    anchorId: null,
    scope: null,
    // another mailbox is the list (List layout); Split ignores it
    readerOpen: false,
  };
}

/** Plan 581: the state a write would leave, by the rules `setApp` holds every write to; nothing is written. */
export function projected(write: (s: AppState) => Partial<AppState>, s: AppState = getApp()): AppState {
  return { ...s, ...keepFolderValid(s, write(s)) };
}

/**
 * Where to go. `how`: "visit" (the user's: a Back step, plan 473), or "auto": the app correcting where it is (a folder,
 * an account or a category gone, a feature turned off) or returning where a place was entered from (Esc out of Review,
 * out of People): the step you're on becomes it.
 *
 * It goes at once, its list loading after; a gesture's way there is `lib/going` (plan 581), which brings the list with it.
 */
export function navigate(to: Destination, how: "visit" | "auto" = "visit"): void {
  if (how === "visit") markVisit();
  setApp((s) => arrivingAt(s, to));
}

/** plan 68: the folder list changed: a folder you're in that's gone sends you to its account's Inbox. */
export function setFolders(folders: Folder[]): void {
  setApp({ folders });
  const { folder, accountId } = getApp();
  if (folder !== null && !folders.some((f) => f.accountId === accountId && f.key === folder && f.selectable)) navigate({ view: "inbox", accountId }, "auto");
}

/** Plan 83: the Inbox itself (not a category's tab of it, a folder, a Gmail tab, Revisar or a search): what hidden categories and Gmail tabs leave. */
/** Plan 397: shared with the phone (@terno/client/thread-actions) */
export { inPlainInbox, inSeparateTab };

/** Plan 86: is this thread out of the Inbox in a Gmail tab its account keeps apart? */

/**
 * What the Inbox shows changed (plans 83, 86, 238): a page of it still on its way was asked of the Inbox as it was,
 * so it asks again (state/list's next page). An object property, not a module let (React Compiler).
 */
export const inboxShape = { rev: 0 };

/**
 * Plan 86: the account list changed (an edit here, an event from the backend). An account that stops keeping its
 * tabs apart takes you from one of them to its Inbox, and a "select all N" of the Inbox counted other threads.
 * Plan 238: likewise an account taken out of (or back into) the all-accounts Inbox.
 */
export function setAccounts(accounts: Account[]): void {
  // which accounts, not their order (plan 169: a reorder regroups nothing)
  const ids = (list: readonly Account[], test: (a: Account) => boolean) => list.filter(test).map((a) => a.id).sort((a, b) => a - b).join();
  const before = getApp();
  const tabs = ids(before.accounts, separatesTabs) !== ids(accounts, separatesTabs);
  const out = (a: Account) => !inAllInbox(a);
  const unified = ids(before.accounts, out) !== ids(accounts, out);
  if (tabs || unified) inboxShape.rev++;
  // (plan 356: Sent of every account leaves those accounts out too)
  const allSent = before.view === "sent" && inPlainInbox({ ...before, view: "inbox" });
  // (a space's names its accounts: the switch doesn't change it, Codex code review)
  const regrouped = before.scope !== null && ((tabs && (inPlainInbox(before) || before.gmailTab !== null)) || (unified && (inPlainInbox(before) || allSent) && before.accountId === null && spaceAccounts(before) === null));
  setApp({ accounts, ...(regrouped ? { scope: null, checked: new Set<number>() } : {}) });
  const { gmailTab, accountId } = getApp();
  const account = accounts.find((a) => a.id === accountId);
  if (gmailTab !== null && (!account || !separatesTabs(account))) navigate({ view: "inbox", accountId: account ? accountId : null }, "auto");
}

/**
 * The category list changed (an edit here, an event from the backend): a
 * view of a category that is gone (its list or its Revisar) goes back to the
 * inbox instead of querying nothing.
 */
export function setCategories(categories: Category[]): void {
  const hidden = (list: readonly Category[]) => list.filter((c) => !c.showInInbox).map((c) => c.id).sort((a, b) => a - b).join();
  // plan 83: what the Inbox shows changed (here or in another window): a "select all N" of it counted other threads
  const changed = hidden(getApp().categories) !== hidden(categories);
  if (changed) inboxShape.rev++;
  const regrouped = changed && inPlainInbox(getApp()) && getApp().scope !== null;
  setApp({ categories, ...(regrouped ? { scope: null, checked: new Set<number>() } : {}) });
  const { categoryId, reviewCategoryId } = getApp();
  const gone = (id: number | null) => id !== null && !categories.some((c) => c.id === id);
  if (gone(categoryId) || gone(reviewCategoryId)) navigate({ view: "inbox", categoryId: null, reviewCategoryId: null }, "auto");
}
