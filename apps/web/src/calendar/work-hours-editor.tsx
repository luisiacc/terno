import type { WorkDay } from "@terno/core";
import { t } from "@terno/i18n";
import { IconButton } from "@terno/ui/components/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Switch } from "@terno/ui/components/switch";
import { Briefcase } from "@terno/ui/icons";
import { useId } from "react";
import { updateSettings, type SettingsUpdate } from "~/lib/update-settings";
import { useApp } from "~/state/app";
import { Choice } from "./scheduling";
import { workTime, workWeek } from "./working-hours";

export function WorkHoursButton() {
  const label = t("calendar.findHours");
  return <Popover>
    <PopoverTrigger render={<IconButton label={label}><Briefcase /></IconButton>} />
    <PopoverContent align="end" aria-label={label} data-testid="work-hours-popup"
      className="max-h-(--available-height) w-108 max-w-(--available-width) overflow-y-auto p-4"
      onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
      <WorkHoursEditor />
    </PopoverContent>
  </Popover>;
}

function WorkHoursEditor() {
  const hours = useApp((s) => s.settings?.calendarWorkHours);
  const hint = useId();
  if (!hours) return null;
  return <>
    <div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{t("calendar.findHours")}</h2>
        <Switch aria-label={t("calendar.findHours")} aria-describedby={hint} checked={hours.enabled}
          onCheckedChange={(enabled) => void updateSettings({ calendarWorkHours: { enabled } })} />
      </div>
      <p id={hint} className="mt-1 text-xs text-muted-foreground">{t("settings.calendar.hoursHint")}</p>
    </div>
    {hours.enabled && <div className="border-t border-hairline pt-2">
      <WorkWeek week={workWeek(hours.days)} update={updateSettings} />
    </div>}
  </>;
}

export function WorkWeek({ week, update }: { week: ReturnType<typeof workWeek>; update: SettingsUpdate }) {
  const options = Array.from({ length: 49 }, (_, i) => ({ value: String(i * 30), label: workTime(i * 30) }));
  return <div className="@container space-y-px">
    {week.map(({ index, day, label }) => {
      const change = (patch: Partial<WorkDay>) => void update({ calendarWorkHours: { day: { index, ...patch } } });
      return <div key={index} className="flex min-h-8 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-sm tabular-nums @max-sm:py-1">
        <span className="mr-auto">{label}</span>
        {day.enabled ? <div className="flex shrink-0 items-center gap-2 @max-sm:order-last @max-sm:w-full @max-sm:justify-between">
          <Choice inline label={label + " · " + t("calendar.field.starts")} value={String(day.start)}
            options={options.slice(0, day.end / 30)} onChange={(v) => change({ start: Number(v) })} />
          <span className="text-muted-foreground">–</span>
          <Choice inline label={label + " · " + t("calendar.field.ends")} value={String(day.end)}
            options={options.slice(day.start / 30 + 1)} onChange={(v) => change({ end: Number(v) })} />
        </div> : <span className="text-xs text-muted-foreground">{t("calendar.workOff")}</span>}
        <Switch aria-label={label} className="ml-1" checked={day.enabled} onCheckedChange={(enabled) => change({ enabled })} />
      </div>;
    })}
  </div>;
}
