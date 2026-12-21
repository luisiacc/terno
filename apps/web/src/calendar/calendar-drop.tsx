import { t } from "@terno/i18n";
import { Upload } from "@terno/ui/icons";
import { useState, type DragEvent } from "react";
import { dragFiles } from "~/components/composer-drop";
import { snack } from "~/lib/snack";
import { getApp } from "~/state/app";
import type { DisplayCalendar } from "./calendar-groups";
import { canImport, useCalendarImport } from "./import-review";
import { defaultCalendarId } from "./state";

function external(e: DragEvent) {
  if (e.defaultPrevented || !e.currentTarget.contains(e.target as Node) || !dragFiles(e.dataTransfer)) return false;
  // Finder may withhold both names and MIME types until drop.
  return !Array.from(e.dataTransfer.items).some((item) => item.kind === "file" && /^(?:image\/|audio\/|video\/|application\/pdf$)/i.test(item.type));
}

export function useCalendarDrop(calendars: readonly DisplayCalendar[]) {
  const { pick, review, busy } = useCalendarImport(calendars, true);
  const [hint, show] = useState<string>();
  const destination = (e: DragEvent) => {
    const row = (e.target as Element).closest<HTMLElement>("[data-calendar-id], [data-testid=calendar-account]");
    const eligible = calendars.filter(canImport);
    if (row) return eligible.find((c) => c.id === Number(row.dataset.calendarId));
    const preferred = defaultCalendarId();
    return eligible.find((c) => c.id === preferred) ?? eligible.find((c) => c.visible) ?? eligible[0];
  };
  const handlers = {
    onDragOver(e: DragEvent) {
      if (!external(e)) return;
      e.preventDefault();
      if (busy || review || getApp().dialog) {
        e.dataTransfer.dropEffect = "none";
        return;
      }
      const target = destination(e);
      e.dataTransfer.dropEffect = target ? "copy" : "none";
      show(target ? t("calendar.dropHint", { name: target.label }) : t("calendar.dropBlocked"));
    },
    onDragLeave(e: DragEvent) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) show(undefined);
    },
    onDrop(e: DragEvent) {
      show(undefined);
      if (!external(e)) return;
      e.preventDefault();
      if (busy || review || getApp().dialog) return;
      const target = destination(e);
      if (!target) return snack.error(t("calendar.dropBlocked"));
      const files = e.dataTransfer.files;
      if (files.length !== 1 || !/\.ics$/i.test(files[0]!.name)) return snack.error(t("calendar.dropSingle"));
      pick(files[0], target.id);
    },
  };
  const overlay = hint && <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-background/60 inset-ring-2 inset-ring-primary">
    <div role="status" className="flex max-w-sm items-center gap-2 rounded-xl border border-hairline bg-popover px-4 py-3 text-sm font-medium shadow-menu">
      <Upload aria-hidden className="size-[1.15em] shrink-0 text-muted-foreground" /><span className="wrap-anywhere">{hint}</span>
    </div>
  </div>;
  return { pick, review, handlers, overlay };
}
