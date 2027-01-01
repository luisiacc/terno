import { flushSync } from "react-dom";
import { PEOPLE_LAST_MAX, personItemId, personKey, personSince, sortPeopleOpen, type PeopleFilter, type PeopleOpenOrder, type PeopleList, type PersonItem, type PersonPage } from "@terno/core";
import { t } from "@terno/i18n";
import { peopleAllAccounts, spaceAccounts, windowAccountList } from "~/state/space-scope";
import type { LeftRows } from "~/lib/actions";
import { aiFeaturesOffered } from "~/lib/ai";
import { actOnTask, taskOf } from "~/lib/dated";
import { actOnFollowup } from "~/lib/followups";
import { go, wayTo } from "~/lib/going";
import { morph, morphSettled } from "~/lib/morph";
import { closePage, currentPage, listLayout, openThread, showList } from "~/lib/page";
import { focusReader } from "~/lib/pane-focus";
import { noteOpen } from "~/lib/reminders";
import { effectivePeopleFilter, savePeopleFilter, type PeopleFilterChoice } from "~/lib/people-filter";
import { savePeopleOrder } from "~/lib/people-order";
import { pinEvents, togglePersonPin } from "~/lib/people-pins";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { getApp, navigate, setApp, useApp, type AppState } from "~/state/app";
import { openShown, peopleRowsNow, pinKeys, usePeople, type PeopleRow } from "~/state/people";
import { loadThread } from "~/state/threads";

/**
 * Plan 281: People's ways in and out, its reads and its acts. The list and the page are read when People opens and again
 * when What matters or mail changes (`todayChanged`, `changed`; one read at a time, the next one owed after it): nothing is
 * polled. An act's change is drawn as morphs (plan 251): the item leaves the page and its person's row at once, then, once
 * the act has answered, the list and the page as they now are land together in one more (the row's place in Everyone when
 * it was their last), after the first has finished. j/k, a mail change and a selection draw at once, never moving.
 */

/** item ids an act is taking out: kept out of whatever a read brings until the act has answered and settled */
const leaving = new Set<string>();
/** acts whose settled read is still to come: the event-driven reads wait for it (it reads everything) */
let settling = 0;

const withoutLeaving = (list: PeopleList): PeopleList => (leaving.size ? [...leaving].reduce(withoutListItem, list) : list);
const pageWithoutLeaving = (page: PersonPage | null): PersonPage | null => (page && leaving.size ? [...leaving].reduce(withoutItem, page) : page);

/** The sidebar's People: the view (its list is read as it shows); in a focused account, that account's (plan 287). */
export function openPeople(): void {
  go({ ...wayTo({ people: true }), also: peopleAhead }, () => navigate({ people: true }));
}

/** Plan 581: the first visit's list, on its way before People shows (a later one shows what it had; a focused account's scope is read there). */
function peopleAhead(): Promise<void> | undefined {
  return usePeople.getState().list === null && getApp().soloAccountId === null ? loadPeople(true) : undefined;
}

/** Plan 287: the focused account People is in, else null (People of every account). */
export const peopleSolo = (s: Pick<AppState, "people" | "soloAccountId" | "accountId">): number | null => (s.people && s.soloAccountId !== null && s.accountId === s.soloAccountId ? s.soloAccountId : null);

/** Plan 287: what every read of People asks for: the filter as set, a focused account alone. */
export function peopleFilter(): PeopleFilter {
  const s = getApp();
  // plan 326: a space's People: its accounts' chips, and the space as a bound of its own; plan 356: every account's leaves
  // out one out of the all-accounts Inbox (the reader's card names no filter: it's whole)
  return effectivePeopleFilter(usePeople.getState().filter, windowAccountList(s), peopleSolo(s), spaceAccounts(s), peopleAllAccounts(s));
}

/**
 * Plan 287: the scope People reads in and its generation. When the filter or the focused account changes, every read on its
 * way (the list, the page, the search, a conversation opening, the rows' dates) is dropped as it answers, and Enter's
 * queued open with them; the person being worked on is let go of. What's drawn stays until the new reads answer.
 */
const scope = { key: "", gen: 0 };

function currentScope(): { filter: PeopleFilter; key: string; gen: number } {
  const filter = peopleFilter();
  const key = JSON.stringify(filter);
  // (the first scope of the session follows none: nothing of another is on screen)
  if (key !== scope.key && scope.key === "") scope.key = key;
  if (key !== scope.key) {
    scope.key = key;
    scope.gen++;
    listSeq++;
    pageSeq++;
    searchSeq++;
    opening++;
    hitsFor = "";
    enterWhenIn = null;
    lastAsked.clear();
    // nothing of another scope stays on screen to be read or acted on (Codex code review): its list and hits (a search's
    // rows would join one scope's open items to the other's hits), the page (its New message and items are of other
    // accounts) and the rows' dates; the person stays chosen, their page read again
    // (the person's address as seen goes on, as the page being read: a +tag is another address to the search, Codex review)
    const at = pageAddress();
    usePeople.setState((s) => ({ held: null, list: null, hits: null, failed: false, searchFailed: false, page: null, pageFailed: null, reading: at, lastEmails: new Map(), lastRev: s.lastRev + 1 }));
  }
  return { filter, key, gen: scope.gen };
}

