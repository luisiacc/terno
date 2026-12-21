import { useMemo, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { afterMinutes, elapsed } from "@terno/client/calendar/draft";
import type { CalendarEventDraft, CalendarTime } from "@terno/core";
import { t } from "@terno/i18n";
import { ComboboxPicker, ComboboxPickerInput, ComboboxPickerItem, ComboboxPickerPopup } from "@terno/ui/components/combobox-picker";
import { NumberField } from "@terno/ui/components/number-field";
import { Switch } from "@terno/ui/components/switch";

const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneOf = (time: CalendarTime) => time.kind === "zoned" ? time.zone : device;
const inZone = (time: CalendarTime, zone: string): CalendarTime => time.kind === "date" ? time : { kind: "zoned", zone, local: time.local };
const display = (zone: string) => zone.replaceAll("_", " ");
const city = (time: CalendarTime) => display(zoneOf(time).split("/").at(-1)!);

export function durationLabel(count: number) {
  if (count < 60) return t("calendar.field.elapsed", { count });
  const hours = Math.floor(count / 60);
  return count % 60 ? t("calendar.durationBoth", { hours, minutes: count % 60 }) : t("calendar.durationHours", { hours });
}

export function zoneSummary({ start, end }: CalendarEventDraft) {
  return [city(start), ...(zoneOf(start) !== zoneOf(end) ? [city(end)] : [])].join(" → ") + " · " + durationLabel(elapsed(start, end, device));
}

export function ZoneEditor({ draft, writable, stage }: { draft: CalendarEventDraft; writable: boolean; stage: (patch: Partial<CalendarEventDraft>) => void }) {
  const [original] = useState({ start: draft.start, end: draft.end });
  const [start, setStart] = useState(draft.start);
  const [end, setEnd] = useState(draft.end);
  const [different, setDifferent] = useState(zoneOf(start) !== zoneOf(end));
  const minutes = elapsed(start, end, device);
  const change = (start: CalendarTime, end: CalendarTime) => {
    setStart(start);
    setEnd(end);
    stage(elapsed(start, end, device) >= 0 ? { start, end } : original);
  };
  const zones = useMemo(() => [...new Set([zoneOf(draft.start), zoneOf(draft.end), device, "UTC", ...Intl.supportedValuesOf("timeZone")])], [draft]);
  return <>
    <ZonePicker label={t("calendar.field.zoneStart")} zones={zones} value={zoneOf(start)} disabled={!writable} pick={(zone) => {
      change(inZone(start, zone), different ? end : inZone(end, zone));
    }} />
    <label className="flex items-center justify-between gap-2">{t("calendar.field.differentZone")}
      <Switch disabled={!writable} checked={different} onCheckedChange={(on) => {
        setDifferent(on);
        if (!on) change(start, inZone(end, zoneOf(start)));
      }} />
    </label>
    {different && <ZonePicker label={t("calendar.field.zoneEnd")} zones={zones} value={zoneOf(end)} disabled={!writable} pick={(zone) => change(start, inZone(end, zone))} />}
    <p className="text-xs text-muted-foreground">{t("calendar.field.timeHint")}</p>
    <div className="flex items-center justify-between gap-2">
      <span>{t("calendar.field.duration")}</span>
      <NumberField className="w-32" aria-label={t("calendar.field.duration")} disabled={!writable} value={minutes} min={0}
        onValueChange={(v) => { if (v !== null && v >= 0 && v <= 5256000) change(start, afterMinutes(start, end, v, device)); }} />
      <span>{t("calendar.field.minutes").toLowerCase()}</span>
    </div>
    {minutes < 0 && <p role="alert" className="text-xs text-destructive">{t("calendar.field.endBeforeStart")}</p>}
  </>;
}

export function ZonePicker({ label, zones, value, disabled, pick }: { label: string; zones: string[]; value: string; disabled: boolean; pick: (zone: string) => void }) {
  const [query, setQuery] = useState("");
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const shown = useMemo(() => zones.filter((z) => display(z).toLowerCase().includes(display(query).trim().toLowerCase())), [zones, query]);
  const list = useVirtualizer({ count: shown.length, getScrollElement: () => scroll, estimateSize: () => 32, overscan: 4 });
  return <ComboboxPicker<string> disabled={disabled} virtualized items={zones} filteredItems={shown} value={value} itemToStringLabel={display}
    onValueChange={(zone) => { if (zone) pick(zone); }}
    onInputValueChange={(v, d) => { if (d.reason === "input-change") setQuery(v); }}
    onOpenChange={(open) => { if (!open) setQuery(""); }}
    onItemHighlighted={(item, d) => { if (item && d.reason !== "pointer") list.scrollToIndex(d.index); }}>
    <ComboboxPickerInput aria-label={label} autoComplete="off" spellCheck={false} className="w-full" />
    <ComboboxPickerPopup ref={setScroll} aria-label={label} className="w-(--anchor-width)">
      <div style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map((row) =>
          <ComboboxPickerItem key={shown[row.index]} index={row.index} value={shown[row.index]} className="absolute inset-x-0 top-0 border-b border-transparent bg-clip-padding" style={{ transform: `translateY(${row.start}px)` }}>
            {display(shown[row.index]!)}
          </ComboboxPickerItem>)}
      </div>
    </ComboboxPickerPopup>
  </ComboboxPicker>;
}
