/** Plan 532: an account's calendars, brought in whole: what they are here, and connecting or disconnecting them. */
import type { CalendarConnection, CalendarInfo } from "@terno/core";
import { t } from "@terno/i18n";
import { create } from "zustand";
import { client } from "~/rpc/connection";
import type { AppState } from "~/state/app";
import { useCalendar } from "./state";

export const PROVIDER_NAME: Readonly<Record<CalendarConnection["provider"], string>> = { google: "Google", outlook: "Microsoft" };

/**
 * Whether Google's and Outlook's calendars can be brought in: Google's permission waits on its review and Outlook's on a
 * check against real accounts, so only in Dev mode until then (plan 475 §3). Add account, Add calendars and Settings ask here.
 */
export const calendarsOffered = (s: Pick<AppState, "devAi">): boolean => s.devAi !== null;

/**
 * here: its calendars are in; reading: connected, its first read under way; waiting: that read met trouble, and Terno
 * tries again; signIn: connected, and nothing comes until it signs in again; add: one press brings them all in; later:
 * its provider waits on a check (plan 475 §3); local: no provider's to read, only its Terno calendar.
 */
export type AccountCalendars =
  | { kind: "here"; count: number }
  | { kind: "reading" | "waiting" | "signIn" | "add" | "later" | "local" };

export function accountCalendars(accountId: number, { calendars, connections }: {
  calendars: readonly Pick<CalendarInfo, "accountId" | "source" | "simulated">[]; connections: readonly CalendarConnection[];
}, offered: boolean, signedOut = false): AccountCalendars {
  // a subscription is kept beside the account's own, and a Terno calendar isn't its provider's
  const own = calendars.filter((c) => c.accountId === accountId && c.source !== "feed" && (c.source !== "local" || c.simulated));
  const connection = connections.find((c) => c.accountId === accountId);
  if (connection && connection.grant !== "granted") return { kind: offered ? "add" : "later" };
  if (connection && signedOut) return { kind: "signIn" };
  if (own.length || connection?.checkedAt) return { kind: "here", count: own.length };
  if (!connection) return { kind: "local" };
  return { kind: connection.trouble ? "waiting" : "reading" };
}

/** What a connection says under its account: what allowing it does, or what went wrong. */
export function connectionHint(c: CalendarConnection): string {
  const provider = PROVIDER_NAME[c.provider];
  if (c.grant === "none") return t("settings.calendar.connect.none", { provider });
  if (c.grant === "refused") return t("settings.calendar.connect.refused", { provider });
  if (c.trouble === "quota") return t("settings.calendar.connect.quota", { provider });
  return t(c.trouble === "failed" ? "settings.calendar.connect.failed" : "settings.calendar.connect.granted");
}

/** Accounts being connected or disconnected (what `useCalendarConnection` is about): one closed dialog's sign-in is still under way in the next, and in Settings. */
export const useConnecting = create<{ accounts: ReadonlySet<number> }>(() => ({ accounts: new Set() }));

/** Connects (the provider's sign-in, in the browser) and disconnects an account; a failure is the caller's to say. */
export function useCalendarConnection(accountId: number) {
  const busy = useConnecting((s) => s.accounts.has(accountId));
  const during = async <T,>(act: () => Promise<T>): Promise<T> => {
    useConnecting.setState(({ accounts }) => ({ accounts: new Set(accounts).add(accountId) }));
    try {
      return await act();
    } finally {
      useConnecting.setState(({ accounts }) => ({ accounts: new Set([...accounts].filter((id) => id !== accountId)) }));
    }
  };
  return {
    busy,
    connect: () => during(async () => {
      useCalendar.setState({ state: await client.call("calendar.connect", { accountId }) });
    }),
    disconnect: () => during(async () => {
      const { state, kept } = await client.call("calendar.disconnect", { accountId });
      useCalendar.setState({ state });
      return kept;
    }),
  };
}