/** Plan 287: the scope the list on screen was read in is the one asked now (its empty line is said only then). */
export const listInScope = (): boolean => usePeople.getState().listScope === JSON.stringify(peopleFilter());

/** Plan 287: a new filter, remembered on this device; People reads again in it (the list, a search, the page). */
export function setPeopleFilter(choice: PeopleFilterChoice): void {
  usePeople.setState({ filter: choice });
  savePeopleFilter(choice);
  if (getApp().people) refreshPeople();
}

/**
 * Plan 354: Open's order, remembered. A row held in place (the person worked on) stays held: in Open, at their place in the
 * new order; with nothing open now, where it was (so Open, and the keyboard on its heading, never go from under the user).
 */
export function setPeopleOrder(order: PeopleOpenOrder): void {
  const { order: was, held, list, pins } = usePeople.getState();
  if (was === order) return;
  const at = held && list ? openShown(list, order, new Set(pinKeys(pins))).findIndex((p) => p.key === held.key) : -1;
  usePeople.setState({ order, held: held && (at >= 0 ? { key: held.key, index: at } : held) });
  savePeopleOrder(order);
}

/** Everything People shows, read now (it opened, or its scope changed). */
export function refreshPeople(): void {
  void loadPeople();
  const { query } = usePeople.getState();
  if (query.trim()) searchPeople(query);
  reloadPage();
}

let listSeq = 0;
let waitingForIndex = false;

/** The list as the backend says it now, Everyone kept when it hasn't changed (`known`) and is of this scope. */
async function fetchList(at: { filter: PeopleFilter; key: string }): Promise<PeopleList> {
  const { list: shown, listScope } = usePeople.getState();
  const held = shown && listScope === at.key ? shown : null;
  const list = await client.call("people.list", { ...(held ? { known: held.everyoneVersion } : {}), filter: at.filter });
  return list.everyone ? list : { ...list, everyone: held?.everyone ?? [] };
}

/** Reads the list (Open, Everyone); while the index is being made ready, one call waits for it, then the list (and a search) reads again. */
export async function loadPeople(ahead = false): Promise<void> {
  const at = currentScope();
  const mine = ++listSeq;
  const current = () => mine === listSeq && (ahead || getApp().people);
  try {
    const list = await fetchList(at);
    if (!current()) return;
    usePeople.setState({ list: withoutLeaving(list), failed: false, listScope: at.key });
    if (list.index === "warming") waitForIndex();
  } catch {
    // said where the list is, with a way to try again; what was shown stays
    if (current()) usePeople.setState({ failed: true });
  }
}

function waitForIndex(): void {
  if (waitingForIndex) return;
  waitingForIndex = true;
  void client
    .call("people.ready", {})
    .then(() => {
      if (!getApp().people) return;
      void loadPeople();
      // (a page read before them may lack the person's name, and whether their domain's icon may be asked for)
      if (usePeople.getState().page) reloadPage();
      // a name typed while the contacts were getting ready is looked for again
      const { query } = usePeople.getState();
      if (query.trim()) searchPeople(query);
    })
    .catch(() => {})
    .finally(() => (waitingForIndex = false));
}

let searchSeq = 0;
/** the query the hits shown answer, and one whose first match Enter asked for before its answer came */
let hitsFor = "";
let enterWhenIn: { query: string; inputs: number } | null = null;

/** What's typed in the list's field: names and addresses only, answered as it's typed (a late answer is dropped; a failed one keeps the last). */
export function searchPeople(query: string): void {
  const { filter } = currentScope();
  const mine = ++searchSeq;
  if (enterWhenIn?.query !== query) enterWhenIn = null;
  usePeople.setState({ query, searchFailed: false, ...(query.trim() ? {} : { hits: null }) });
  if (!query.trim()) return void (hitsFor = "");
  client.call("people.search", { query, filter }).then(
    (hits) => {
      if (mine !== searchSeq) return;
      // (an answer while the contacts warm up isn't one: Enter waits for the one after)
      hitsFor = hits.index === "warming" ? "" : query;
      usePeople.setState({ hits });
      if (hits.index === "warming") return waitForIndex();
      // Enter pressed before this answer: only while nothing else was typed or pressed meanwhile, still in People
      const asked = enterWhenIn;
      if (asked?.query !== query) return;
      enterWhenIn = null;
      if (asked.inputs === inputs && getApp().people) openFirst();
    },
    // a failed one keeps the last hits; with none to keep (a new filter took them), it says so, with Retry (plan 287)
    (e: unknown) => {
      if (mine !== searchSeq || (e as { code?: string } | null)?.code === "CANCELLED") return;
      if (!usePeople.getState().hits) usePeople.setState({ searchFailed: true });
    },
  );
}

/** Enter in the list's field: the first person of what's typed (waiting for its answer), or of the list. */
export function enterSearch(): void {
  const { query } = usePeople.getState();
  if (query.trim() && hitsFor !== query) return void (enterWhenIn = { query, inputs });
  openFirst();
}

