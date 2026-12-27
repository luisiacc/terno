/**
 * Plan 326: spaces in the window. A space is a view over some accounts: while one is active, "every account" means
 * its accounts, so each read that names no account asks for them (`windowAccounts`) and the window shows Terno as if
 * only they were connected. Switching is the one way in or out (`switchSpace`); each space keeps the place it was left
 * at for this session, and the active one is remembered on this device.
 */
import { outOfAllInbox, type Space, type SpaceEdit, type SpaceMoved, type SpacesSnapshot } from "@terno/core";
import { t } from "@terno/i18n";
import { client } from "~/rpc/connection";
import { undoAction } from "~/lib/actions";
import { registerUndo, snack } from "~/lib/snack";
import { refreshNotice } from "~/lib/put-away";
import { useReminders } from "~/lib/reminders";
import { useFollowups } from "~/state/followups";
import { create } from "zustand";
import { arrivingAt, getApp, markVisit, navigate, overInbox, setApp, useApp, type AppState } from "~/state/app";
import { go, type Way } from "~/lib/going";
import { pillAt } from "~/lib/pill-memory";
import { activeSpace, inWindow, spaceAccounts, spaceKey, switchableSpaces, windowAccounts as scopeAccounts } from "~/state/space-scope";

export { activeSpace, inWindow, spaceAccounts, spaceKey, switchableSpaces, windowAccountList } from "~/state/space-scope";
export { windowCounts } from "~/state/window-counts";
import { windowCounts } from "~/state/window-counts";

/** A read's accounts when it names none: the space's, or nothing (every account). */
export const windowAccounts = (s: Parameters<typeof spaceAccounts>[0] = getApp()): readonly number[] | undefined => scopeAccounts(s);

// ── switching

/** Where a space was left: enough to go back there (the reader's conversation too), for this session. */
type Place = Pick<AppState, "view" | "accountId" | "categoryId" | "folder" | "gmailTab" | "inboxPill" | "reviewCategoryId" | "reminders" | "followups" | "putAway" | "today" | "people" | "soloAccountId" | "selectedId" | "readerOpen">;
/** (with the accounts the space had then: another membership since, and the conversation it held may be another's) */
const places = new Map<string, { place: Place; members: string }>();
const placeOf = (s: AppState): Place => ({ view: s.view, accountId: s.accountId, categoryId: s.categoryId, folder: s.folder, gmailTab: s.gmailTab, inboxPill: s.inboxPill, reviewCategoryId: s.reviewCategoryId, reminders: s.reminders, followups: s.followups, putAway: s.putAway, today: s.today, people: s.people, soloAccountId: s.soloAccountId, selectedId: s.selectedId, readerOpen: s.readerOpen });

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
  // plan 473: one Back step, whatever it writes on the way (its own place, its conversation's page)
  markVisit();
  places.set(s.spaceId ?? "", { place: placeOf(s), members: spaceKey(s) });
  const place = leftIn(s, id);
  setApp({ spaceId: id, ...AFRESH });
  if (place) {
    // the place first, its conversation's page after: List closes a page when the list under it changes (lib/page)
    setApp({ ...place, readerOpen: false });
    if (place.readerOpen) setApp({ readerOpen: true });
    return;
  }
  navigate(SPACE_INBOX);
}

/** what switching writes before the space's own place */
const AFRESH = { soloAccountId: null, accountId: null, query: "", checked: new Set<number>(), anchorId: null, scope: null, selectedId: null, readerOpen: false } satisfies Partial<AppState>;
const SPACE_INBOX = { view: "inbox", accountId: null, categoryId: null } as const;

/** Where a space was left, as it stands now; null: its Inbox. */
function leftIn(s: AppState, id: string | null): Place | null {
  const ids = id === null ? null : spaceAccounts({ ...s, spaceId: id });
  const saved = places.get(id ?? "");
  const back = saved && validIn(saved.place, s, ids) ? saved.place : null;
  // plan 579: its Inbox on the pill that Inbox has now (an account's may have changed out of the space)
  const inboxPill = back && overInbox(back) ? pillAt({ accountId: back.accountId, spaceId: id, inboxPills: s.inboxPills }) : back?.inboxPill;
  // its accounts changed since it was left, or its pill: the place stands, but not the conversation it had open
  const same = saved?.members === spaceKey({ ...s, spaceId: id }) && inboxPill === back?.inboxPill;
  return back && !same ? { ...back, inboxPill: inboxPill!, selectedId: null, readerOpen: false } : back;
}

/** Plan 581: `switchSpace` by a gesture, its list with it. */
export function goToSpace(id: string | null): void {
  go(wayToSpace(id), () => switchSpace(id));
}
export const wayToSpace = (id: string | null): Way => ({ writes: (s) => ({ spaceId: id, ...AFRESH, ...(leftIn(s, id) ?? arrivingAt({ ...s, spaceId: id, ...AFRESH }, SPACE_INBOX)) }) });

