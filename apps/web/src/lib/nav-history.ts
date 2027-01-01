/**
 * Plan 473 (replacing plan 24's page history): Back and Forward go through places. The app's state is the truth; the
 * browser's history only mirrors it, so Back and Forward (the browser's, ⌘[ / ⌘], the desktop menu, the mouse's side
 * buttons, a three-finger swipe) work as on any site. Pure: the history, the timers and what a traversal does to the
 * app are injected, so every ordering is unit-tested.
 *
 * The stack is a run of places (every one a visit the user made: a sidebar place, a space, an account's focus) and, in
 * List, at most one page above the last (a conversation, a new message, What matters' digest). Leaving a page goes back
 * over its entry rather than pushing the list again, so Back never lands on a page twice. history.back() is
 * asynchronous: while one is on its way, what the app shows next waits for its popstate (or a fallback, when there was
 * nothing to go back to).
 *
 * Only a visit pushes. Anything else that moves the place (history's own replay, a rename, a correction: a folder or
 * an account gone, a feature turned off) rewrites the entry it's on. An entry whose place has gone, or that is where
 * the app already is, is skipped in the direction of travel, never past this mailbox's own entries.
 */
import { parsePlace, samePlace, type Place } from "~/lib/place";

export type Page = "list" | "thread" | "compose";
/** what an entry holds: a place, or a page over one (the digest apart from a conversation: it has no thread) */
export type Kind = "place" | "thread" | "compose" | "digest";

/** What an entry carries (history.state). `mailbox` scopes it: Forward never reopens a thread of another store. */
export interface EntryState {
  terno: 2;
  kind: Kind;
  /** a conversation's */
  id?: number;
  /** the place: the one under a page too (a page is only ever over its own) */
  place: Place;
  /** a page's: the list it was opened over (listKey()); a place's: its own list (no search), its position's key */
  list: string;
  /** the entry's position in this tab's stack of Terno entries (0 at the first): the direction a traversal goes */
  idx: number;
  /** the visit's own name: where it was left (its cursor and scroll) is kept under it, in memory */
  key: string;
  mailbox: string;
  /** plan 107: how many renames this document had seen when the entry was written (only later ones apply to it) */
  renames: number;
  /** plan 107: the document that wrote it (renames are this document's own; a reload's entries can't be translated) */
  doc: string;
}

export interface HistoryLike {
  readonly state: unknown;
  pushState(state: unknown, unused: string, url?: string): void;
  replaceState(state: unknown, unused: string, url?: string): void;
  back(): void;
  forward(): void;
  go(delta: number): void;
}

export interface Shown {
  page: Page;
  /** the conversation's (the digest's is DIGEST_ID) */
  id: number | null;
  /** the list on screen (listKey()), a search's included */
  list: string;
  /** where the app is (a search's or a preview's: the place it was started from) */
  place: Place;
  /** that place's own list (no search, no preview) */
  placeList: string;
}

export interface NavHistoryDeps<P = unknown> {
  history: HistoryLike;
  /** this document's mailbox: its path and query (the web's ?mailbox=, a demo's) */
  mailbox: string;
  /** location.hash now */
  hash(): string;
  /** a Forward to a page over the place shown: that conversation (or the digest) */
  open(id: number): void;
  /** a Back from a page: the list */
  close(): void;
  /** a traversal to another place: shown, on its own list, where it was left (null: as the list remembers it) */
  restore(place: Place, list: string, position: P | null): void;
  /** is the place still there? */
  valid(place: Place): boolean;
  /** List's pages are shown (Split has none: a page's entry there is its place's) */
  pages(): boolean;
  /** the list on screen now (listKey()) */
  list(): string;
  /** a search or a preview is on: it stays outside history, so a traversal to another place is put back */
  held(): boolean;
  /** where a list is (`live`: the one on screen, measured now) or was just left */
  position(list: string, live: boolean): P | null;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  now(): number;
}

/** j/k between conversations replace the entry this long after the last move (Safari throws after 100 history calls in 10–30 s). */
export const REPLACE_DEBOUNCE_MS = 300;
/** a history.back() or forward() whose popstate never comes (nothing there): the traversal is over anyway */
export const TRAVERSAL_FALLBACK_MS = 500;
/** every history write shares this budget (WebKit: 100 per 10–30 s by version; Chromium: 200 per 10 s) */
export const WRITE_BUDGET = 60;
export const WRITE_WINDOW_MS = 10_000;
/** a run of gone or repeated places skipped by one Back is bounded */
const SKIPS_MAX = 50;
/** visits whose position is kept, and entries whose place a write the budget held back still has to say */
const VISITS_MAX = 100;
/** the digest's page (What matters' first row, DIGEST_ROW_ID) */
export const DIGEST_ID = 0;