function openFirst(): void {
  const first = peopleRowsNow().find((r) => r.kind === "person");
  if (first?.kind !== "person") return;
  selectPerson(first.key, first.email);
  // (once the list has drawn this answer's rows: the hits may have just come)
  afterDraw(() => peopleList.toKey?.(first.key, true));
}

/** Esc on a row while the list is a search's: the whole list again, the keyboard staying on that person. */
export function clearPeopleSearch(): boolean {
  if (!getApp().people || !usePeople.getState().query) return false;
  const on = document.activeElement?.closest<HTMLElement>("[data-testid=person-row]")?.dataset.key;
  if (!on && !document.activeElement?.closest("[data-testid=people]")) return false;
  searchPeople("");
  const key = on ?? getApp().person;
  afterDraw(() => {
    if (!key || !peopleList.toKey?.(key, true)) peopleList.focusSearch?.();
  });
  return true;
}

/** C on a person's page: its New message (to them, from the account you last wrote them with). */
export function personWrite(): boolean {
  const s = getApp();
  if (!s.people || s.person === null || s.selectedId !== null) return false;
  const button = document.querySelector<HTMLElement>("[data-testid=person-page] [data-testid=person-write]");
  button?.click();
  return button !== null;
}

let pageSeq = 0;

/** Selects a person: their page shows (the reader in Split, the list's pane in List), read now (again, if it didn't come). */
export function selectPerson(key: string, email: string): void {
  const s = getApp();
  // another person: the one held in place goes back to where the list puts them; the way back to a conversation goes
  if (usePeople.getState().held?.key !== key) usePeople.setState({ held: null });
  if (cameFrom.at?.person !== key) cameFrom.at = null;
  if (s.person === key && s.selectedId === null && usePeople.getState().page?.key === key) return;
  setApp({ person: key, selectedId: null, anchorId: null, readerOpen: false });
  void loadPage(key, email);
}

/** Back from a person's page in List (its "‹ People" and Esc): the list again, where it was, the keyboard on their row. */
export function leavePerson(to: "row" | "search" = "row"): void {
  const key = getApp().person;
  if (key === null) return;
  pageSeq++;
  opening++;
  setApp({ person: null, selectedId: null, anchorId: null });
  usePeople.setState({ page: null, reading: null, pageFailed: null, held: null });
  // (their row, else the search: a filter may have left them out of the list, plan 287)
  afterDraw(() => (to === "search" || !peopleList.toKey?.(key, true) ? peopleList.focusSearch?.() : undefined));
}

async function loadPage(key: string, email: string): Promise<void> {
  const { filter } = currentScope();
  const mine = ++pageSeq;
  const current = () => mine === pageSeq && getApp().people && getApp().person === key;
  const shown = usePeople.getState().page;
  usePeople.setState({ reading: { key, email }, pageFailed: null, ...(shown?.key === key ? {} : { page: null }) });
  try {
    const page = await client.call("people.person", { email, filter });
    if (!current()) return;
    usePeople.setState({ page: pageWithoutLeaving(page), reading: null });
  } catch {
    if (mine === pageSeq) usePeople.setState({ reading: null, pageFailed: { key, email } });
  }
}

/** Whose page is shown, and an address of theirs as seen (never the key's spelling, unless that's all there is). */
function pageAddress(): { key: string; email: string } | null {
  const s = getApp();
  if (!s.people || s.person === null) return null;
  const p = usePeople.getState();
  const email = p.page?.key === s.person ? p.page.email : p.reading?.key === s.person ? p.reading.email : p.pageFailed?.key === s.person ? p.pageFailed.email : s.person;
  return { key: s.person, email };
}

/** The selected person's page, read again (a change of mail, coming back to People). */
export function reloadPage(): void {
  const at = pageAddress();
  if (at) void loadPage(at.key, at.email);
}

/**
 * An act has answered (or its Undo has): the list and the page as they now are, read together and drawn in one morph once
 * the item's own leave has finished; then its item is no longer kept out.
 */
async function settle(ids: readonly string[]): Promise<void> {
  const page = pageAddress();
  const at = currentScope();
  const lists = ++listSeq;
  const pages = ++pageSeq;
  try {
    const [list, read] = await Promise.all([fetchList(at), page ? client.call("people.person", { email: page.email, filter: at.filter }) : Promise.resolve(null)]);
    for (const id of ids) leaving.delete(id);
    // a read made meanwhile (a new filter) left these items out while they were leaving: the scope now is read again
    // once this settles (Codex code review: a failed Done stayed hidden)
    if (lists !== listSeq || pages !== pageSeq) again = true;
    await morphSettled();
    morph(() => {
      if (!getApp().people) return;
      if (lists === listSeq) usePeople.setState({ list: withoutLeaving(list), failed: false, listScope: at.key });
      if (page && pages === pageSeq && getApp().person === page.key) usePeople.setState({ page: pageWithoutLeaving(read), reading: null });
    });
  } catch {
    for (const id of ids) leaving.delete(id);
    again = true;
  } finally {
    settling--;
    if (again) reread();
  }
}

/** Tries the page that didn't come again. */
export function retryPage(): void {
  const s = getApp();
  const { pageFailed } = usePeople.getState();
  if (s.person !== null && pageFailed?.key === s.person) void loadPage(s.person, pageFailed.email);
}

let opening = 0;

