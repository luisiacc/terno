import type { Account, CalendarEventDraft } from "@terno/core";
import { useMemo } from "react";
import type { DisplayCalendar } from "./calendar-groups";

// The calendar menu changes with scheduling restrictions, never with a keystroke in the title or notes.
export function useEventDestinations(calendars: readonly DisplayCalendar[], accounts: readonly Account[], draft?: CalendarEventDraft, invitedCalendarId?: number) {
  const protectedTime = !!(draft?.protection?.before || draft?.protection?.after || (draft?.protection && draft.protection.kind !== "busy"));
  const guests = !!draft?.guests?.length;
  const email = !!draft?.emailAlerts?.length;
  const graph = (draft?.alerts?.length ?? 0) <= 1 && (draft?.visibility ?? "default") === "default";
  return useMemo(() => {
    const imap = new Set(accounts.filter((a) => a.kind === "imap").map((a) => a.id));
    const guestCalendars = new Set(calendars.filter((c) => c.simulated || (c.source === "local" && c.accountId !== null && imap.has(c.accountId))).map((c) => c.id));
    // Once invitations have gone out, updates must come from the same organizer.
    const sender = invitedCalendarId === undefined ? undefined : calendars.find((c) => c.id === invitedCalendarId)?.accountId;
    const destinations = calendars.filter((c) => c.writable && (!protectedTime || c.source === "local" || c.simulated) && (!guests || guestCalendars.has(c.id))
      && (sender === undefined || (c.accountId === sender && guestCalendars.has(c.id)))
      && (!email || c.source === "google") && (graph || c.source !== "graph"));
    const items = destinations.map((c) => ({ value: c.id, label: c.label }));
    return { destinations, items, guestCalendars };
  }, [calendars, accounts, guests, protectedTime, email, graph, invitedCalendarId]);
}
