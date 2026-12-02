/**
 * Plan 326: spaces in the window. A space is a view over some accounts: while one is active, "every account" means
 * its accounts, so each read that names no account asks for them (`windowAccounts`) and the window shows Terno as if
 * only they were connected. Switching is the one way in or out (`switchSpace`); each space keeps the place it was left
 * at for this session, and the active one is remembered on this device.
 */
import type { Counts, Space, SpaceEdit, SpacesSnapshot } from "@terno/core";
import { t } from "@terno/i18n";
import { client } from "~/rpc/connection";
import { undoAction } from "~/lib/actions";
import { registerUndo, snack } from "~/lib/snack";
import { refreshNotice } from "~/lib/put-away";
import { getApp, navigate, publishCounts, setApp, useApp, type AppState } from "~/state/app";
import { activeSpace, inWindow, spaceAccounts, spaceKey, switchableSpaces, windowAccounts as scopeAccounts } from "~/state/space-scope";

export { activeSpace, inWindow, spaceAccounts, spaceKey, switchableSpaces, windowAccountList } from "~/state/space-scope";

/** A read's accounts when it names none: the space's, or nothing (every account). */
export const windowAccounts = (s: Parameters<typeof spaceAccounts>[0] = getApp()): readonly number[] | undefined => scopeAccounts(s);

// ── switching

/** Where a space was left: enough to go back there (the reader's conversation too), for this session. */
type Place = Pick<AppState, "view" | "accountId" | "categoryId" | "folder" | "gmailTab" | "reviewCategoryId" | "reminders" | "followups" | "putAway" | "today" | "people" | "soloAccountId" | "selectedId" | "readerOpen">;
const places = new Map<string, Place>();
const placeOf = (s: AppState): Place => ({ view: s.view, accountId: s.accountId, categoryId: s.categoryId, folder: s.folder, gmailTab: s.gmailTab, reviewCategoryId: s.reviewCategoryId, reminders: s.reminders, followups: s.followups, putAway: s.putAway, today: s.today, people: s.people, soloAccountId: s.soloAccountId, selectedId: s.selectedId, readerOpen: s.readerOpen });

/** A place still valid in a space: its account in it, its category and folder still there. */
function validIn(place: Place, s: AppState, ids: readonly number[] | null): boolean {
  const inside = (id: number | null) => id === null || ids === null || ids.includes(id);
  if (!inside(place.accountId) || !inside(place.soloAccountId)) return false;
  if (place.accountId !== null && !s.accounts.some((a) => a.id === place.accountId)) return false;
  if (place.categoryId !== null && !s.categories.some((c) => c.id === place.categoryId)) return false;
  if (place.reviewCategoryId !== null && !s.categories.some((c) => c.id === place.reviewCategoryId)) return false;
  return place.folder === null || s.folders.some((f) => f.accountId === place.accountId && f.key === place.folder);
}

/**
 * Plan 326: go to a space (null: every account). The space you leave keeps its place; the one you go to opens where it
 * was left, or on its Inbox. The selection, checks and a "select all N" start again (another list); a search ends.
 */
export function switchSpace(id: string | null): void {
  const s = getApp();
  if (id !== null && !switchableSpaces(s).some((x) => x.id === id)) return;
  if (s.spaceId === id) return;
  places.set(s.spaceId ?? "", placeOf(s));
  const ids = id === null ? null : spaceAccounts({ ...s, spaceId: id });
  const back = places.get(id ?? "");
  const place = back && validIn(back, s, ids) ? back : null;
  setApp({ spaceId: id, soloAccountId: null, accountId: null, query: "", checked: new Set(), anchorId: null, scope: null, selectedId: null, readerOpen: false });
  if (place) {
    setApp({ ...place });
    return;
  }
  navigate({ view: "inbox", accountId: null, categoryId: null });
}

/** Plan 326: a search in a space, widened to every account: the space left, the query kept. */
export function searchEveryAccount(): void {
  const { query } = getApp();
  switchSpace(null);
  setApp({ query });
}

/** The space at a place in the list (⌃1 is the first), or every account for 0. */
export function switchToNumber(n: number): void {
  if (n === 0) return switchSpace(null);
  const space = switchableSpaces(getApp())[n - 1];
  if (space) switchSpace(space.id);
}

/**
 * Plan 326: where a notice of this account goes: undefined to stay (no space, or the account is in it); else the first
 * space holding it, or null (every account) when none does or the notice names no one account.
 */
export function noticeSpace(s: Parameters<typeof spaceAccounts>[0], accountId: number | undefined): string | null | undefined {
  if (s.spaceId === null || spaceAccounts(s) === null) return undefined;
  if (accountId === undefined) return null;
  if (inWindow(s, accountId)) return undefined;
  return switchableSpaces(s).find((x) => x.accounts.includes(accountId))?.id ?? null;
}

// ── remembered on this device

const KEY = "terno:space";
function remember(id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, id);
  } catch {
    // private mode: remembered for this session only
  }
}