/**
 * Where a person's page was left (its scroll, the line a conversation was opened from), by person: coming back to it
 * from that conversation finds it there, the keyboard back on that line.
 */
export const pagePlaces = new Map<string, { top: number; from: string | null }>();
const PLACES_MAX = 50;

/** Notes where a person's page is, before a conversation takes its place. */
export function notePagePlace(key: string, top: number, from: string | null): void {
  pagePlaces.delete(key);
  pagePlaces.set(key, { top, from });
  if (pagePlaces.size > PLACES_MAX) pagePlaces.delete(pagePlaces.keys().next().value!);
}

/**
 * An item or a conversation on a person's page opens its conversation: read first, then shown in one change (never an
 * empty reader); one that can't be read says so and the page stays; a newer click, another person or leaving People
 * meanwhile opens nothing.
 */
export function openFromPerson(threadId: number): void {
  const mine = ++opening;
  const person = getApp().person;
  void loadThread(threadId).then((detail) => {
    const s = getApp();
    if (mine !== opening || !s.people || s.person !== person) return;
    if (!detail) return void snack.error(t("people.openFailed"));
    noteOpen(threadId);
    openThread(threadId);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement === null) focusReader();
    });
  });
}

/** Esc and the reader's Close on a conversation opened from a person's page (Split): their page again. */
export function closePersonConversation(): boolean {
  const s = getApp();
  if (!s.people || s.selectedId === null || listLayout()) return false;
  opening++;
  setApp({ selectedId: null, anchorId: null });
  return true;
}

/**
 * Done, Remove and Later on an item of a person's page: What matters' own acts (one snack, one exact Undo), a reply owed to
 * you through follow-ups'. Done and Remove take the item off the page and off the person's row at once, in one morph (their
 * last: the row falls into its place in Everyone); Later keeps it (it's still open, further on): the answer moves it.
 */
export async function actOnPersonItem(item: PersonItem, action: "done" | "dismiss" | "later", at?: number, via: "pointer" | "keyboard" = "keyboard"): Promise<void> {
  const id = personItemId(item);
  const gone = action !== "later";
  settling++;
  holdPerson();
  // (a click may have focused the button first: the guard goes by how it was pressed)
  if (gone && via === "pointer") shieldPointer();
  if (gone) {
    // the keyboard goes to the next item drawn (else the one before, else the page's New message), never to nowhere;
    // the ⋯ menu's Remove counts as the item's own (its menu is drawn apart from the row)
    // (across the page's groups: the last one open, the first put off is next)
    const drawn = [...document.querySelectorAll<HTMLElement>("[data-testid=person-page] [data-testid=person-item]")];
    const at = drawn.findIndex((el) => el.dataset.item === id);
    const next = at < 0 ? undefined : (drawn[at + 1] ?? drawn[at - 1])?.dataset.item;
    const was = document.activeElement;
    const hadFocus = was?.closest("[data-testid=person-item]") != null || was?.closest("[data-testid=person-item-menu]") != null;
    takeOff(id);
    if (hadFocus) {
      requestAnimationFrame(() =>
        next
          ? focusItem(next)
          : listLayout()
            ? document.querySelector<HTMLElement>("[data-testid=person-back]")?.focus({ preventScroll: true })
            : (() => {
                // nothing left on their page: the keyboard back on their row, never on a button that starts something
                const key = getApp().person;
                if (!key || !peopleList.toKey?.(key, true)) peopleList.focusSearch?.();
              })(),
      );
    }
  }
  const left: LeftRows = {
    // Undo's answer lands as the act's did: the list and the page together, in one morph
    async undo(run) {
      settling++;
      const back = keepKeyboard();
      try {
        await run();
      } finally {
        // (settle gives the count back, a failed Undo too: else a later sync would never be read)
        await settle([]);
      }
      back(id);
    },
    // (a failure reads the truth again: another act may have landed meanwhile)
    failed: () => {},
  };
  await actOn(item, action, at, left);
  const back = gone ? null : keepKeyboard();
  await settle(gone ? [id] : []);
  // Later keeps the item (further on, under Later): the keyboard stays on it
  back?.(id);
}

/** What matters' own act on an item (one snack, one exact Undo), a reply owed to you through follow-ups'. */
async function actOn(item: PersonItem, action: "done" | "dismiss" | "later", at: number | undefined, left?: LeftRows): Promise<void> {
  if (item.kind === "awaiting") return void (await actOnFollowup(item.row, action, at, left));
  const task = taskOf(item.item.why, Date.now(), item.item.thread);
  // (a waiting conversation's snack names what was done, its subject: with their person, who it's with goes without saying)
  if (task) await actOnTask(task.kind === "waiting" ? { ...task, name: item.item.thread.subject?.trim() || task.name } : task, action, at, left);
}

/**
 * Done and Later on the person card (a chip's menu, owner after the QA panel): the same acts, one snack and its Undo; the
 * menu has closed with the choice, and the cards are read again with What matters' change.
 */
export function actOnCardItem(item: PersonItem, action: "done" | "later", at?: number): Promise<void> {
  return actOn(item, action, at);
}

