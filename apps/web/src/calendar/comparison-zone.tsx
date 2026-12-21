import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { IconButton } from "@terno/ui/components/icon-button";
import { Globe } from "@terno/ui/icons";
import { Popover, PopoverTrigger, PopoverContent } from "@terno/ui/components/popover";
import { useMemo, useState } from "react";
import { ZonePicker } from "./zones";

const storageKey = "terno.calendar.compareZone";
export function comparisonZone() {
    try {
      const value = localStorage.getItem(storageKey);
      if (value) new Intl.DateTimeFormat(undefined, { timeZone: value });
      return value;
    } catch { return null; }
}
export function useComparison(days: readonly number[]) {
  const [zone, set] = useState(comparisonZone);
  const pick = (value: string | null) => {
    set(value);
    try {
      if (value) localStorage.setItem(storageKey, value);
      else localStorage.removeItem(storageKey);
    } catch { /* The choice lasts for this view. */ }
  };
  const labels = useMemo(() => {
    if (!zone) return null;
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
    return Array.from({ length: 23 }, (_, index) => {
      const values = days.map((day) => {
        const d = new Date(day);
        d.setHours(index + 1);
        return d.getHours() === index + 1 ? fmt.format(d) : "–";
      });
      return [...new Set(values)].join("/");
    });
  }, [zone, days]);
  return { zone, labels, pick };
}

export function ComparisonZone({ zone, pick }: Pick<ReturnType<typeof useComparison>, "zone" | "pick">) {
  const [open, setOpen] = useState(false);
  const label = t("calendar.compareZone");
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={zone ? <Button size="xs" className="max-w-full" variant="ghost" aria-label={label + " · " + zone.split("/").at(-1)!.replaceAll("_", " ")} title={zone} /> : <IconButton label={label} />}>
      {zone ? <span className="truncate">{zone.split("/").at(-1)!.replaceAll("_", " ")}</span> : <Globe />}
    </PopoverTrigger>
    <PopoverContent className="flex w-72 flex-col gap-2 p-3 text-sm" align="start" onKeyDownCapture={(e) => {
      if (e.key !== "Escape" || e.nativeEvent.isComposing || (e.target as Element).getAttribute("aria-expanded") === "true") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }} onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
      <span className="font-medium">{label}</span>
      {open && <ZonePicker label={label} zones={["UTC", ...Intl.supportedValuesOf("timeZone")]} value={zone ?? "UTC"} disabled={false}
        pick={(z) => { pick(z); setOpen(false); }} />}
      {zone && <Button size="sm" variant="ghost" onClick={() => { pick(null); setOpen(false); }}>{t("calendar.removeZone")}</Button>}
    </PopoverContent>
  </Popover>;
}
