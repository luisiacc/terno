import { inScope } from "@terno/client/calendar/engine";
import { alertLabel } from "@terno/client/calendar/draft";
import { weekdayLong } from "@terno/client/calendar/format";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CommandDescription, CommandItem } from "@terno/ui/components/command";
import { CalendarDays } from "@terno/ui/icons";
import { handBackKeysNow } from "~/lib/palette-open";
import { registerUndo, snack } from "~/lib/snack";
import { windowAccounts } from "~/lib/spaces";
import { updateSettings } from "~/lib/update-settings";
import { client } from "~/rpc/connection";
import { getApp, useApp } from "~/state/app";
import { presentCalendars } from "./calendar-groups";
import { destinations, type DefaultChange, type DefaultRequest, type Defaults } from "./default-command";
import { useCalendarState, useScopedCalendars } from "./state";

// An unrelated preference edit must not invalidate Undo. Restore the prior token on an exact Undo.
const versions = new Map<keyof Defaults, symbol>();
useApp.subscribe((next, prev) => {
  const current = next.settings?.calendarDefaults;
  const before = prev.settings?.calendarDefaults;
  if (current === before) return;
  for (const field of ["reminder", "duration", "weekStart", "zone", "calendarId"] as const) {
    if (current?.[field] !== before?.[field]) versions.set(field, Symbol());
  }
});

async function validDestination(id: number, label: string) {
  const { calendars } = await client.call("calendar.state", {});
  const scope = windowAccounts();
  const rows = presentCalendars(calendars.filter((c) => inScope(c, scope)), getApp().accounts);
  return rows.some((c) => c.id === id && c.visible && c.writable && c.label === label);
}

async function apply({ field, value }: DefaultChange, label: string, destination?: string, applied?: () => void) {
  try {
    if (field === "calendarId" && value !== null && (!destination || !await validDestination(value, destination))) return snack(t("calendar.ask.invalid.calendarId"));
    const settings = getApp().settings;
    if (!settings?.calendarEnabled) return snack(t("calendar.ask.disabled"));
    const before = settings.calendarDefaults[field];
    if (before === value) {
      applied?.();
      return snack(label);
    }
    const previous = versions.get(field);
    await updateSettings({ calendarDefaults: { [field]: value } }, { quiet: true });
    const revision = versions.get(field);
    const undo = registerUndo(async () => {
      if (versions.get(field) !== revision || getApp().settings?.calendarDefaults[field] !== value) {
        return snack(t(field === "reminder" ? "calendar.ask.changed" : "calendar.ask.changedDefault"));
      }
      await updateSettings({ calendarDefaults: { [field]: before } }, { quiet: true });
      if (previous) versions.set(field, previous);
      else versions.delete(field);
    }, "calendar");
    applied?.();
    snack(label, { action: { label: t("common.undo"), undo } });
  } catch (error) {
    snack.error(error instanceof Error ? error.message : String(error));
  }
}

function description(change: DefaultChange, destination?: string) {
  switch (change.field) {
    case "reminder": return t("calendar.ask.reminder", { time: change.value === null ? t("calendar.alert.empty") : alertLabel(change.value) });
    case "duration": return t("calendar.ask.duration", { count: change.value });
    case "weekStart": return t("calendar.firstDay") + " · " + (change.value === null ? t("calendar.auto") : weekdayLong(+new Date(2023, 0, 1 + change.value)));
    case "zone": return t("calendar.newZone") + " · " + (change.value ?? t("calendar.zoneDevice"));
    case "calendarId": return t("calendar.ask.destination", { name: destination ?? t("calendar.auto") });
  }
}

export function DefaultAction({ request, close, review }: {
  request: DefaultRequest;
  close(): void;
  review?: { saving: boolean; start(): void; applied: (() => void) | undefined };
}) {
  const enabled = useApp((s) => s.settings?.calendarEnabled);
  const target = "field" in request && request.field === "calendarId" ? request.name : null;
  useCalendarState(!!enabled && target !== null);
  const calendars = useScopedCalendars();
  const action = (change: DefaultChange, destination?: string) => {
    const label = description(change, destination);
    const hint = t(change.field === "weekStart" ? "calendar.ask.weekScope" : change.field === "calendarId" ? "calendar.ask.calendarScope" :
      change.field === "zone" ? "calendar.defaultHint" : "calendar.ask.scope");
    const select = () => {
      if (review) {
        // Keep the originating input mounted until its saved text has been updated.
        review.start();
        void apply(change, label, destination, review.applied).finally(close);
        return;
      }
      close();
      handBackKeysNow();
      void apply(change, label, destination);
    };
    const content = <span className="flex min-w-0 flex-col gap-0.5 text-left whitespace-normal wrap-anywhere">
      <span>{label}</span><span className="text-xs font-normal text-muted-foreground">{hint}</span>
    </span>;
    const id = "calendar-default-" + change.field + "-" + change.value;
    return review ? <Button key={id} disabled={review.saving} variant="outline" className="h-auto justify-start py-2" onClick={select} data-testid="calendar-default-command">{content}</Button> :
      <CommandItem key={id} className="h-auto min-h-8 py-1.5" value={id} data-testid="calendar-default-command" onSelect={select}><CalendarDays />{content}<CommandDescription>{t("calendar.ask.apply")}</CommandDescription></CommandItem>;
  };
  const notice = (message: string) => <p role="status" className="px-3 py-2 text-sm text-muted-foreground">{message}</p>;
  if (!enabled) return notice(t("calendar.ask.disabled"));
  if ("invalid" in request) return notice(t(`calendar.ask.invalid.${request.invalid}`));
  if (request.field !== "calendarId") return action(request);
  if (request.name === null) return action({ field: "calendarId", value: null });
  const matches = destinations(calendars, request.name);
  return matches.length ? matches.map((c) => action({ field: "calendarId", value: c.id }, c.label)) : notice(t("calendar.ask.invalid.calendarId"));
}
