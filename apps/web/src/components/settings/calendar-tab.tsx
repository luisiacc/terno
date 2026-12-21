/**
 * Plan 475: Settings → Calendar. Use Calendar (off by default, this device's own), and while it's on: each calendar (its
 * name, whether it shows) and an .ics file to add to one. Turning it off hides Calendar and keeps every event.
 */
import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { workTime, workWeek } from "~/calendar/working-hours";
import { Choice } from "~/calendar/scheduling";
import { inScope } from "@terno/client/calendar/engine";
import { spaceKey, windowAccounts } from "~/lib/spaces";
import { weekStartFor } from "@terno/client/calendar/view";
import { ZonePicker } from "~/calendar/zones";
import { ALERTS, alertLabel } from "@terno/client/calendar/draft";
import { weekdayLong } from "@terno/client/calendar/format";
import { WorkWeek } from "~/calendar/work-hours-editor";
import type { CalendarWorkHours, Account, CalendarConnection, CalendarSyncInfo } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CalendarDot } from "~/calendar/calendar-colors";
import { CalendarOptions } from "~/calendar/calendar-options";
import { IconButton } from "@terno/ui/components/icon-button";
import { Select, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Ellipsis, PenLine, Plus, Trash2, Upload } from "@terno/ui/icons";
import { presentCalendars, type DisplayCalendar } from "~/calendar/calendar-groups";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { CalendarManagement, canAdd, type CalendarAction } from "~/calendar/calendar-management";
import { CalendarPalette } from "~/calendar/calendar-palette";
import { CalendarDisclosure } from "~/calendar/disclosure";
import { EdgedSwitch } from "~/calendar/edged-switch";
import { canImport, useCalendarImport } from "~/calendar/import-review";
import { calendarColor, weekdayShort } from "@terno/client/calendar/format";
import { useCalendar, useCalendarState } from "~/calendar/state";
import { retireTip } from "~/lib/tips";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { CommitInput, SettingsGroup, SettingsRow, type SettingsUpdate } from "./parts";

function SwitchState({ on }: { on: boolean }) {
  return <span aria-hidden className="text-xs text-muted-foreground">{t(on ? "settings.calendar.on" : "settings.calendar.off")}</span>;
}

/** Settings that open in place: once open, all of them in view, not below the dialog's edge. */
function Unfold(props: ComponentProps<typeof CalendarDisclosure>) {
  const root = useRef<HTMLDivElement>(null);
  return <CalendarDisclosure {...props} ref={root} className="scroll-my-4" onOpenChange={(open, details) => {
    props.onOpenChange?.(open, details);
    if (open) requestAnimationFrame(async () => {
      await Promise.allSettled(root.current?.getAnimations({ subtree: true }).map((a) => a.finished) ?? []);
      root.current?.scrollIntoView({ block: "nearest" });
    });
  }} />;
}

