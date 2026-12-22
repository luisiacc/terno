import { isCancellationFile, ICS_MAX_BYTES } from "@terno/core";
import { Select, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { CalendarOptions } from "./calendar-options";
import { ICAL_MAX_BYTES, importPreview } from "@terno/client/calendar/import-preview";
import { eventWhen, importFeedback } from "@terno/client/calendar/format";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { useEffect, useMemo, useState } from "react";
import { snack } from "~/lib/snack";
import { spaceKey } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { actWhile } from "./calendar-act";
import type { DisplayCalendar } from "./calendar-groups";

export const canImport = (c: DisplayCalendar) => c.writable && (c.source === "local" || c.simulated === true);
export type PickCalendarFile = (file: File | undefined, id: number) => void;

export function useCalendarImport(calendars: readonly DisplayCalendar[], chooseDestination = false) {
  const space = useApp(spaceKey);
  const [pending, setPending] = useState<{ file: File; id: number; space: string }>();
  const [busy, setBusy] = useState(false);
  const eligible = calendars.filter(canImport);
  const target = eligible.find((c) => c.id === pending?.id);
  const file = pending?.file;
  const [text, setText] = useState("");
  const pick = (file: File | undefined, id: number) => {
    if (!file || busy || pending || !eligible.some((c) => c.id === id)) return;
    if (file.size > ICAL_MAX_BYTES) return void snack.error(t("settings.calendar.importTooBig"));
    setText("");
    setPending({ file, id, space });
  };
  useEffect(() => {
    if (!file) return;
    if (!target || pending?.space !== space) {
      setText("");
      setPending(undefined);
      return;
    }
    let active = true;
    void file.text().then((ics) => {
      if (!active) return;
      if (file.size > ICS_MAX_BYTES && isCancellationFile(ics)) {
        snack.error(t("calendar.cancelTooBig"));
        setPending(undefined);
      } else if (ics.trim()) setText(ics);
      else { snack.error(t("calendar.import.unreadable")); setPending(undefined); }
    }, () => {
      if (active) { snack.error(t("calendar.import.unreadable")); setPending(undefined); }
    });
    return () => { active = false; };
  }, [file, space, pending?.space, !!target]);
  const preview = useMemo(() => text ? importPreview(text) : null, [text]);
  const submit = async () => {
    if (busy || !text || !target || pending?.space !== space) return;
    setBusy(true);
    try {
      const result = await actWhile(client.call("calendar.import", { calendarId: target.id, ics: text }), (r) => r.added > 0);
      snack(importFeedback(result, target.label));
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(undefined);
      setBusy(false);
      setText("");
    }
  };
  const review = pending?.space === space && pending && target && <Dialog open onOpenChange={(open) => {
    if (!open && !busy) { setPending(undefined); setText(""); }
  }}>
    <DialogContent data-testid="calendar-import-review" className="flex max-h-[90dvh] flex-col">
      <DialogHeader><DialogTitle>{t("settings.calendar.import")}</DialogTitle></DialogHeader>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        <p className="text-sm wrap-anywhere">{t("calendar.reviewImport", { file: pending.file.name, calendar: target.label })}</p>
        {chooseDestination && eligible.length > 1 && (
          <Select disabled={busy} value={target.id} items={eligible.map((c) => ({ value: c.id, label: c.label }))}
            onValueChange={(id) => { if (id != null) setPending({ ...pending, id }); }}>
            <SelectTrigger aria-label={t("settings.calendar.importInto")} className="w-full min-w-0">
              <SelectValue className="truncate" />
            </SelectTrigger>
            <CalendarOptions calendars={eligible} />
          </Select>
        )}
        {preview && <div className="text-sm" data-testid="calendar-import-preview">
          {preview.cancels && <p className="font-medium text-destructive-ink">{t("calendar.importCancel")}</p>}
          {!preview.events.length && <p>{t("calendar.importEmpty")}</p>}
          {preview.events.map((event, index) => {
            const when = "start" in event && eventWhen({ start: event.start, end: event.end, allDay: event.start.kind === "date" });
            return <div key={index} className="border-t border-hairline py-2">
              <p className="truncate font-medium">{event.title || t("calendar.untitled")}</p>
              {when && "recurrence" in event && <p className="text-xs text-muted-foreground">{when.date} · {when.time}{event.recurrence && " · " + t("calendar.importRepeats")}</p>}
              {"occurrence" in event && event.occurrence && <p className="text-xs text-muted-foreground">{t("calendar.scope.this")}</p>}
              {event.location && <p className="truncate text-xs text-muted-foreground">{event.location}</p>}
            </div>;
          })}
          {preview.more > 0 && <p>{t("calendar.importMore", { count: preview.more })}</p>}
          {!!preview.skipped && <p>{t("calendar.importSkipped", { count: preview.skipped })}</p>}
        </div>}
      </div>
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={() => { setPending(undefined); setText(""); }}>{t("common.cancel")}</Button>
        <Button disabled={!preview?.events.length && !preview?.cancels} loading={busy} onClick={() => void submit()}>{t("settings.calendar.import")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
  return { busy, pick, review };
}
