import { t } from "@terno/i18n";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Button } from "@terno/ui/components/button";
import { IconButton } from "@terno/ui/components/icon-button";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Check, Layers, Pencil, Trash2 } from "@terno/ui/icons";
import { useState } from "react";
import { snack } from "~/lib/snack";
import type { DisplayCalendar } from "./calendar-groups";
import { setCalendarVisibility } from "./calendar-preferences";

type Saved = { name: string; ids: number[] };
function read(key: string): Saved[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(data) ? data.filter((s) => typeof s?.name === "string" && Array.isArray(s.ids) && s.ids.length > 0 && s.ids.every(Number.isSafeInteger)).slice(0, 12) : [];
  } catch { return []; }
}

export function CalendarSets({ calendars }: { calendars: readonly DisplayCalendar[] }) {
  const [open, show] = useState(false);
  const key = "terno.calendar.sets." + [...new Set(calendars.map((c) => c.accountId))].sort().join(".");
  return <Popover open={open} onOpenChange={show}>
    <PopoverTrigger render={<IconButton label={t("calendar.sets")} surface="sidebar" size="icon-xs" className="-my-1"><Layers /></IconButton>} />
    <PopoverContent className="flex max-h-(--available-height) w-72 flex-col gap-2 overflow-auto p-3 text-sm" align="start">
      {open && <SavedSets key={key} storage={key} calendars={calendars} close={() => show(false)} />}
    </PopoverContent>
  </Popover>;
}

function SavedSets({ storage, calendars, close }: { storage: string; calendars: readonly DisplayCalendar[]; close(): void }) {
  const [sets, set] = useState(() => read(storage));
  const [name, rename] = useState("");
  const [editing, change] = useState<Saved | null>(null);
  const [replace, setReplace] = useState(false);
  const [removed, restore] = useState<{ row: Saved; index: number } | null>(null);
  const ids = calendars.filter((c) => c.visible).map((c) => c.id);
  const write = (next: Saved[]) => {
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      set(next);
      rename("");
      change(null);
      return true;
    } catch { snack.error(t("calendar.preferenceFailed")); return false; }
  };
  return <>
    <h3 className="font-medium">{t("calendar.sets")}</h3>
    <div className="flex flex-col gap-px">{sets.map((s, index) => <div key={s.name} className="flex items-center gap-1">
      <Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start" aria-pressed={ids.length === s.ids.length && ids.every((id) => s.ids.includes(id))} disabled={!s.ids.every((id) => calendars.some((c) => c.id === id))}
        onClick={() => { setCalendarVisibility(calendars, { ids: s.ids }); close(); }}><span className="truncate">{s.name}</span>
        {ids.length === s.ids.length && ids.every((id) => s.ids.includes(id)) && <Check aria-hidden className="ml-auto" />}</Button>
      <IconButton label={t("calendar.editSet", { name: s.name })} onClick={() => { change(s); setReplace(false); rename(s.name); }}><Pencil /></IconButton>
      <IconButton label={t("calendar.removeSet", { name: s.name })} onClick={() => { if (write(sets.filter((row) => row !== s))) restore({ row: s, index }); }}><Trash2 /></IconButton>
    </div>)}</div>
    {removed && sets.length < 12 && !sets.some((s) => s.name === removed.row.name) && <Button size="sm" variant="ghost" onClick={() => { if (write(sets.toSpliced(removed.index, 0, removed.row))) restore(null); }}>{t("calendar.undoSet", { name: removed.row.name })}</Button>}
    {editing && <label className="flex items-center gap-2 text-xs"><Checkbox checked={replace} onCheckedChange={setReplace} />{t("calendar.replaceSet")}</label>}
    <p className="text-xs text-muted-foreground">{t("calendar.setHint", { count: ids.length })}</p>
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const next = { name: name.trim(), ids: editing && !replace ? editing.ids : ids }; write(editing ? sets.map((s) => s === editing ? next : s) : [...sets, next]); }}>
      <Input value={name} onChange={(e) => rename(e.target.value)} maxLength={60} placeholder={t("calendar.setName")} aria-label={t("calendar.setName")} />
      <Button size="sm" type="submit" disabled={!name.trim() || ((!editing || replace) && !ids.length) || (!editing && sets.length >= 12) || sets.some((s) => s !== editing && s.name === name.trim())}>{t("common.save")}</Button>
    </form>
  </>;
}