/** Plan 326: a search in a space, widened to every account: the space left, the query kept. */
export function searchEveryAccount(): void {
  const { query } = getApp();
  switchSpace(null);
  // every account's place may be focused on one: the search is every account's all the same
  setApp({ query, soloAccountId: null });
}

/** The space at a place in the list (⌃1 is the first), or every account for 0. */
export function switchToNumber(n: number): void {
  if (n === 0) return goToSpace(null);
  const space = switchableSpaces(getApp())[n - 1];
  if (space) goToSpace(space.id);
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
/**
 * Written for the device (a new window, the next launch) and for this window (its reload, which may bring back the
 * conversation it had open: that window's space, never the one another window chose since; "" is every account).
 */
function remember(id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, id);
    sessionStorage.setItem(KEY, id ?? "");
  } catch {
    // private mode: remembered for this session only
  }
}

/** At start: the remembered space, if spaces are on and it's still there with an account. */
export function restoredSpace(s: Pick<AppState, "settings" | "spaces" | "accounts">): Partial<AppState> {
  let id: string | null = null;
  try {
    // this window's own first (a reload), else the device's
    id = sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY);
  } catch {
    return {};
  }
  if (id === null || id === "") return {};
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
  const spaces = snapshot.spaces;
  // a place the new list leaves outside the space goes in the same write (the app state would otherwise read it as leaving)
  const ids = spaceAccounts({ ...s, spaces });
  const outside = (id: number | null) => ids !== null && id !== null && !ids.includes(id);
  const moved = outside(s.accountId) || outside(s.soloAccountId);
  // the active space lost an account: what's open may be that account's, so the reader starts again with the new list
  const before = spaceAccounts(s);
  const shrank = before !== null && ids !== null && before.some((id) => !ids.includes(id));
  // (its checks too: an Archive must never reach rows the window no longer shows)
  setApp({ spaces, ...(moved ? { accountId: null, soloAccountId: null } : {}), ...(shrank ? { selectedId: null, readerOpen: false, checked: new Set(), anchorId: null, scope: null } : {}) });
  if (moved) navigate({ view: "inbox", accountId: null, categoryId: null }, "auto");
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
    navigate({ view: "inbox", accountId: null, categoryId: null }, "auto");
  }
}

/**
 * One change to the spaces; what it can't do is said (a snack), or thrown to a field that says it (`inline`). Answers the
 * backend's reply, or null when it failed.
 */
export async function editSpace(edit: SpaceEdit, o: { inline?: boolean } = {}): Promise<{ space: Space | null; index: number; moved?: SpaceMoved } | null> {
  try {
    const r = await client.call("spaces.edit", { edit: edit as never });
    applySpaces(r.snapshot);
    return { space: r.space, index: r.index, ...(r.moved && { moved: r.moved }) };
  } catch (error) {
    if (o.inline) throw error;
    snack.error(error instanceof Error ? error.message : String(error));
    return null;
  }
}

/**
 * Plan 326: may this account be dropped on that space's square? Not on the space the window is in (it's there), nor,
 * from every account, on a space that already has it.
 */
export function takesAccount(s: Pick<AppState, "settings" | "spaces" | "spaceId" | "accounts">, accountId: number, spaceId: string): boolean {
  const to = s.spaces.find((x) => x.id === spaceId);
  if (!to) return false;
  const from = activeSpace(s);
  return from ? from.id !== to.id : !to.accounts.includes(accountId);
}

/**
 * Plan 326: an account dropped on a space's square goes into that space, out of the one the window is in (from every
 * account, only in), said with an Undo that puts both spaces' accounts back as they were.
 */
export async function moveAccountToSpace(accountId: number, spaceId: string): Promise<void> {
  const s = getApp();
  if (!takesAccount(s, accountId, spaceId)) return;
  const to = s.spaces.find((x) => x.id === spaceId)!;
  const from = activeSpace(s);
  const r = await editSpace({ kind: "moveAccount", accountId, from: from?.id ?? null, to: spaceId });
  if (!r) return;
  const account = s.accounts.find((a) => a.id === accountId)?.displayName ?? "";
  const undo = registerUndo(async () => {
    const edit = undoMove(accountId, from?.id ?? null, to.id, r.moved ?? { added: true, removed: from !== null });
    if (edit) await editSpace(edit);
  });
  snack.success(t(from ? "space.accountMoved" : "space.accountAdded", { account, space: to.name }), { duration: 6000, action: undoAction(undo, t("common.undo")) });
}

/**
 * A move's Undo: only what the backend says it changed goes back (another window's edit meanwhile stays), in one edit
 * (back into the space it left, checked for room before it leaves the other: never in neither). The space it went to
 * deleted since: back where it was all the same.
 */