export function CalendarTab({ settings, update }: { settings: AppSettings; update: SettingsUpdate }) {
  const state = useCalendarState(settings.calendarEnabled);
  useEffect(() => {
    if (settings.calendarEnabled) retireTip("calendar-invitation");
  }, [settings.calendarEnabled]);
  const accounts = useApp((s) => s.accounts);
  const calendars = useMemo(() => presentCalendars(state.calendars, accounts), [state.calendars, accounts]);
  const [request, setRequest] = useState<CalendarAction | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const manage = (next: CalendarAction, from: HTMLElement | null) => {
    opener.current = from;
    setRequest(next);
  };
  const parents = calendars.filter((c) => canAdd(c, accounts));
  // a deleted calendar's row goes after its question has handed the focus back to it
  useLayoutEffect(() => {
    if (!opener.current || opener.current.isConnected) return;
    opener.current = null;
    const at = document.activeElement;
    if (at === document.body || at?.getAttribute("role") === "dialog") add.current?.focus({ preventScroll: true });
  }, [calendars]);
  return (
    <div data-testid="calendar-tab">
      <SettingsGroup>
        <SettingsRow find="calendar.use" label={t("settings.calendar.use")} hint={t("settings.calendar.hint")} testId="calendar-use-row">
          {(a) => <><SwitchState on={settings.calendarEnabled} /><EdgedSwitch {...a} data-testid="calendar-use" checked={settings.calendarEnabled} onCheckedChange={(on) => void update({ calendarEnabled: on })} /></>}
        </SettingsRow>
      </SettingsGroup>
      {settings.calendarEnabled && (
        <SettingsGroup title={t("settings.calendar.calendars")} footer={t("settings.calendar.listHint")} find="calendar.list" testId="calendar-list">
          {calendars.map((c) => (
            <CalendarItem key={c.id} calendar={c} color={calendarColor(c, accounts)} account={accounts.find((a) => a.id === c.accountId) ?? null} manage={manage} />
          ))}
          {state.sync && <HeldRow sync={state.sync} />}
          {parents[0] && <div className="py-1.5">
            <Button ref={add} variant="ghost" size="sm" className="-mx-2" data-testid="settings-calendar-add" onClick={(e) => manage({ action: "add", calendar: parents[0]! }, e.currentTarget)}>
              <Plus /> {t("calendar.manage.add")}
            </Button>
          </div>}
        </SettingsGroup>
      )}
      {settings.calendarEnabled && <CalendarDefaults value={settings.calendarDefaults} calendars={calendars} update={update} />}
      {settings.calendarEnabled && <WorkingHours hours={settings.calendarWorkHours} update={update} />}
      {settings.calendarEnabled && calendars.some(canImport) && (
        <SettingsGroup>
          <ImportRow calendars={calendars.filter(canImport)} />
        </SettingsGroup>
      )}
      {settings.calendarEnabled && <ConnectionsGroup connections={state.connections} />}
      {request && <CalendarManagement request={request} parents={parents} close={() => setRequest(null)}
        finalFocus={() => opener.current?.isConnected ? opener.current : add.current} />}
    </div>
  );
}

function CalendarDefaults({ value, calendars, update }: {
  value: AppSettings["calendarDefaults"]; calendars: DisplayCalendar[]; update: SettingsUpdate;
}) {
  const choices = calendars.filter((c) => c.writable && c.visible);
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [open, show] = useState(false);
  const change = (patch: Partial<typeof value>) => void update({ calendarDefaults: patch });
  useApp(spaceKey);
  const scope = windowAccounts();
  const eligible = choices.filter((c) => inScope(c, scope));
  const fallback = eligible.find((c) => c.primary) ?? eligible[0] ?? calendars.find((c) => c.writable && inScope(c, scope));
  const automatic = (name?: string) => ({ value: "auto", label: [t("calendar.auto"), name].filter(Boolean).join(" · ") });
  const durations = [...new Set([15, 30, 45, 60, 90, 120, 180, 240, value.duration])].sort((a, b) => a - b);
  const calendar = choices.find((c) => c.id === value.calendarId);
  const duration = (count: number) => t("calendar.field.elapsed", { count });
  const firstDay = weekdayLong(+new Date(2023, 0, 1 + (value.weekStart ?? weekStartFor(navigator.language))));
  const summary = [calendar?.name ?? fallback?.label ?? t("calendar.auto"), duration(value.duration), value.reminder !== null && alertLabel(value.reminder),
    t("settings.calendar.startsOn", { day: firstDay })].filter(Boolean).join(" · ");
  const reminders = [...new Set([...ALERTS.filter((n) => n >= 0), ...(value.reminder === null ? [] : [value.reminder])])].sort((a, b) => a - b);
  const row = (label: string, selected: string, options: { value: string; label: string }[], pick: (v: string) => void) =>
    <SettingsRow find={false} label={label}>
      {() => <div className="w-52 max-w-full"><Choice label={label} value={selected} options={options} onChange={pick} /></div>}
    </SettingsRow>;
  return <SettingsGroup find="calendar.defaults" testId="calendar-defaults">
    <Unfold open={open} onOpenChange={show}>
      <CollapsibleTrigger className="rounded-md py-3 text-sm">
        <span className="flex min-w-0 flex-col items-start gap-0.5 font-medium">
          {t("calendar.defaults")}
          <span className="text-xs font-normal text-muted-foreground">{summary}</span>
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel><div className="pb-3 [&>div]:min-h-9 [&>div]:py-0.5">
        <p className="pb-2 text-xs text-muted-foreground">{t("calendar.defaultHint")}</p>
        {row(t("calendar.field.calendar"), String(calendar?.id ?? "auto"),
          [automatic(fallback?.label), ...choices.map((c) => ({ value: String(c.id), label: c.label }))], (v) => change({ calendarId: v === "auto" ? null : Number(v) }))}
        {row(t("calendar.findLength"), String(value.duration), durations.map((n) => ({ value: String(n), label: duration(n) })), (v) => change({ duration: Number(v) }))}
        {row(t("calendar.field.alert"), String(value.reminder ?? "off"), [{ value: "off", label: t("calendar.alert.empty") },
          ...reminders.map((n) => ({ value: String(n), label: alertLabel(n) }))], (v) => change({ reminder: v === "off" ? null : Number(v) }))}
        {row(t("calendar.firstDay"), String(value.weekStart ?? "auto"), [automatic(weekdayLong(+new Date(2023, 0, 1 + weekStartFor(navigator.language)))),
          ...[0, 1].map((n) => ({ value: String(n), label: weekdayLong(+new Date(2023, 0, 1 + n)) }))], (v) => change({ weekStart: v === "auto" ? null : v === "0" ? 0 : 1 }))}
        <SettingsRow find={false} label={t("calendar.newZone")}>
          {() => <div className="w-52 max-w-full">
            {open && <ZonePicker label={t("calendar.newZone")} zones={["UTC", ...Intl.supportedValuesOf("timeZone")]}
              disabled={false} value={value.zone ?? device} pick={(zone) => change({ zone })} />}
            {value.zone && <Button variant="link" size="xs" onClick={() => change({ zone: null })}>{t("calendar.zoneDevice")}</Button>}
          </div>}
        </SettingsRow>
      </div></CollapsiblePanel>
    </Unfold>
  </SettingsGroup>;
}

