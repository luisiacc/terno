import type { PeopleList, PeopleOpenOrder, PeopleSearch, PersonItem, PersonPage, PersonPin } from "@terno/core";
import { peopleRows, type PeopleHeld, type PeopleRow } from "@terno/client/people";
import { create } from "zustand";
import { loadPeopleFilter, type PeopleFilterChoice } from "~/lib/people-filter";
import { loadPeopleOrder } from "~/lib/people-order";

/**
 * Plan 281: People's state. The list as the backend last said it (Open, then Everyone), the search typed into it and its
 * hits, and the page of the person selected (`AppState.person`). Rows for the virtualized list are derived (`peopleRows`).
 */
export interface PeopleState {
  list: PeopleList | null;
  /** what's typed in the list's search ("" for none) */
  query: string;
  /** the hits for `query`, once they've answered */
  hits: PeopleSearch | null;
  /** the selected person's page, by their key (null: not read yet, or nobody selected) */
  page: PersonPage | null;
  /** the person whose page is being read (their key and an address as seen), until it answers */
  reading: { key: string; email: string } | null;
  /** the list's last read failed (what was shown stays; it says so, with a way to try again) */
  failed: boolean;
  /** the page that didn't come, to try again */
  pageFailed: { key: string; email: string } | null;
  /**
   * The person being worked on, kept where their row was in Open while they stay selected: an act that changes what's
   * open with them (their last item done: nothing open) never moves the row from under the user. Let go on another person.
   * `index` is in Open as drawn (in `order`); a new order moves it with them (`setPeopleOrder`).
   */
  held: PeopleHeld | null;
  /**
   * The rows' "Last email" (nothing open with them): each one's last conversation's date by key, as their page's head says it
   * (0: none), read for the rows drawn (`askLastEmails`); `lastRev` moves when mail changes, and the drawn rows ask again.
   */
  lastEmails: ReadonlyMap<string, number>;
  lastRev: number;
  /** Later's "Pick a date…": the item it's for, from a person's page or the card (`PersonLaterDialog`) */
  laterPick: { item: PersonItem; via: "page" | "card" } | null;
  /** plan 287: the filter as set (remembered on this device); what's asked is `peopleFilter()` (a focused account alone) */
  filter: PeopleFilterChoice;
  /** plan 287: the scope (`peopleScopeKey`) `list` was read in: its empty line is said only for the scope asked now */
  listScope: string;
  /** plan 287: the search failed with nothing of its own to show (a new filter took its hits): said, with Retry */
  searchFailed: boolean;
  /** plan 354: Open's order (remembered on this device), applied where the rows are made */
  order: PeopleOpenOrder;
  /** plan 456: the people pinned to the top as drawn (`lib/people-pins.ts` keeps them: the settings', a change shown at once) */
  pins: readonly PersonPin[];
}

export const usePeople = create<PeopleState>(() => ({ list: null, query: "", hits: null, page: null, reading: null, failed: false, pageFailed: null, held: null, lastEmails: new Map(), lastRev: 0, laterPick: null, filter: loadPeopleFilter(), listScope: "", searchFailed: false, order: loadPeopleOrder(), pins: [] }));

export { indexOf, matchedParts, openNow, openShown, orderedOpen, peopleRows, pinKeys, type PeopleRow } from "@terno/client/people";

/** `peopleRows` of the state as it is now: what the list draws (Enter, j/k before the list has drawn), with the pins drawn. */
export const peopleRowsNow = ({ list, query, hits, held, order, pins }: PeopleState = usePeople.getState()): PeopleRow[] => peopleRows(list, query, hits, held, order, pins);

