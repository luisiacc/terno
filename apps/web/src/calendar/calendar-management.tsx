import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect } from "react";
import { ConfirmDialog } from "~/components/settings/parts";
import { snack } from "~/lib/snack";
import { spaceKey } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { AddCalendars, failure, ownerName } from "./add-calendar";
import { actWhile } from "./calendar-act";
import type { DisplayCalendar } from "./calendar-groups";
import { rowGoes } from "./row-close";
import { editingCalendar } from "./state";

/** add: all of an account's; create: a new one beside `calendar`, its account's first */
export type CalendarAction =
  | { action: "add"; calendar?: DisplayCalendar }
  | { action: "create" | "delete"; calendar: DisplayCalendar };

export function canAdd(c: DisplayCalendar, accounts: readonly Account[]) {
  if (!c.primary) return false;
  if (c.source === "local" || c.simulated) return !!c.createKey;
  return (!!c.createKey || c.sharing?.provider === "google") && accounts.some((a) => a.id === c.accountId && !a.syncState.authRequired);
}

export function CalendarManagement({ request, parents, accounts, close, finalFocus }: {
  request: CalendarAction; parents: readonly DisplayCalendar[];
  /** those whose calendars can be added here */
  accounts: readonly Account[];
  close: () => void;
  /** what asked for it, still there once it's done */
  finalFocus: () => HTMLElement | null;
}) {
  useEffect(() => useApp.subscribe((s, prev) => {
    if (s.spaceId !== prev.spaceId || spaceKey(s) !== spaceKey(prev)) close();
  }), [close]);

  if (request.action !== "delete")
    return <AddCalendars first={request.action === "add" ? "accounts" : "create"} parent={request.calendar} parents={parents} accounts={accounts} close={close} finalFocus={finalFocus} />;

  const c = request.calendar;
  return <ConfirmDialog open onOpenChange={(open) => { if (!open) close(); }} finalFocus={finalFocus} testId="calendar-delete-dialog"
    title={t("calendar.manage.confirm", { name: c.rowName, account: ownerName(c) })}
    description={t(c.source === "feed" ? "calendar.feedRemove" : "calendar.manage.warning")} confirm={t(c.source === "feed" ? "calendar.unsubscribe" : "calendar.manage.delete")}
    onConfirm={async () => {
      if (!c.deleteKey || editingCalendar(c.id)) {
        snack.error(t("calendar.manage.editing"));
        return;
      }
      try {
        // its events fade and its row closes (plan 538)
        rowGoes(c.id);
        const result = await actWhile(client.call("calendar.deleteCalendar", { id: c.id, key: c.deleteKey, name: c.name }));
        if (!result.refreshed) snack(t("calendar.manage.refresh"));
      } catch (e) { snack.error(failure(e)); }
    }} />;
}
