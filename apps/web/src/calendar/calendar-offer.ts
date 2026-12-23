/**
 * Plan 542: the sidebar's one card about Calendar, for the accounts that were here before it (a new one is asked as it's
 * added, plan 533). Used, closed or a week after it was first seen, it's done for good, on this device.
 */
import type { Account, CalendarConnection } from "@terno/core";
import { t } from "@terno/i18n";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { WEB } from "~/lib/diag";
import { useSetup } from "~/lib/first-run";
import { snack } from "~/lib/snack";
import { focusFooter } from "~/lib/sidebar-footer";
import { spaceKey, windowAccountList } from "~/lib/spaces";
import { retireTip } from "~/lib/tips";
import { updateSettings } from "~/lib/update-settings";
import { getApp, useApp, type AppState } from "~/state/app";
import { openAddCalendars } from "./add-request";
import { calendarsOffered, useConnecting } from "./connect";
import { setSurface, useCalendar, useCalendarState } from "./state";

export const CALENDAR_OFFER_KEY = "terno:calendar-offer";
export const CALENDAR_OFFER_MS = 7 * 24 * 60 * 60_000;

/** when it was first seen (ms), or done; null: neither yet */
export type OfferMark = number | "done" | null;

export function parseMark(raw: string | null): OfferMark {
  if (raw === "done") return raw;
  const at = Number(raw);
  return Number.isFinite(at) && at > 0 ? at : null;
}

function readMark(): OfferMark {
  try {
    return parseMark(localStorage.getItem(CALENDAR_OFFER_KEY));
  } catch {
    return null;
  }
}

export const useOfferMark = create<{ mark: OfferMark }>(() => ({ mark: readMark() }));

function write(mark: number | "done"): void {
  useOfferMark.setState({ mark });
  try {
    localStorage.setItem(CALENDAR_OFFER_KEY, String(mark));
  } catch {
    // kept for this session only
  }
}

/**
 * Done, for good. Never while Google's and Outlook's calendars are closed: whoever turned Calendar on then (1.1.14 carried
 * it) couldn't connect them, and is told once they can.
 */
export function finishCalendarOffer(): void {
  if (calendarsOffered(getApp()) && useOfferMark.getState().mark !== "done") write("done");
}

const over = (mark: OfferMark, now: number): boolean => mark === "done" || (mark !== null && now - mark >= CALENDAR_OFFER_MS);

/** It's in front of someone: the week starts, or has passed. A mark from the future (a clock set back) starts it again. */
export function calendarOfferSeen(now = Date.now()): void {
  const { mark } = useOfferMark.getState();
  if (mark === null || (mark !== "done" && mark > now)) write(now);
  else if (over(mark, now)) finishCalendarOffer();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === CALENDAR_OFFER_KEY || e.key === null) useOfferMark.setState({ mark: readMark() });
  });
}

// Heard here and not by the card, which may not be up: Calendar turned on or off, or an account's calendars asked for, is
// someone who has found it.
useApp.subscribe((s, prev) => {
  const on = s.settings?.calendarEnabled, was = prev.settings?.calendarEnabled;
  if (on !== undefined && was !== undefined && on !== was) finishCalendarOffer();
});
// pressed, whatever becomes of the sign-in (one closed in the browser leaves the grant as it was)
useConnecting.subscribe((s) => {
  if (s.accounts.size) finishCalendarOffer();
});
const asked = (connections: readonly CalendarConnection[]) => connections.some((c) => c.grant !== "none");
useCalendar.subscribe((s, prev) => {
  if (s.state !== prev.state && asked(s.state.connections)) finishCalendarOffer();
});

/** on: Calendar is on already; the providers this window's accounts have (neither: Terno's own calendar is all there is) */
export interface CalendarOffer {
  on: boolean;
  google: boolean;
  outlook: boolean;
}

type OfferState = Pick<AppState, "devAi" | "demo" | "settings" | "accounts" | "spaces" | "spaceId">;

/**
 * The one rule, but for what only the calendars say: with Calendar on, whether an account's were ever asked for
 * (`useCalendarOffer`).
 */
export function calendarOfferFor(s: OfferState, { mark, setup, now, web = WEB }: { mark: OfferMark; setup: boolean; now: number; web?: boolean }): CalendarOffer | null {
  const { settings } = s;
  if (web || s.demo || setup || !settings || !settings.tips || !calendarsOffered(s) || over(mark, now)) return null;
  // they've been asked: Email, or Email + Calendar
  if (settings.addAccountCalendar !== null) return null;
  const has = (accounts: readonly Pick<Account, "kind">[], kind: "gmail" | "outlook") => accounts.some((a) => a.kind === kind);
  const here = windowAccountList(s);
  const offer = { on: settings.calendarEnabled, google: has(here, "gmail"), outlook: has(here, "outlook") };
  if (offer.google || offer.outlook) return offer;
  // a space of other accounts waits: used there, the one card would be gone before the Gmail space was seen
  return !offer.on && s.accounts.length > 0 && !has(s.accounts, "gmail") && !has(s.accounts, "outlook") ? offer : null;
}

/** The rule on the window's state now. */
export function useOfferFor(): CalendarOffer | null {
  const mark = useOfferMark((s) => s.mark);
  const setup = useSetup((s) => s.open);
  return useApp(useShallow((s) => calendarOfferFor(s, { mark, setup, now: Date.now() })));
}

/** What the card offers now, or null. The calendars are read only for someone who has Calendar on and may still be told. */
export function useCalendarOffer(): CalendarOffer | null {
  const offer = useOfferFor();
  const { state, read } = useCalendarState(offer?.on === true);
  if (!offer?.on) return offer;
  return read && state.connections.length > 0 && !asked(state.connections) ? offer : null;
}

/** Used or closed: the tip that says the same goes with it. */
export function closeCalendarOffer(): void {
  finishCalendarOffer();
  retireTip("calendar-invitation");
}

/**
 * The card's press: Calendar on, then shown in this window, then Add calendars over it where there's an account to connect.
 * A save that fails says so and changes nothing, so the card is still there to press; another space gone to meanwhile is
 * where they are now, so it stays in Mail.
 */
export async function setUpCalendar(offer: CalendarOffer): Promise<void> {
  const space = spaceKey(getApp());
  if (!offer.on) {
    try {
      await updateSettings({ calendarEnabled: true }, { quiet: true });
    } catch (error) {
      snack.error(error instanceof Error ? error.message : t("calendar.offer.failed"));
      return;
    }
  }
  closeCalendarOffer();
  if (spaceKey(getApp()) !== space) return;
  // the button goes with the card: what Mail gives the keys back to is the next thing down
  const at = document.activeElement;
  if (at === null || at === document.body || at.closest("[data-testid=calendar-offer]")) focusFooter();
  setSurface("calendar");
  if (offer.google || offer.outlook) openAddCalendars();
}