export const BASE_URL = "#/";
export const threadUrl = (id: number): string => `#/thread/${id}`;
export const COMPOSE_URL = "#/compose";
export const DIGEST_URL = "#/digest";

const KINDS = new Set<Kind>(["place", "thread", "compose", "digest"]);

/** A list key with an account's folder renamed (listKey's shape: [view, account, category, review, filter, folder, …, query]). */
export function renameInList(list: string, accountId: number, from: string, to: string): string {
  try {
    const k = JSON.parse(list) as unknown[];
    if (Array.isArray(k) && k.length >= 7 && k[1] === accountId && k[5] === from) return JSON.stringify([...k.slice(0, 5), to, ...k.slice(6)]);
  } catch {
    // not a list key: as it is
  }
  return list;
}

/** A Terno entry of this mailbox, or null (another build's, another mailbox's, garbage). */
export function entryOf(state: unknown, mailbox: string): EntryState | null {
  if (!state || typeof state !== "object") return null;
  const e = state as Partial<EntryState>;
  if (e.terno !== 2 || e.mailbox !== mailbox || typeof e.list !== "string" || typeof e.key !== "string" || typeof e.doc !== "string") return null;
  if (!KINDS.has(e.kind!) || !Number.isSafeInteger(e.idx) || e.idx! < 0 || !Number.isSafeInteger(e.renames) || e.renames! < 0) return null;
  if (e.kind === "thread" && !(typeof e.id === "number" && Number.isSafeInteger(e.id) && e.id > 0)) return null;
  const place = parsePlace(e.place);
  return place ? { ...(e as EntryState), place } : null;
}

export interface NavHistory<P = unknown> {
  /** the app changed (called on every change; transitions are worked out against what was last shown). `visit`: the user went there */
  sync(next: Shown, visit?: boolean): void;
  /** the window's popstate */
  onPop(state: unknown): void;
  /** ⌘[ and its kin on the list (a page's Back closes the page instead): the place before, if this tab has one */
  back(): boolean;
  forward(): void;
  /**
   * Plan 581: where Back or Forward would lead, for its list to be asked for first: another place this document wrote or came
   * by; null where it can't say (a page's entry, one from before a reload, a traversal of the browser's on its way).
   */
  neighbour(dir: -1 | 1): { place: Place; list: string; position: P | null } | null;
  /**
   * Plan 581: goes to that place now, and the browser after it (its popstate, some ms later, is ours): a key pressed next
   * never acts on the place being left. False where `neighbour` can't say: `back` and `forward` then.
   */
  step(dir: -1 | 1): boolean;
  /**
   * At boot, before the first list load: the entry the app opens on becomes this place's (a reload keeps its position
   * in the stack). The conversation to reopen (a reload on one of this mailbox's, `pages`: List), or null.
   */
  boot(shown: Omit<Shown, "page" | "id">, pages: boolean): number | null;
  /** plan 107: the list it's on was renamed (a folder's new key): the page stays, its entry moves to the new list */
  relist(from: string, to: string): void;
  /** plan 107: a folder renamed, shown or not: entries over it (any filter or query) follow it (round 20 #4) */
  refolder(accountId: number, from: string, to: string): void;
  /** for tests: what the machine believes is on screen, and what's in flight */
  inspect(): { shown: Shown; idx: number; traversing: boolean; pendingReplace: number | null; visits: number };
}

