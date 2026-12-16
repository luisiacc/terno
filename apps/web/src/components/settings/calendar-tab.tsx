/**
 * Plan 475: Settings → Calendar. Use Calendar (off by default, this device's own), and while it's on: each calendar (its
 * name, whether it shows) and an .ics file to add to one. Turning it off hides Calendar and keeps every event.
 */
import type { Account, CalendarConnection, CalendarInfo, CalendarSyncInfo } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { Switch } from "@terno/ui/components/switch";
import { Upload } from "@terno/ui/icons";
import { useRef, useState } from "react";
import { calendarColor } from "@terno/client/calendar/format";
import { useCalendar, useCalendarState } from "~/calendar/state";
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
            <CalendarItem key={c.id} calendar={c} color={calendarColor(c, accounts)} account={accounts.find((a) => a.id === c.accountId) ?? null} />
          ))}
          <ImportRow calendars={state.calendars.filter((c) => c.writable)} />
          {state.sync && <HeldRow sync={state.sync} />}
        </SettingsGroup>
      )}
      {settings.calendarEnabled && <ConnectionsGroup connections={state.connections} />}
    </div>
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
 * A calendar: the account it's in (its name and address; the calendar's own name when it has none), and its name to
 * change beside whether it shows. The name a Terno calendar starts with is its account's address, so the row names
 * the account by its own name rather than saying the address twice.
 */
function CalendarItem({ calendar: c, color, account }: { calendar: CalendarInfo; color: ReturnType<typeof calendarColor>; account: Account | null }) {
  const label = account?.displayName || c.name;
  return (
    <SettingsRow find={false} label={<span className="flex min-w-0 items-center gap-2"><CategoryDot color={color} /><span className="truncate">{label}</span></span>} hint={account && account.email !== label ? <span className="pl-4">{account.email}</span> : undefined} testId={`calendar-item-${c.id}`}>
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