/** Later's "Pick a date…" (a person's page, or the card): What matters' picker, for this item. */
export function pickPersonLater(item: PersonItem, via: "page" | "card" = "page"): void {
  usePeople.setState({ laterPick: { item, via } });
  setApp({ dialog: "personLater" });
}

/** The picker's moment: the act, as the page's or the card's Later would have. */
export function laterFromPersonPicker(pick: { item: PersonItem; via: "page" | "card" }, at: number): void {
  void (pick.via === "card" ? actOnCardItem(pick.item, "later", at) : actOnPersonItem(pick.item, "later", at));
}

/**
 * Asked as an act (or its Undo) begins, with the keyboard on a person's page (or in the menu the act came from, or
 * nowhere): once its answer is drawn, the keyboard on its item again, unless the user has typed or pressed since or gone
 * to someone else.
 */
function keepKeyboard(): (id: string) => Promise<void> {
  const was = document.activeElement;
  const on = !was || was === document.body || was.closest("[data-testid=person-page]") !== null || was.closest("[role=menu]") !== null;
  const asked = inputs;
  const person = getApp().person;
  return async (id) => {
    // (the settled read lands in a morph: its item is the one drawn after it)
    await morphSettled();
    if (on && asked === inputs && getApp().person === person) focusItem(id);
  };
}

function focusItem(id: string): void {
  document.querySelector<HTMLElement>(`[data-testid=person-item][data-item="${CSS.escape(id)}"] [data-testid=person-item-open]`)?.focus({ preventScroll: true });
}

/** How long the page's items take no clicks after one is done by a click: the next item slides under the pointer. */
const SHIELD_MS = 350;
let shield: ReturnType<typeof setTimeout> | undefined;

/** A second click of a double click lands on the item that took the done one's place: the items wait it out. */
function shieldPointer(): void {
  const page = document.querySelector<HTMLElement>("[data-testid=person-page]");
  if (!page) return;
  page.dataset.shield = "";
  clearTimeout(shield);
  shield = setTimeout(() => delete page.dataset.shield, SHIELD_MS);
}

/** The selected person's row is kept where it is in Open while they stay selected (an act may change their place). */
function holdPerson(): void {
  const key = getApp().person;
  const { list, held, order, pins } = usePeople.getState();
  if (key === null || held?.key === key || !list) return;
  // (Open as drawn: the pinned are in Pinned, which an act never reorders, plan 456)
  const pinned = new Set(pinKeys(pins));
  if (pinned.has(key)) return;
  const index = openShown(list, order, pinned).findIndex((p) => p.key === key);
  if (index >= 0) usePeople.setState({ held: { key, index } });
}

/**
 * D, ⇧D and b on an item of a person's page with the keyboard on it: Done, Remove and its ⋯ menu (Later first), as What matters'
 * keys do on its rows. False when the keyboard isn't on one (the keys are What matters' then).
 */
export function personKeyAct(action: "done" | "dismiss" | "later"): boolean {
  if (!getApp().people) return false;
  const el = document.activeElement?.closest<HTMLElement>("[data-testid=person-item]");
  const id = el?.dataset.item;
  const item = id ? usePeople.getState().page?.items.find((x) => personItemId(x) === id) : undefined;
  if (!el || !item) return false;
  if (action === "later") {
    // b opens the item's ⋯ menu, Later's choices first; an item that can't be put off leaves b to What matters
    const more = el.querySelector<HTMLElement>("[data-testid=person-item-more]");
    if (!more) return false;
    more.click();
  } else void actOnPersonItem(item, action);
  return true;
}

/**
 * Plan 456: p in People, with no conversation open over a page: the person the keyboard is on (a row), else the one
 * selected, pinned to the top or unpinned. False when there's none.
 */
export function pinPersonHere(): boolean {
  const s = getApp();
  if (!s.people || s.selectedId !== null) return false;
  const el = document.activeElement;
  const onRow = el instanceof HTMLElement && el.dataset.testid === "person-row" ? el.dataset.key : undefined;
  const key = onRow ?? s.person;
  if (key == null) return false;
  const row = (peopleList.rows?.() ?? peopleRowsNow()).find((r): r is Extract<PeopleRow, { kind: "person" }> => r.kind === "person" && r.key === key);
  const page = usePeople.getState().page;
  const who = row ? { email: row.email, name: row.name } : page?.key === key ? { email: page.email, name: page.name || page.email } : null;
  if (!who) return false;
  void togglePersonPin(who.email, who.name);
  if (onRow) keepKeyboardOn(key);
  return true;
}

/**
 * Plan 456: the keyboard was on a person's row as they were pinned or unpinned (p, the row's menu): it stays with them
 * where their row lands, else (only the pin kept them in the list) on the search, never nowhere. Not if the user has
 * gone somewhere since.
 */
export function keepKeyboardOn(key: string): void {
  afterDraw(() => {
    const at = document.activeElement;
    const lost = at === null || at === document.body || at.closest("[data-testid=people-rows]") !== null;
    if (lost && !peopleList.toKey?.(key, true)) peopleList.focusSearch?.();
  });
}

/** Enter and → on a person's row: their page, the keyboard on its first item (or New message) once it's drawn. */
let focusPage = false;
export function enterPerson(key: string, email: string): void {
  focusPage = true;
  selectPerson(key, email);
  if (usePeople.getState().page?.key === key) takePageFocus();
}