export function createNavHistory<P = unknown>(deps: NavHistoryDeps<P>): NavHistory<P> {
  const { history, mailbox } = deps;
  // plan 107: renames while this document lives, in order: a list's (the one shown) and a folder's (shown or not).
  // An entry follows only those after it was written (round 21 #3, #4: chained renames compose; a folder made
  // again under an old name keeps its own new entries); an entry a reload left predates them all
  type Rename = { kind: "list"; from: string; to: string } | { kind: "folder"; accountId: number; from: string; to: string };
  const renames: Rename[] = [];
  const doc = Math.random().toString(36).slice(2);
  const newKey = () => Math.random().toString(36).slice(2);
  /** an entry's place a write the budget held back (it was never written): by the entry's key, until it can be */
  const overrides = new Map<string, { place: Place; list: string; renames: number }>();
  /** an entry's list and place, as they should read now: what the budget held back, then this document's renames since */
  const translated = (e: EntryState): { list: string; place: Place } => {
    // (a place entry's: the page above it shares its visit's key, and keeps its own list)
    const o = e.kind === "place" ? overrides.get(e.key) : undefined;
    let { list, place } = o ?? e;
    const since = o ? o.renames : e.doc === doc ? e.renames : 0;
    for (let i = Math.max(0, since); i < renames.length; i++) {
      const r = renames[i]!;
      if (r.kind === "list") {
        if (list === r.from) list = r.to;
        continue;
      }
      if (place.accountId === r.accountId && place.folder === r.from) place = { ...place, folder: r.to };
      list = renameInList(list, r.accountId, r.from, r.to);
    }
    return { list, place };
  };

  let shown: Shown | null = null;
  /** the entry the app's place is on: its position and its visit's name */
  let at = { idx: 0, key: newKey() };
  /**
   * A back(), forward() or go() on its way. `absorb`: ours to swallow (closing a page over `expect`, putting back a
   * traversal a search holds); else a traversal to apply when it lands (the user's Back or Forward, a skip past gone or
   * repeated places, `count` of them so far). Meanwhile what the app shows waits in `queued`.
   */
  let inflight: { absorb: boolean; expect: number | null; count: number; timer: unknown; /** plan 581: the app is there already */ stepped?: boolean } | null = null;
  let queued: { next: Shown; visit: boolean } | null = null;
  /** a page's entry is written above the place's (its push may have been held back: then the browser is on the place) */
  let paged = false;
  let replace: { id: number; list: string; timer: unknown } | null = null;
  const visits = new Map<string, P>();
  /** the conversation a visit's page was on when it closed, its entry still an earlier one's (j, then Esc within the debounce): Forward's */
  const leftOn = new Map<string, number>();
  /** plan 581: the entries written or landed on, by their place in the stack (what `history` won't say until it's there) */
  const seen = new Map<number, EntryState>();
  const writes: number[] = [];
  /** the budget's timer: the entry a held-back write was for, written once there's room (if it's still on top) */
  let owedTimer: unknown = null;

  const top = () => entryOf(history.state, mailbox);
  const pageKind = (s: Shown): Kind => (s.page === "compose" ? "compose" : s.id === DIGEST_ID ? "digest" : "thread");
  const placeEntry = (s: Shown, idx = at.idx, key = at.key): EntryState => ({ terno: 2, kind: "place", place: s.place, list: s.placeList, idx, key, mailbox, renames: renames.length, doc });
  const pageEntry = (s: Shown): EntryState => ({ terno: 2, kind: pageKind(s), ...(pageKind(s) === "thread" ? { id: s.id! } : {}), place: s.place, list: s.list, idx: at.idx + 1, key: at.key, mailbox, renames: renames.length, doc });
  const urlOf = (e: EntryState) => (e.kind === "thread" ? threadUrl(e.id!) : e.kind === "compose" ? COMPOSE_URL : e.kind === "digest" ? DIGEST_URL : /^#?\/?$/.test(deps.hash()) ? undefined : BASE_URL);
  const hasPage = () => {
    const k = top()?.kind;
    return k !== undefined && k !== "place";
  };

  function cap<K, V>(map: Map<K, V>) {
    if (map.size > VISITS_MAX) map.delete(map.keys().next().value!);
  }

  function note(e: EntryState) {
    seen.delete(e.idx);
    seen.set(e.idx, e);
    cap(seen);
  }

  /** Every write goes through the budget; false: none was made (over it, or the browser refused: its own limit, a SecurityError). */
  function write(kind: "push" | "replace", e: EntryState): boolean {
    const now = deps.now();
    while (writes.length && writes[0]! <= now - WRITE_WINDOW_MS) writes.shift();
    if (writes.length >= WRITE_BUDGET) return false;
    writes.push(now);
    try {
      if (kind === "push") history.pushState(e, "", urlOf(e));
      else history.replaceState(e, "", urlOf(e));
      // (a push drops what was ahead of it)
      if (kind === "push") for (const idx of seen.keys()) if (idx > e.idx) seen.delete(idx);
      note(e);
      return true;
    } catch {
      return false;
    }
  }
  /** a place that couldn't be written: the entry it's on says it as it comes back, and is written once there's room */
  function owe(s: Shown) {
    overrides.delete(at.key);
    overrides.set(at.key, { place: s.place, list: s.placeList, renames: renames.length });
    cap(overrides);
    if (owedTimer !== null) return;
    const now = deps.now();
    owedTimer = deps.setTimer(settleOwed, Math.max(1, (writes[0] ?? now) + WRITE_WINDOW_MS - now));
  }
  function settleOwed() {
    owedTimer = null;
    const e = top();
    const o = e?.kind === "place" ? overrides.get(e.key) : undefined;
    if (!e || !o || !shown || e.key !== at.key) return;
    if (write("replace", placeEntry(shown))) overrides.delete(e.key);
    else owe(shown);
  }
  /** a place pushed: over budget, the entry it's on becomes it instead (a Back step is lost, never the app's place) */
  function pushPlace(s: Shown): void {
    const e = placeEntry(s, at.idx + 1, newKey());
    if (write("push", e)) at = { idx: e.idx, key: e.key };
    else owe(s);
  }
  function replacePlace(s: Shown): void {
    if (write("replace", placeEntry(s))) overrides.delete(at.key);
    else owe(s);
  }
  /** a page pushed: over budget, none (closing it then finds its place on top, and goes nowhere) */
  function pushPage(s: Shown): void {
    if (!write("push", pageEntry(s))) return;
    paged = true;
    leftOn.delete(at.key);
  }
  /** the page's own entry rewritten; one that has none (its push held back) gets it now */
  function replacePage(s: Shown): void {
    if (!hasPage()) return pushPage(s);
    if (write("replace", pageEntry(s))) leftOn.delete(at.key);
  }

  function remember(key: string, position: P | null) {
    visits.delete(key);
    if (position !== null) visits.set(key, position);
    cap(visits);
  }

  /** a pending replace: written now if it is still for the page on top, else dropped */
  function flushReplace(write: boolean) {
    if (!replace) return;
    deps.clearTimer(replace.timer);
    const { id } = replace;
    replace = null;
    if (!write) {
      leftOn.set(at.key, id);
      cap(leftOn);
    }
    if (write && shown && shown.page === "thread" && (top()?.kind === "thread" || (top()?.kind === "place" && !paged))) replacePage(shown);
  }

  /** what the app showed while the browser was on its way: applied once it has landed */
  function drain() {
    const next = queued;
    queued = null;
    if (next) apply(next.next, next.visit);
  }
  function endInflight() {
    if (!inflight) return;
    deps.clearTimer(inflight.timer);
    inflight = null;
  }
  /** a traversal of ours; `absorb` swallows its pop; its fallback ends it when no pop comes (nothing there) */
  function travel(o: { absorb: boolean; expect?: number | null; count?: number; onFallback?: () => void }, go: () => void) {
    const fallback = o.onFallback ?? (() => (endInflight(), drain()));
    inflight = { absorb: o.absorb, expect: o.expect ?? null, count: o.count ?? 0, timer: deps.setTimer(fallback, TRAVERSAL_FALLBACK_MS) };
    go();
  }

  function closeOver(): boolean {
    // the page's entry is on top: back over it (its popstate is ours); with none (over budget, a reload's), nothing to do
    flushReplace(false);
    if (!hasPage()) return false;
    paged = false;
    travel({ absorb: true, expect: at.idx }, () => history.back());
    return true;
  }

  function apply(next: Shown, visit: boolean) {
    if (inflight) {
      // the browser hasn't landed: what's on top is still the entry it is leaving. The latest wish waits, whatever it is
      // (back on the list included: a page opened and closed meanwhile leaves nothing to push); a visit stays one
      queued = { next, visit: visit || (queued?.visit ?? false) };
      return;
    }
    const prev = shown ?? next;
    shown = next;
    if (!samePlace(prev.place, next.place)) {
      if (prev.page !== "list") {
        if (next.page !== "list" && !visit) {
          // the page stays and its place moved under it (a rename): the same entry, rewritten
          flushReplace(false);
          return replacePage(next);
        }
        // a page closing as the place changes: back over it first, then the place
        shown = { ...prev, page: "list", id: null };
        if (closeOver()) {
          queued = { next, visit };
          return;
        }
        shown = next;
      }
      if (visit) {
        remember(at.key, deps.position(prev.placeList, false));
        pushPlace(next);
      } else replacePlace(next);
      if (next.page !== "list") pushPage(next);
      return;
    }
    if (prev.page === next.page && prev.id === next.id) {
      // the list beside it is another now (Unread, All): the page's entry is over that one, so Forward finds it
      if (next.page !== "list" && prev.list !== next.list) {
        flushReplace(false);
        replacePage(next);
      }
      return;
    }
    if (next.page === "list") return void closeOver();
    if (prev.page === "list") {
      flushReplace(false);
      return pushPage(next);
    }
    if (next.page === "thread" && prev.page === "thread" && next.id !== DIGEST_ID && prev.id !== DIGEST_ID) {
      // j/k, an action's advance: one entry, written once the moves pause
      if (replace) deps.clearTimer(replace.timer);
      const r = { id: next.id!, list: next.list, timer: null as unknown };
      r.timer = deps.setTimer(() => replace === r && flushReplace(true), REPLACE_DEBOUNCE_MS);
      replace = r;
      return;
    }
    // a conversation becomes a new message, the digest or the other way round: the same entry (leaving it lands on the list)
    flushReplace(false);
    replacePage(next);
  }

  /** the browser is on an entry the app won't show (its place gone, or the one it's in): one more step the same way */
  function skipOn(dir: -1 | 1, idx: number, count: number): void {
    const settle = () => {
      // nowhere further (the first entry, the last, or too many): the entry it's on becomes where the app is, and what
      // the app did meanwhile goes on from there (a visit still one)
      endInflight();
      if (!shown) return;
      at = { idx, key: top()?.key ?? at.key };
      paged = false;
      replacePlace(shown);
      if (shown.page !== "list") pushPage(shown);
      drain();
    };
    if (count > SKIPS_MAX || (dir < 0 && idx === 0)) return settle();
    travel({ absorb: false, count, onFallback: settle }, () => (dir < 0 ? history.back() : history.forward()));
  }

  /** the known entry a step that way, if it's another place still there, and nothing else is on its way */
  function beside(dir: -1 | 1): EntryState | null {
    if ((inflight && !inflight.stepped) || queued?.visit || !shown || shown.page !== "list" || deps.held()) return null;
    const e = seen.get(at.idx + dir);
    if (e?.kind !== "place") return null;
    const { place } = translated(e);
    return !samePlace(place, shown.place) && deps.valid(place) ? e : null;
  }
  /** the browser follows the app to the entry it stepped to (several quick steps: the rest once it has landed on the first) */
  function follow(from: number): void {
    travel({ absorb: true, expect: at.idx }, () => history.go(at.idx - from));
    inflight!.stepped = true;
  }

  function onPop(state: unknown): void {
    flushReplace(false);
    const was = inflight;
    endInflight();
    const e = entryOf(state, mailbox);
    if (e) note(e);
    if (was?.absorb && (!e || was.expect === null || e.idx === was.expect)) {
      // the back() we asked for (or the step putting a traversal back): it changes nothing in the app
      if (was.stepped && e) {
        if (e.idx !== at.idx) return follow(e.idx);
        // (renamed since it was written, or held back by the budget: written as it is now)
        const { list, place } = translated(e);
        if (list !== e.list || !samePlace(place, e.place)) replacePlace({ ...shown!, list, place, placeList: list });
      }
      return drain();
    }
    if (!shown) return;
    const cur = paged ? at.idx + 1 : at.idx;
    if (queued?.visit && !samePlace(queued.next.place, shown.place)) {
      // the user went somewhere while the browser was on its way: that newer wish wins, from the entry it landed on
      if (e) {
        const t = translated(e);
        at = { idx: e.kind === "place" ? e.idx : e.idx - 1, key: e.key };
        // (on a page's entry, the app is taken as on that page: the place goes over it once it's closed)
        shown = { ...shown, place: t.place, placeList: t.list, page: e.kind === "place" ? "list" : e.kind === "compose" ? "compose" : "thread", id: e.kind === "thread" ? e.id! : e.kind === "digest" ? DIGEST_ID : null };
        paged = e.kind !== "place";
      } else {
        at = { idx: cur + 1, key: newKey() };
        paged = false;
      }
      return drain();
    }
    // whatever else waited is the old place's (a row clicked as Back went): the traversal wins
    queued = null;
    if (!e) {
      // not one of ours (a link typed in: a new entry above): where the app is, written over it
      at = { idx: cur + 1, key: newKey() };
      paged = false;
      if (shown.page !== "list") {
        shown = { ...shown, page: "list", id: null };
        deps.close();
      }
      return replacePlace(shown);
    }
    const { list, place } = translated(e);
    const here = samePlace(place, shown.place);
    // (a step's own popstate, later than its fallback: the app is there)
    if (here && e.key === at.key && e.kind === "place" && shown.page === "list" && !paged) return drain();
    if (e.kind !== "place" && e.kind !== "compose" && here && list === deps.list() && deps.pages()) {
      // Forward onto the page over this list: it opens again
      at = { idx: e.idx - 1, key: e.key };
      paged = true;
      const last = leftOn.get(e.key);
      shown = { ...shown, list, page: "thread", id: e.kind === "digest" ? DIGEST_ID : (last ?? e.id!) };
      if (e.list !== list || e.place !== place || (last !== undefined && last !== e.id)) replacePage(shown);
      return deps.open(shown.id!);
    }
    if (here && shown.page !== "list") {
      // Back from a page to its own place (or onto a new message's entry, its draft in the strip): the list
      at = { idx: e.kind === "place" ? e.idx : e.idx - 1, key: e.key };
      paged = false;
      shown = { ...shown, page: "list", id: null };
      deps.close();
      if (e.kind !== "place") replacePlace(shown);
      return;
    }
    const delta = e.idx - cur;
    if (deps.held()) {
      // a search or a preview is on (only Esc leaves it): the browser goes back where it was
      travel({ absorb: true, expect: cur }, () => history.go(-delta || 1));
      return;
    }
    const dir: -1 | 1 = delta <= 0 ? -1 : 1;
    if (here || !deps.valid(place)) return skipOn(dir, e.idx, (was?.count ?? 0) + 1);
    // another place (a page's entry over one, after a skip, is its place): the one left keeps where it was, the one
    // come to opens where it was left
    if (shown.page === "list") remember(at.key, deps.position(shown.placeList, true));
    const wasPage = shown.page !== "list";
    at = { idx: e.idx, key: e.key };
    paged = false;
    shown = { page: "list", id: null, list, place, placeList: list };
    if (wasPage) deps.close();
    deps.restore(place, list, visits.get(e.key) ?? null);
    if (e.kind !== "place" || e.list !== list || e.place !== place) replacePlace(shown);
  }

  return {
    sync: (next, visit = false) => apply(next, visit),
    onPop,
    refolder(accountId, from, to) {
      if (from !== to) renames.push({ kind: "folder", accountId, from, to });
    },
    relist(from, to) {
      // entries other than this one (Forward's, Back's) can't be rewritten: their list is translated as they come
      // back (Codex code review round 16 #3)
      if (from !== to) renames.push({ kind: "list", from, to });
      if (!shown || shown.list !== from) return;
      flushReplace(false);
      shown = { ...shown, list: to };
      const t = top();
      if (t && t.kind !== "place" && t.list === from && shown.page !== "list") replacePage(shown);
    },
    back() {
      if (inflight || !shown || shown.page !== "list" || at.idx === 0) return false;
      // (the entry below is this tab's own: idx counts this mailbox's entries from the first)
      travel({ absorb: false }, () => history.back());
      return true;
    },
    forward() {
      if (inflight) return;
      travel({ absorb: false }, () => history.forward());
    },
    neighbour(dir) {
      const e = beside(dir);
      return e && { ...translated(e), position: visits.get(e.key) ?? null };
    },
    step(dir) {
      const e = beside(dir);
      if (!e) return false;
      flushReplace(false);
      const { list, place } = translated(e), from = at.idx;
      remember(at.key, deps.position(shown!.placeList, true));
      at = { idx: e.idx, key: e.key };
      paged = false;
      shown = { page: "list", id: null, list, place, placeList: list };
      if (!inflight) follow(from);
      deps.restore(place, list, visits.get(e.key) ?? null);
      return true;
    },
    boot(s, pages) {
      const e = top();
      const base: Shown = { ...s, page: "list", id: null };
      shown = base;
      // a reload keeps its place in the stack (the entries below are still this tab's)
      if (e?.kind === "thread" && pages) {
        at = { idx: Math.max(0, e.idx - 1), key: newKey() };
        shown = { ...base, page: "thread", id: e.id! };
        paged = true;
        replacePage(shown);
        return e.id!;
      }
      at = { idx: e ? e.idx : 0, key: newKey() };
      replacePlace(base);
      return null;
    },
    inspect: () => ({ shown: shown!, idx: at.idx, traversing: inflight !== null, pendingReplace: replace?.id ?? null, visits: visits.size }),
  };
}
