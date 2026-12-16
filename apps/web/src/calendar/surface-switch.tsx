// Plan 475: Mail · Calendar, on the sidebar's title-bar line in both surfaces (only while Calendar is on).

import { t } from "@terno/i18n";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { CalendarDays, Mail } from "@terno/ui/icons";
import { shownSurface, useApp } from "~/state/app";
import { setSurface } from "./state";

export function SurfaceSwitch() {
  const on = useApp((s) => s.settings?.calendarEnabled === true);
  const surface = useApp(shownSurface);
  if (!on) return null;
  return (
    <ToggleGroup
      aria-label={t("calendar.surface.switch")}
      value={[surface]}
      onValueChange={(v: string[]) => v[0] && setSurface(v[0] as "mail" | "calendar")}
      className="no-drag"
      data-testid="surface-switch"
    >
      <ToggleGroupItem value="mail" size="sm" aria-label={t("calendar.surface.mail")} data-testid="surface-mail"><Mail aria-hidden /></ToggleGroupItem>
      <ToggleGroupItem value="calendar" size="sm" aria-label={t("calendar.surface.calendar")} data-testid="surface-calendar"><CalendarDays aria-hidden /></ToggleGroupItem>
    </ToggleGroup>
  );
}