/** The page drawn: the keyboard comes in when it was asked to (Enter or → on its row). */
export function takePageFocus(): void {
  if (!focusPage) return;
  const target = document.querySelector<HTMLElement>("[data-testid=person-page] [data-testid=person-item-open]") ?? document.querySelector<HTMLElement>("[data-testid=person-page] [data-testid=person-write]");
  if (!target) return;
  focusPage = false;
  target.focus({ preventScroll: true });
}

/** ← and Esc on a person's page (Split): the keyboard back on their row. */
export function backToRow(): boolean {
  const key = getApp().person;
  if (!getApp().people || key === null || listLayout() || !document.activeElement?.closest("[data-testid=person-page]")) return false;
  peopleList.toKey?.(key, true);
  return true;
}

/** The item leaves the page and its person's row now, in one morph, and stays out of any read until its act has settled. */
function takeOff(id: string): void {
  leaving.add(id);
  // a read already on its way doesn't bring it back
  listSeq++;
  pageSeq++;
  morph(() => usePeople.setState(({ page, list }) => ({ page: page && withoutItem(page, id), list: list && withoutListItem(list, id), reading: null })));
}

export const withoutItem = (page: PersonPage, id: string): PersonPage => ({ ...page, items: page.items.filter((i) => personItemId(i) !== id) });

/** The list without an item: its person's row says their next one, or (none left) leaves Open for their place in Everyone. */
export function withoutListItem(list: PeopleList, id: string): PeopleList {
  const now = Date.now();
  const open = list.open.flatMap((p) => {
    if (!p.items.some((i) => personItemId(i) === id)) return [p];
    const items = p.items.filter((i) => personItemId(i) !== id);
    // (its open time as the rest says it: what's left may be only what isn't open yet, Codex code review)
    return items.length ? [{ ...p, items, since: personSince(items, now) }] : [];
  });
  // a pinned person's row says it too (plan 456, Codex code review): their next one, or nothing open
  const pinned = list.pinned?.map((p) => {
    if (!p.open?.items.some((i) => personItemId(i) === id)) return p;
    const items = p.open.items.filter((i) => personItemId(i) !== id);
    return { ...p, open: items.length ? { ...p.open, items, since: personSince(items, now) } : null };
  });
  // in Open's order again (their place may have changed: plan 354's order reads it as the backend's)
  return { ...list, open: sortPeopleOpen(open, now), ...(pinned && { pinned }) };
}

const morphIds = new Map<string, number>();
/**
 * A view-transition name for a person's row (`p`) or a page's item (`i`): a short stable one per key for the session (a key
 * is an address, never a CSS name), so the same person is the same element across a morph.
 */
export function morphName(kind: "p" | "i", key: string): string {
  const id = `${kind}:${key}`;
  let n = morphIds.get(id);
  if (n === undefined) morphIds.set(id, (n = morphIds.size));
  return `people-${kind}${n}`;
}

/** What the list component registers: its rows as drawn, bringing a person's row into view (and the keyboard to it), its search field. */
/** `toKey`: false when the key has no row in the list (a search's hit beyond Everyone's bound) */
export const peopleList: { rows?: () => readonly PeopleRow[]; toKey?: (key: string, focus: boolean) => boolean; focusSearch?: () => void } = {};

/**
 * Every key and press the user makes, counted: focus put somewhere a frame or two after it was asked for (once a row is
 * drawn, once the page has gone) goes only if nothing was typed or pressed meanwhile, never taking the keyboard from
 * where the user has gone since (Esc, then / at once: the search keeps it).
 */
let inputs = 0;
export const inputCount = (): number => inputs;

/** `run` two frames on (the list drawn after a change), unless the user has typed or pressed meanwhile. */
function afterDraw(run: () => void): void {
  const asked = inputs;
  requestAnimationFrame(() => requestAnimationFrame(() => asked === inputs && run()));
}

/** j/k in People: the next (or previous) person, their page with them; no motion (a key pressed many times a day). */
export function movePerson(delta: number): void {
  // the rows as drawn (memoized by the list), headings stepped over
  const people = (peopleList.rows?.() ?? peopleRowsNow()).filter((r): r is Extract<PeopleRow, { kind: "person" }> => r.kind === "person");
  if (!people.length) return;
  const onRow = document.activeElement?.getAttribute("data-testid") === "person-row" ? (document.activeElement as HTMLElement).dataset.key : undefined;
  const at = people.findIndex((r) => r.id === (onRow ?? getApp().person));
  const row = people[at < 0 ? (delta > 0 ? 0 : people.length - 1) : Math.max(0, Math.min(people.length - 1, at + delta))]!;
  // List: the page covers the list, so j/k walk the rows (Enter opens one); Split: the page follows the selection
  if (listLayout()) return void peopleList.toKey?.(row.key, true);
  selectPerson(row.key, row.email);
  // the keyboard on a row goes along with the selection
  peopleList.toKey?.(row.key, onRow !== undefined);
}

/** Plan 140: an address's conversations, mail they sent or were sent, everywhere (plan 64): "Conversations with …" */
export function searchConversationsWith(email: string): void {
  setApp({ query: email, view: "all", categoryId: null, reviewCategoryId: null, checked: new Set(), scope: null });
}

