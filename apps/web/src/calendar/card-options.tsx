// Plan 531 (moved from the inspector): how an event repeats, shows and is guarded, opened from the card's ⋯.
import type { CalendarEventDraft } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Checkbox } from "@terno/ui/components/checkbox";
import { cn } from "@terno/ui/lib/utils";
import { useId, type ReactNode } from "react";
import { Choice, Repeat } from "./scheduling";
import { durationLabel } from "./zones";

export function ScheduleFields({ draft, rule, writable, local, google, graph, set, stage, finish }: {
  draft: CalendarEventDraft; rule: string | null; writable: boolean; local: boolean; google: boolean; graph: boolean;
  set: (patch: Partial<CalendarEventDraft>) => void; stage: (patch: Partial<CalendarEventDraft>) => void; finish: () => void;
}) {
  const protection = draft.protection ?? { kind: "busy" as const, before: 0, after: 0, departure: false };
  const around = local && draft.busy !== false && !draft.allDay;
  const hint = "col-span-full text-xs text-muted-foreground";
  return <div className={cn("grid items-center gap-x-2 gap-y-1", getLocale() === "es" ? "grid-cols-[6.25rem_minmax(0,1fr)]" : "grid-cols-[4.75rem_minmax(0,1fr)]")}>
    <Field label={t("calendar.field.repeat")}>
      {(id) => <Repeat id={id} draft={draft} rule={rule} save={stage} finish={finish} writable={writable} />}
    </Field>
    <Field label={t("calendar.field.showAs")}>
      {(id) => <Choice id={id} label={t("calendar.field.showAs")} value={draft.busy === false ? "free" : local ? protection.kind : "busy"} disabled={!writable}
        testId="calendar-busy" onChange={(v) => set({ busy: v !== "free", protection: v === "free" || !local ? null : { ...protection, kind: v } })}
        options={(["busy", "free", "focus", "away"] as const).filter((v) => local || v === "busy" || v === "free").map((value) => ({ value, label: t(`calendar.field.${value}`) }))} />}
    </Field>
    {around && (["before", "after"] as const).map((side) => <Field key={side} label={t(`calendar.block.${side}`)}>
      {(id) => <Choice id={id} testId={`calendar-buffer-${side}`} label={t(`calendar.block.${side}`)} value={String(protection[side])} disabled={!writable}
        options={[0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240].map((n) => ({ value: String(n), label: n ? durationLabel(n) : t("calendar.findNoBuffer") }))}
        onChange={(v) => set({ protection: { ...protection, [side]: Number(v) } })} />}
    </Field>)}
    {!graph && <Field label={t("calendar.field.visibility")}>
      {(id) => <Choice id={id} label={t("calendar.field.visibility")} value={draft.visibility ?? "default"} disabled={!writable}
        testId="calendar-visibility" onChange={(visibility) => set({ visibility })}
        options={([ "default", "private", "public", "confidential" ] as const).map((value) => ({ value, label: t(`calendar.visibility.${value}`) }))} />}
    </Field>}
    {around && (protection.before > 0 || protection.after > 0) && <p className={hint}>{t("calendar.buffersHint")}</p>}
    {around && protection.before > 0 && <label className="col-span-full flex items-center gap-2 text-xs">
      <Checkbox checked={protection.departure} onCheckedChange={(departure) => set({ protection: { ...protection, departure } })} />
      {t("calendar.departure")}
    </label>}
    {local && (protection.kind !== "busy" || protection.before > 0 || protection.after > 0) && <p className={hint}>{t("calendar.privateBlock")}</p>}
    {!google && !graph && draft.visibility && draft.visibility !== "default" && <p className={hint}>{t("calendar.field.localVisibility")}</p>}
  </div>;
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <>
    <label htmlFor={id} className="text-sm text-muted-foreground">{label}</label>
    <div className="flex min-w-0 items-center">{children(id)}</div>
  </>;
}