function WorkingHours({ hours, update }: { hours: CalendarWorkHours; update: SettingsUpdate }) {
  const week = workWeek(hours.days);
  const on = week.filter(({ day }) => day.enabled);
  const names = on.length === 7 ? t("calendar.findDaily") :
    on.length === 5 && !hours.days[0]!.enabled && !hours.days[6]!.enabled ? t("calendar.findWeekdays") :
      on.map(({ index }) => weekdayShort(+new Date(2023, 0, 1 + index))).join(", ");
  const first = on[0]?.day;
  const summary = !first ? t("calendar.repeat.never") : on.every(({ day }) => day.start === first.start && day.end === first.end)
    ? names + " · " + workTime(first.start) + " – " + workTime(first.end) : names + " · " + t("calendar.repeat.custom");
  return (
    <SettingsGroup testId="working-hours">
      <SettingsRow find="calendar.hours" label={t("calendar.findHours")} hint={t("settings.calendar.hoursHint")}>
        {(a) => <><SwitchState on={hours.enabled} /><EdgedSwitch {...a} checked={hours.enabled} onCheckedChange={(enabled) => void update({ calendarWorkHours: { enabled } })} /></>}
      </SettingsRow>
      {hours.enabled && <Unfold>
        <CollapsibleTrigger className="rounded-md py-2.5 text-sm" data-testid="edit-work-week">
          <span className="min-w-0 truncate">{summary}</span>
          <span className="text-xs text-muted-foreground group-data-panel-open/disclosure:hidden">{t("common.edit")}</span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="pb-3"><WorkWeek week={week} update={update} /></div>
        </CollapsiblePanel>
      </Unfold>}
    </SettingsGroup>
  );
}

/** Stage 5: changes to the Terno calendar the server hasn't taken: kept here, said, and sent again on Try again. */
function HeldRow({ sync }: { sync: CalendarSyncInfo }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await client.call("calendar.retrySync", {});
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow find={false} label={t(sync.full ? "settings.calendar.sync.full" : "settings.calendar.sync.tooLarge", { count: sync.held })} testId="calendar-sync-held">
      {() => (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void retry()} data-testid="calendar-sync-retry">
          {t("settings.calendar.sync.retry")}
        </Button>
      )}
    </SettingsRow>
  );
}