/** Opens People on someone (the person menu's "Open in People"): the view, then their page; Esc there comes back. */
export function openInPeople(email: string): void {
  const s = getApp();
  const key = personKey(email);
  // where it was asked from (a conversation): Esc on their page goes back there (owner, after the QA panel). A rule's
  // preview is no place to come back to (leaving it ends it, as Review's way back has it); a conversation opened from
  // another person's page is (Codex review): that person, People's search, the conversation
  const at = pageAddress();
  const from: Return | null = s.actionPreview
    ? null
    : s.people
      ? s.selectedId !== null && at
        ? { person: key, selectedId: s.selectedId, within: { person: at.key, email: at.email, query: usePeople.getState().query } }
        : null
      : { person: key, selectedId: s.selectedId, mailbox: { query: s.query, solo: s.soloAccountId, place: { view: s.view, accountId: s.accountId, categoryId: s.categoryId, reviewCategoryId: s.reviewCategoryId, folder: s.folder, gmailTab: s.gmailTab, inboxPill: s.inboxPill, reminders: s.reminders, followups: s.followups, putAway: s.putAway, today: s.today } } };
  if (!s.people) navigate({ people: true });
  if (usePeople.getState().query) searchPeople("");
  enterPerson(key, email);
  cameFrom.at = from;
}

interface Return {
  /** whose page "Open in People" went to */
  person: string;
  selectedId: number | null;
  /** asked from a mailbox: its place, a search's words, the account a search was focused on (plan 108) */
  mailbox?: { query: string; solo: number | null; place: Required<Omit<Parameters<typeof navigate>[0], "people">> };
  /** asked from a conversation opened on another person's page: that person, People's search */
  within?: { person: string; email: string; query: string };
}
/** (an object's property, not a module let: the React Compiler and a read-then-reset of a let don't mix) */
const cameFrom: { at: Return | null } = { at: null };

/**
 * Esc on a person's page reached by "Open in People" (and nowhere else since: still that person, no conversation opened
 * over it): back to the conversation it was asked from, where it was. False otherwise (Esc is the page's own).
 */
export function returnFromPeople(): boolean {
  const r = cameFrom.at;
  const s = getApp();
  if (!r || !s.people || s.person !== r.person || s.selectedId !== null) return false;
  const el = document.activeElement;
  if (el && el !== document.body && !el.closest("[data-testid=person-page]")) return false;
  cameFrom.at = null;
  if (r.within) {
    if (usePeople.getState().query !== r.within.query) searchPeople(r.within.query);
    selectPerson(r.within.person, r.within.email);
    if (r.selectedId !== null) openFromPerson(r.selectedId);
    return true;
  }
  if (!r.mailbox) return true;
  navigate(r.mailbox.place, "auto");
  if (r.mailbox.query || r.mailbox.solo !== null) setApp({ query: r.mailbox.query, soloAccountId: r.mailbox.solo });
  if (r.selectedId !== null) {
    noteOpen(r.selectedId);
    openThread(r.selectedId);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement === null) focusReader();
    });
  }
  return true;
}

/**
 * `/` and the palette's search in People: its field, where it can be reached. In List, a person's page over
 * the list gives way first (the field is the list's).
 */
export function focusPeopleSearch(): void {
  showList();
  // at once where the field is on screen (a frame's wait loses what's typed next); after the page gives way in List
  if (!listLayout() || getApp().person === null) return void peopleList.focusSearch?.();
  // (drawn before this returns: the next key typed is the field's, never a command)
  flushSync(() => {
    if (currentPage() !== "list") closePage();
    leavePerson("search");
  });
  peopleList.focusSearch?.();
}

/**
 * The person card's reads (the chip's menu): asked for on the chip's hover or focus, kept per person and conversation until
 * What matters or mail changes, so the menu opens with its head at once, or (asked only on the click) within
 * `CARD_WAIT_MS`, else without it.
 */
const cards = new Map<string, { page: PersonPage | null; ready: Promise<PersonPage | null> }>();
export const CARD_WAIT_MS = 250;
const CARDS_MAX = 40;
const cardKey = (email: string, threadId: number) => `${personKey(email)}\n${threadId}`;

/** Starts reading someone's card beside a conversation (nothing while AI features aren't offered). */
export function prefetchCard(email: string, threadId: number): Promise<PersonPage | null> {
  const key = cardKey(email, threadId);
  const had = cards.get(key);
  if (had) return had.ready;
  if (!aiFeaturesOffered(getApp())) return Promise.resolve(null);
  const entry: { page: PersonPage | null; ready: Promise<PersonPage | null> } = { page: null, ready: Promise.resolve(null) };
  entry.ready = client.call("people.person", { email, conversations: 6, except: threadId }).then(
    (page) => (entry.page = page),
    () => {
      cards.delete(key);
      return null;
    },
  );
  cards.set(key, entry);
  // (a few dozen people's cards at most: the oldest goes)
  if (cards.size > CARDS_MAX) cards.delete(cards.keys().next().value!);
  return entry.ready;
}

/** The card as read so far: null until it answers. */
export const cardOf = (email: string, threadId: number): PersonPage | null => cards.get(cardKey(email, threadId))?.page ?? null;