export function undoMove(accountId: number, from: string | null, to: string, moved: SpaceMoved): SpaceEdit | null {
  if (from !== null && moved.removed) return { kind: "moveAccount", accountId, from: moved.added && getApp().spaces.some((x) => x.id === to) ? to : null, to: from };
  return moved.added ? { kind: "account", id: to, accountId, on: false } : null;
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

// ── counts: the window's (state/window-counts, light enough for the connection's own recovery to import)

/**
 * Installed once the window is ready: the backend's spaces as they change, the active one remembered, and the counts
 * asked again for another space. Nothing runs while spaces are off: the subscriptions compare and return.
 */
export function installSpaces(): () => void {
  const offSpaces = client.on("spaces", applySpaces);
  // a window that was away (a reconnect) missed what changed: the backend's list, if it's newer
  const offAttach = client.onAttach(() => void client.call("spaces.list", {}).then(applySpaces, () => {}));
  // and one now: a change announced while this window was starting (before this listened) isn't missed
  void client.call("spaces.list", {}).then(applySpaces, () => {});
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
  const offBadges = installBadges();
  return () => {
    offBadges();
    offSpaces();
    offAttach();
    offRemember();
    offFollow();
  };
}

// ── the sidebar's due numbers in a space, or with an account out of the all-accounts Inbox

/**
 * Which accounts the window's due numbers are read for, as a key ("" when the lists' own numbers stand): a space's (plan
 * 326), or every account's while one is out of the all-accounts Inbox (plan 356: Follow-ups of every account leaves it out;
 * Reminders doesn't, so its number stays the list's own).
 */
const badgeKey = (s: AppState): string => {
  const space = spaceKey(s);
  if (space) return `space:${space}`;
  const out = outOfAllInbox(s.accounts);
  return out.length ? `out:${out.join(",")}` : "";
};

/**
 * Plan 326: a space's due reminders and late follow-ups. Their snapshots carry thread ids only, so in a space the two
 * numbers are read for its accounts, when a space is entered and whenever either list changes; nothing while there's none.
 * Plan 356: outside a space with an account out of the all-accounts Inbox, the late follow-ups as Follow-ups lists them.
 */
const useBadges = create<{ key: string; reminders: number | null; followups: number } | null>(() => null);
let badgeAsk = 0;
async function readBadges(): Promise<void> {
  const mine = ++badgeAsk;
  const s = getApp();
  const key = badgeKey(s);
  if (!key) return useBadges.setState(null, true);
  const accounts = windowAccounts(s);
  // (outside a space, the accounts in the all-accounts Inbox named as the key has them: a read the backend answers before
  // the switch is written can't count the old set, Codex code review)
  const out = new Set(outOfAllInbox(s.accounts));
  const within = accounts ?? s.accounts.filter((a) => !out.has(a.id)).map((a) => a.id);
  try {
    const [due, followups] = await Promise.all([
      !accounts ? null : useReminders.getState().due ? client.call("reminders.threads", { dueOnly: true, accounts: [...within] }).then((r) => r.items.length) : 0,
      useFollowups.getState().late.size ? client.call("followups.threads", { onTop: false, accounts: [...within] }).then((r) => r.items.filter((t) => useFollowups.getState().late.has(t.id)).length) : 0,
    ]);
    if (mine === badgeAsk && badgeKey(getApp()) === key) useBadges.setState({ key, reminders: due, followups }, true);
  } catch {
    // the next change asks again
  }
}

type Badges = { reminders: number | null; followups: number } | null;
const badgesOf = (key: string, b: { key: string } & NonNullable<Badges> | null): Badges => (key && b?.key === key ? b : key ? { reminders: key.startsWith("space:") ? 0 : null, followups: 0 } : null);

/** The window's numbers (null: the lists' own numbers stand; `reminders` null: its own). */
export const useWindowBadges = (): Badges => badgesOf(useApp(badgeKey), useBadges());
/** The same, read now (outside React). */
export const windowBadges = (): Badges => badgesOf(badgeKey(getApp()), useBadges.getState());

function installBadges(): () => void {
  const offs = [
    useApp.subscribe((s, prev) => {
      if (badgeKey(s) !== badgeKey(prev)) void readBadges();
    }),
    useReminders.subscribe((s, prev) => {
      if (spaceKey(getApp()) && (s.due !== prev.due || s.byThread !== prev.byThread)) void readBadges();
    }),
    useFollowups.subscribe((s, prev) => {
      if (badgeKey(getApp()) && s.late !== prev.late) void readBadges();
    }),
    // mail moved (another client's Trash, a sync): the space's counts came again, its due numbers with them (a space's
    // reminders too; outside one, a late follow-up moving changes the snapshot or names its conversation, Codex code review)
    useApp.subscribe((s, prev) => {
      if (spaceKey(s) && s.counts !== prev.counts && (useReminders.getState().due || useFollowups.getState().late.size)) void readBadges();
    }),
    // and a conversation with a reminder or a late follow-up changed (Trash elsewhere), though no total did
    client.on("changed", ({ threadIds }) => {
      if (!badgeKey(getApp())) return;
      const reminders = useReminders.getState().byThread;
      const late = useFollowups.getState().late;
      if (threadIds.some((id) => reminders.has(id) || late.has(id))) void readBadges();
    }),
  ];
  if (badgeKey(getApp())) void readBadges();
  return () => offs.forEach((off) => off());
}