/**
 * A calendar: its name (with its color), and under it the account it's in and where it's kept; the switch shows or hides
 * it in Calendar. Its menu has Rename (the name becomes a field: Enter or leaving it saves, Esc puts it back), its color
 * and Delete, as the sidebar's does.
 */
function CalendarItem({ calendar: c, color, account, manage }: {
  calendar: DisplayCalendar; color: ReturnType<typeof calendarColor>; account: Account | null;
  manage: (request: CalendarAction, from: HTMLElement | null) => void;
}) {
  const accounts = useApp((s) => s.accounts);
  const [renaming, setRenaming] = useState(false);
  // Rename waits for the menu to give the focus back, then takes it
  const wantsRename = useRef(false);
  const more = useRef<HTMLButtonElement>(null);
  const where = c.simulated ? t("calendar.demo.name") : c.source === "google" ? t("calendar.provider.google") : c.source === "graph" ? t("calendar.provider.outlook") : t("settings.calendar.keptHere");
  const hint = [account && account.email !== c.name ? account.email : null, where, !c.writable && t("calendar.readOnly")].filter(Boolean).join(" · ");
  const done = () => {
    setRenaming(false);
    requestAnimationFrame(() => more.current?.focus());
  };
  const label = renaming ? (
    <span className="flex min-w-0 items-center gap-2">
      <CalendarDot color={color} />
      <CommitInput
        value={c.name}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        a11y={{ "aria-label": t("settings.calendar.name", { name: c.name }) }}
        validate={(v) => (v.trim() ? null : t("settings.calendar.nameEmpty"))}
        onCommit={async (name) => {
          if (name.trim() !== c.name) await client.call("calendar.updateCalendar", { id: c.id, name: name.trim() });
          done();
        }}
        onKeyDownCapture={(e) => e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), done())}
        className="h-7 w-56 text-sm font-medium"
        data-testid={`calendar-name-${c.id}`}
      />
    </span>
  ) : (
    <span className="flex min-w-0 items-center gap-2"><CalendarDot color={color} /><span className="truncate" title={c.label}>{c.primary ? c.name : c.rowName}</span></span>
  );
  return (
    <SettingsRow find={false} label={label} hint={<span className="block pl-4 wrap-anywhere">{hint}</span>} testId={`calendar-item-${c.id}`}>
      {(a) => (
        <>
          <span aria-hidden className="text-xs text-muted-foreground">{t(c.visible ? "calendar.shown" : "calendar.hidden")}</span>
          <EdgedSwitch {...a} aria-labelledby={undefined} aria-label={t("settings.calendar.show", { name: c.label })} checked={c.visible} onCheckedChange={(visible) => void client.call("calendar.updateCalendar", { id: c.id, visible })} />
          <DropdownMenu>
            <DropdownMenuTrigger render={<IconButton ref={more} size="icon-sm" className="-me-1.5" label={t("settings.calendar.more", { name: c.label })} data-testid={`calendar-more-${c.id}`}><Ellipsis /></IconButton>} />
            <DropdownMenuContent align="end" className="w-60" data-testid="calendar-item-menu" finalFocus={() => {
              if (!wantsRename.current) return more.current;
              wantsRename.current = false;
              setRenaming(true);
              return false;
            }}>
              {c.writable && <DropdownMenuItem onClick={() => { wantsRename.current = true; }} data-testid={`calendar-rename-${c.id}`}>
                <PenLine />{t("settings.calendar.rename")}
              </DropdownMenuItem>}
              {c.deleteKey && <DropdownMenuItem variant="destructive" onClick={() => manage({ action: "delete", calendar: c }, more.current)}>
                <Trash2 />{t(c.source === "feed" ? "calendar.unsubscribe" : "calendar.manage.delete")}
              </DropdownMenuItem>}
              {(c.writable || c.deleteKey) && <DropdownMenuSeparator />}
              <CalendarPalette calendar={c} accounts={accounts} />
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </SettingsRow>
  );
}

/** An .ics file's events, added to the calendar picked beside it (the first that takes events, to begin with). */
function ImportRow({ calendars }: { calendars: readonly DisplayCalendar[] }) {
  const accounts = useApp((s) => s.accounts);
  const input = useRef<HTMLInputElement>(null);
  const { busy, pick, review } = useCalendarImport(calendars);
  const [picked, setPicked] = useState<number | null>(null);
  const target = calendars.find((c) => c.id === picked) ?? calendars.find((c) => c.primary) ?? calendars[0];
  if (!target) return null;
  return (
    <SettingsRow stacked find={false} label={t("settings.calendar.import")} hint={t("settings.calendar.importHint")} testId="calendar-import-row">
      {() => (
        <div className="flex items-center gap-2">
          {review}
          <input ref={input} type="file" accept=".ics,text/calendar" hidden onChange={(e) => {
            pick(e.target.files?.[0], target.id);
            e.target.value = "";
          }} data-testid="calendar-import-file" />
          <Select disabled={busy || calendars.length === 1} value={target.id} onValueChange={(v) => setPicked(Number(v))} items={calendars.map((c) => ({ value: c.id, label: c.label }))}>
            <SelectTrigger size="sm" className="min-w-0 flex-1" aria-label={t("settings.calendar.importInto")} data-testid="calendar-import-target" title={target.label}>
              <span className="flex min-w-0 items-center gap-2"><CalendarDot color={calendarColor(target, accounts)} /><SelectValue className="truncate" /></span>
            </SelectTrigger>
            <CalendarOptions calendars={calendars} />
          </Select>
          <Button size="sm" variant="outline" loading={busy} onClick={() => input.current?.click()} data-testid="calendar-import">
            <Upload aria-hidden />
            {t("settings.calendar.importButton")}
          </Button>
        </div>
      )}
    </SettingsRow>
  );
}

const PROVIDER_NAME: Readonly<Record<CalendarConnection["provider"], string>> = { google: "Google", outlook: "Microsoft" };

/**
 * Each Google and Outlook account's calendars, connected or not. Google's calendar permission waits on Google's review,
 * and Outlook's on a check against real Microsoft accounts, so they're offered only in Dev mode until then (plan 475 §3);
 * one already connected stays shown, to be disconnected.
 */
export function ConnectionsGroup({ connections }: { connections: readonly CalendarConnection[] }) {
  const devMode = useApp((s) => s.devAi !== null);
  const shown = connections.filter((c) => devMode || c.grant === "granted");
  if (!shown.length) return null;
  return (
    <SettingsGroup title={t("settings.calendar.accounts")} find="calendar.accounts" testId="calendar-connections">
      {shown.map((c) => <ConnectionRow key={c.accountId} connection={c} />)}
    </SettingsGroup>
  );
}

function ConnectionRow({ connection: c }: { connection: CalendarConnection }) {
  const email = useApp((s) => s.accounts.find((a) => a.id === c.accountId)?.email);
  const [busy, setBusy] = useState(false);
  if (!email) return null;
  const provider = PROVIDER_NAME[c.provider];
  const hint =
    c.grant === "none" ? t("settings.calendar.connect.none", { provider })
    : c.grant === "refused" ? t("settings.calendar.connect.refused", { provider })
    : c.trouble === "quota" ? t("settings.calendar.connect.quota", { provider })
    : c.trouble === "failed" ? t("settings.calendar.connect.failed")
    : t("settings.calendar.connect.granted");
  const connect = async () => {
    setBusy(true);
    try {
      useCalendar.setState({ state: await client.call("calendar.connect", { accountId: c.accountId }) });
      snack(t("settings.calendar.connect.done", { email }));
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    setBusy(true);
    try {
      const { state, kept } = await client.call("calendar.disconnect", { accountId: c.accountId });
      useCalendar.setState({ state });
      snack(kept ? t("settings.calendar.connect.removedKept", { email, provider, count: kept }) : t("settings.calendar.connect.removed", { email, provider }));
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow find={false} label={email} hint={busy && c.grant !== "granted" ? t("settings.calendar.connect.waiting") : hint} testId={`calendar-connection-${c.accountId}`}>
      {() =>
        c.grant === "granted" ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void disconnect()} data-testid={`calendar-disconnect-${c.accountId}`}>
            {t("settings.calendar.connect.disconnect")}
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void connect()} data-testid={`calendar-connect-${c.accountId}`}>
            {t(c.grant === "refused" ? "settings.calendar.connect.again" : "settings.calendar.connect.button")}
          </Button>
        )
      }
    </SettingsRow>
  );
}
