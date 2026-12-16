/**
 * Plan 475: Settings → Calendar. Use Calendar (off by default, this device's own), and while it's on: each calendar (its
 * name, whether it shows) and an .ics file to add to one. Turning it off hides Calendar and keeps every event.
 */
import type { CalendarInfo } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { Switch } from "@terno/ui/components/switch";
import { Upload } from "@terno/ui/icons";
import { useRef, useState } from "react";
import { calendarColor } from "~/calendar/format";
import { useCalendarState } from "~/calendar/state";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { CommitInput, SettingsGroup, SettingsRow, type SettingsUpdate } from "./parts";

const ICS_MAX = 5 * 1024 * 1024;

export function CalendarTab({ settings, update }: { settings: AppSettings; update: SettingsUpdate }) {
  const state = useCalendarState(settings.calendarEnabled);
  const accounts = useApp((s) => s.accounts);
  return (
    <div data-testid="calendar-tab">
      <SettingsGroup>
        <SettingsRow find="calendar.use" label={t("settings.calendar.use")} hint={t("settings.calendar.hint")} testId="calendar-use-row">
          {(a) => <Switch {...a} data-testid="calendar-use" checked={settings.calendarEnabled} onCheckedChange={(on) => void update({ calendarEnabled: on })} />}
        </SettingsRow>
      </SettingsGroup>
      {settings.calendarEnabled && (
        <SettingsGroup title={t("settings.calendar.calendars")} find="calendar.list" testId="calendar-list">
          {state.calendars.map((c) => (
            <CalendarItem key={c.id} calendar={c} color={calendarColor(c, accounts)} />
          ))}
          <ImportRow calendars={state.calendars.filter((c) => c.writable)} />
        </SettingsGroup>
      )}
    </div>
  );
}

function CalendarItem({ calendar: c, color }: { calendar: CalendarInfo; color: ReturnType<typeof calendarColor> }) {
  return (
    <SettingsRow find={false} label={<span className="flex min-w-0 items-center gap-2"><CategoryDot color={color} /><span className="truncate">{c.name}</span></span>} testId={`calendar-item-${c.id}`}>
      {(a) => (
        <div className="flex items-center gap-3">
          {c.writable && (
            <CommitInput
              value={c.name}
              a11y={{ "aria-label": t("settings.calendar.name", { name: c.name }) }}
              validate={(v) => (v.trim() ? null : t("settings.calendar.nameEmpty"))}
              onCommit={async (name) => void (await client.call("calendar.updateCalendar", { id: c.id, name }))}
              className="w-44"
            />
          )}
          <Switch {...a} aria-label={t("settings.calendar.show", { name: c.name })} checked={c.visible} onCheckedChange={(visible) => void client.call("calendar.updateCalendar", { id: c.id, visible })} />
        </div>
      )}
    </SettingsRow>
  );
}

/** An .ics file's events, added to the first calendar that takes them. */
function ImportRow({ calendars }: { calendars: readonly CalendarInfo[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const target = calendars.find((c) => c.primary) ?? calendars[0];
  if (!target) return null;
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > ICS_MAX) return void snack.error(t("settings.calendar.importTooBig"));
    setBusy(true);
    try {
      const { added, skipped } = await client.call("calendar.import", { calendarId: target.id, ics: await file.text() });
      snack(skipped ? t("settings.calendar.importedSome", { added, skipped }) : t("settings.calendar.imported", { count: added, name: target.name }));
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <SettingsRow find={false} label={t("settings.calendar.import")} hint={t("settings.calendar.importHint", { name: target.name })} testId="calendar-import-row">
      {() => (
        <>
          <input ref={input} type="file" accept=".ics,text/calendar" hidden onChange={(e) => void pick(e.target.files?.[0])} data-testid="calendar-import-file" />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()} data-testid="calendar-import">
            <Upload aria-hidden />
            {t("settings.calendar.importButton")}
          </Button>
        </>
      )}
    </SettingsRow>
  );
}