/** Waits for the card at most `CARD_WAIT_MS` (the menu's open never waits longer). */
export async function cardWithin(email: string, threadId: number): Promise<PersonPage | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), CARD_WAIT_MS)));
  try {
    return await Promise.race([prefetchCard(email, threadId), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** the keys asked for since mail last changed (each row asked once per change) */
const lastAsked = new Set<string>();

/**
 * The rows drawn with nothing open: their last conversation's date, as their page says it (one date, one rule), asked for
 * those not asked since mail last changed, at most `PEOPLE_LAST_MAX` at once. Nothing while People isn't shown.
 */
export function askLastEmails(rows: readonly { key: string; email: string }[]): void {
  if (!getApp().people) return;
  // (in the filter's accounts; an answer or a failure from another scope is dropped, plan 287)
  const { filter, gen } = currentScope();
  const want = rows.filter((r) => !lastAsked.has(r.key)).slice(0, PEOPLE_LAST_MAX);
  if (!want.length) return;
  for (const r of want) lastAsked.add(r.key);
  client.call("people.lastEmails", { emails: want.map((r) => r.email), filter }).then(
    ({ last }) => {
      if (gen !== scope.gen) return;
      usePeople.setState((s) => {
        const next = new Map(s.lastEmails);
        for (const r of want) next.set(r.key, last[r.email] ?? 0);
        return { lastEmails: next };
      });
    },
    () => {
      if (gen === scope.gen) for (const r of want) lastAsked.delete(r.key);
    },
  );
}

let rereading = false;
let again = false;

/**
 * What People shows, read again on a change (the list, the page, a search's counts): one at a time, the next owed after it
 * (a sync's changes come many a second); none while an act is settling (its own read takes in everything).
 */
function reread(): void {
  if (settling > 0 || rereading) {
    again = true;
    return;
  }
  again = false;
  rereading = true;
  // the rows' last emails are asked again as they're drawn (what's shown stays until each answers)
  lastAsked.clear();
  usePeople.setState((s) => ({ lastRev: s.lastRev + 1 }));
  const { query } = usePeople.getState();
  if (query.trim()) searchPeople(query);
  void Promise.all([loadPeople(), (async () => {
    const at = pageAddress();
    if (at) await loadPage(at.key, at.email);
  })()]).finally(() => {
    rereading = false;
    if (again && getApp().people) reread();
  });
}

/** Plan 287: the stored filter without the accounts that are gone. */
function pruneFilter(accounts: readonly { id: number }[]): void {
  const { filter } = usePeople.getState();
  const kept = filter.accounts.filter((id) => accounts.some((a) => a.id === id));
  if (kept.length === filter.accounts.length) return;
  const next = { ...filter, accounts: kept };
  usePeople.setState({ filter: next });
  savePeopleFilter(next);
}

/** At boot: People reads again when What matters or mail changes, only while it shows; the cards are read again when asked. */
export function installPeople(): void {
  // (before any handler: the key that asks for a move is counted before it asks)
  for (const type of ["keydown", "pointerdown"] as const) window.addEventListener(type, () => void inputs++, { capture: true });
  client.on("todayChanged", () => {
    cards.clear();
    if (getApp().people) reread();
  });
  // a conversation moved (to Trash, back, answered): what's open may have changed, and the page's conversations
  client.on("changed", () => {
    cards.clear();
    if (getApp().people) reread();
  });
  // People left, or another person chosen there: no way back to the conversation "Open in People" came from
  useApp.subscribe((s) => {
    if (cameFrom.at && (!s.people || s.person !== cameFrom.at.person)) cameFrom.at = null;
  });
  // plan 456: the pins the backend holds changed (here, once the edit answered; another window; another device): the list
  // alone reads again, so a pinned person's row has what's open with them whatever its date
  pinEvents.settled = () => {
    if (getApp().people && settling === 0) void loadPeople();
  };
  // plan 278's rules moved (who is a person): what People shows, read again
  client.on("personRules", () => {
    if (getApp().people) reread();
  });
  // plan 287: the scope moved under an open People (the focus ended and People stayed, an account came or went); an account
  // gone leaves the filter as it's remembered too (else it would still say "in your filter" with nothing chosen), checked
  // against the accounts the app has once it's ready (they may have gone while this window was closed)
  if (getApp().ready) pruneFilter(getApp().accounts);
  useApp.subscribe((s, prev) => {
    if (s.ready && (s.accounts !== prev.accounts || !prev.ready)) pruneFilter(s.accounts);
    if (s.people && (s.accounts !== prev.accounts || s.soloAccountId !== prev.soloAccountId || s.accountId !== prev.accountId || s.spaceId !== prev.spaceId || s.spaces !== prev.spaces) && prev.people && JSON.stringify(peopleFilter()) !== scope.key) refreshPeople();
  });
  // AI features no longer offered: People goes (its row too), back to the Inbox; the cards read go with it
  useApp.subscribe((s, prev) => {
    if (!aiFeaturesOffered(prev) || aiFeaturesOffered(s)) return;
    cards.clear();
    if (s.people) navigate({ view: "inbox" }, "auto");
  });
}
