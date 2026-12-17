// Plan 477: one title bar for both surfaces. The shell's 4 px top inset puts the pane bar's center 4 px
// below the Mac's window buttons. Lift the switch alone, including in the compact inspector's toolbar.
import { shortcutsFor } from "@terno/core";
import { t } from "@terno/i18n";
import { Shortcut } from "@terno/ui/components/shortcut";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { CalendarDays, Mail } from "@terno/ui/icons";
import type { ReactNode } from "react";
import { isMac } from "~/lib/select";
import { shownSurface, useApp } from "~/state/app";
import { setSurface } from "./state";

export function SidebarTitleBar({ children }: { children?: ReactNode }) {
  const enabled = useApp((s) => s.settings?.calendarEnabled === true);
  if (!enabled) {
    return <div className="drag-region flex h-(--pane-bar) shrink-0 items-center justify-end pr-(--sidebar-pad) pl-21">{children}</div>;
  }
  return (
    <>
      <div className="drag-region flex h-(--pane-bar) shrink-0 items-center px-(--sidebar-pad) in-[.is-mac]:justify-end in-[.is-mac]:pr-2 in-[.is-mac]:pl-21">
        <SurfaceSwitch />
      </div>
      {/* Spaces has its own scrollable line when the switch shares the sidebar. */}
      {children && <div className="flex min-w-0 shrink-0 justify-end px-(--sidebar-pad) pb-2 empty:hidden">{children}</div>}
    </>
  );
}

export function SurfaceSwitch() {
  const surface = useApp(shownSurface);
  return (
    <ToggleGroup
      aria-label={t("calendar.surface.switch")}
      value={[surface]}
      onValueChange={(v: string[]) => v[0] && setSurface(v[0] as "mail" | "calendar")}
      className="no-drag @container/switch w-34 max-w-full shrink-0 gap-0.5 rounded-lg bg-sidebar-accent p-0.5 in-[.is-mac]:-translate-y-1"
      data-testid="surface-switch"
    >
      {(["mail", "calendar"] as const).map((value) => {
        const label = t(`calendar.surface.${value}`);
        const shortcut = shortcutsFor(`surface.${value}`, undefined, isMac)[0];
        const Icon = value === "mail" ? Mail : CalendarDays;
        return (
          <Tooltip key={value}>
            <TooltipTrigger
              render={
                <ToggleGroupItem
                  value={value}
                  aria-label={label}
                  data-testid={`surface-${value}`}
                  className="h-7 w-8 min-w-0 gap-1.5 rounded-md px-0 text-sm text-sidebar-muted hover:bg-transparent hover:text-sidebar-accent-foreground aria-pressed:flex-1 aria-pressed:bg-sidebar-primary aria-pressed:text-sidebar-primary-foreground aria-pressed:shadow-(--depth-segment) @max-[8rem]/switch:w-7 @max-[8rem]/switch:gap-1 @max-[8rem]/switch:text-xs @max-[7.25rem]/switch:w-6 @max-[7.25rem]/switch:text-2xs"
                >
                  <Icon aria-hidden className={surface === value ? "size-[1.15em]" : "size-4"} />
                  {surface === value && <span>{label}</span>}
                </ToggleGroupItem>
              }
            />
            <TooltipContent side="bottom">
              {label}
              {shortcut && <Shortcut keys={shortcut} />}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </ToggleGroup>
  );
}