/** At start: the remembered space, if spaces are on and it's still there with an account. */
export function restoredSpace(s: Pick<AppState, "settings" | "accounts">): Partial<AppState> {
  let id: string | null = null;
  try {
    id = localStorage.getItem(KEY);
  } catch {
    return {};
  }
  if (id === null) return {};
  if (!switchableSpaces(s).some((x) => x.id === id)) {
    remember(null);
    return {};
  }
  return { spaceId: id };
}

/** Written whenever the space changes, however it did. Returns the unsubscribe. */
export function rememberSpace(): () => void {
  return useApp.subscribe((s, prev) => {
    if (s.spaceId !== prev.spaceId) remember(s.spaceId);
  });
}

// ── the list as the backend keeps it

const applied = { revision: 0 };

/**
 * The backend's spaces whenever they changed (an edit here or in another window, an account removed): a newer list
 * only. The active space gone, emptied or spaces turned off: every account. A place left outside the space: its Inbox.
 */
export function applySpaces(snapshot: SpacesSnapshot): void {
  if (snapshot.revision <= applied.revision) return;
  applied.revision = snapshot.revision;
  const s = getApp();
  if (!s.settings) return;
  const settings = { ...s.settings, spaces: snapshot.spaces };
  // a place the new list leaves outside the space goes in the same write (the app state would otherwise read it as leaving)
  const ids = spaceAccounts({ settings, spaceId: s.spaceId, accounts: s.accounts });
  const outside = (id: number | null) => ids !== null && id !== null && !ids.includes(id);
  const moved = outside(s.accountId) || outside(s.soloAccountId);
  setApp({ settings, ...(moved ? { accountId: null, soloAccountId: null } : {}) });
  if (moved) navigate({ view: "inbox", accountId: null, categoryId: null });
  else followSpace();
}

/** After the spaces or the switch changed: the window stays somewhere its space has. */
export function followSpace(): void {
  const s = getApp();
  if (s.spaceId !== null && !activeSpace(s)) {
    setApp({ spaceId: null });
    return;
  }
  const ids = spaceAccounts(s);
  if (ids === null) return;
  const outside = (id: number | null) => id !== null && !ids.includes(id);
  if (outside(s.accountId) || outside(s.soloAccountId)) {
    setApp({ soloAccountId: null });
    navigate({ view: "inbox", accountId: null, categoryId: null });
  }
}

/**
 * One change to the spaces; what it can't do is said (a snack), or thrown to a field that says it (`inline`). Answers the
 * backend's reply, or null when it failed.
 */
export async function editSpace(edit: SpaceEdit, o: { inline?: boolean } = {}): Promise<{ space: Space | null; index: number } | null> {
  try {
    const r = await client.call("spaces.edit", { edit: edit as never });
    applySpaces(r.snapshot);
    return { space: r.space, index: r.index };
  } catch (error) {
    if (o.inline) throw error;
    snack.error(error instanceof Error ? error.message : String(error));
    return null;
  }
}

/** Delete a space, with an Undo that puts it back where it was. */
export async function deleteSpace(space: Space): Promise<void> {
  const r = await editSpace({ kind: "delete", id: space.id });
  if (!r?.space) return;
  const gone = r.space;
  const undo = registerUndo(async () => {
    await editSpace({ kind: "restore", space: gone, index: r.index });
  });
  snack.success(t("settings.spaces.deleted", { name: gone.name }), { duration: 6000, action: undoAction(undo, t("common.undo")) });
}

// ── counts

let asked = 0;
/**
 * The window's counts: the backend's push as it is with no space; in a space, its own (asked now, the latest answer
 * wins). `pushed` keeps every account's (Settings and the web's badge read them).
 */
export function windowCounts(pushed?: Counts): Promise<void> {
  if (pushed) setApp((s) => (s.wholeCounts === pushed ? {} : { wholeCounts: pushed }));
  const accounts = windowAccounts(getApp());
  if (!accounts && pushed) {
    publishCounts(pushed);
    return Promise.resolve();
  }
  return refetch(accounts);
}

async function refetch(accounts: readonly number[] | undefined): Promise<void> {
  const mine = ++asked;
  const key = spaceKey(getApp());
  try {
    const counts = await client.call("counts.get", accounts ? { accounts: [...accounts] } : {});
    if (mine !== asked || spaceKey(getApp()) !== key) return;
    if (!accounts) setApp({ wholeCounts: counts });
    publishCounts(counts);
  } catch {
    // the next push or reattachment brings them
  }
}

/**
 * Installed once the window is ready: the backend's spaces as they change, the active one remembered, and the counts
 * asked again for another space. Nothing runs while spaces are off: the subscriptions compare and return.
 */
export function installSpaces(): () => void {
  const offSpaces = client.on("spaces", applySpaces);
  const offRemember = rememberSpace();
  const offFollow = useApp.subscribe((s, prev) => {
    // turned off, or the accounts changed under the space: the window follows
    if (s.settings?.useSpaces !== prev.settings?.useSpaces || s.accounts !== prev.accounts) followSpace();
    if (spaceKey(s) !== spaceKey(prev)) {
      windowCounts();
      // the Inbox's line about what was put away is the space's too
      void refreshNotice();
    }
  });
  if (getApp().spaceId !== null) windowCounts();
  return () => {
    offSpaces();
    offRemember();
    offFollow();
  };
}
