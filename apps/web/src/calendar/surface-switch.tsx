// Plan 477: one title bar for both surfaces. The shell's top inset (4 px, or the style's gap where it's wider) puts the pane bar's center that far
// below the Mac's window buttons: a row holding the switch is lifted whole, so everything in it is on their line.
import { isCharacterBinding, shortcutsFor, type Surface } from "@terno/core";
import { t } from "@terno/i18n";
import { Shortcut } from "@terno/ui/components/shortcut";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { CalendarDays, Mail } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useAppearance } from "~/lib/appearance";
import { motionNow, motionToken } from "~/lib/flash";
import { isMac } from "~/lib/select";
import { shownSurface, useApp } from "~/state/app";
import { setSurface } from "./state";

/** A pane bar that holds the switch: its contents center on the Mac's window buttons. */
export const WINDOW_BUTTON_LINE = "in-[.is-mac]:pb-[calc(2*max(var(--pane-gap),4px))]";

export function SidebarTitleBar({ children }: { children?: ReactNode }) {
  const enabled = useApp((s) => s.settings?.calendarEnabled === true);
  return (
    <>
      {enabled && (
        <div className={cn("drag-region flex h-(--pane-bar) shrink-0 items-center px-(--sidebar-pad) in-[.is-mac]:justify-end in-[.is-mac]:pr-2 in-[.is-mac]:pl-21", WINDOW_BUTTON_LINE)}>
          <SurfaceSwitch />
        </div>
      )}
      {/* Keep Spaces mounted when it moves between the title bar and its own line. */}
      {children && (
        <div className={cn("flex min-w-0 shrink-0 justify-end", enabled
          ? "px-(--sidebar-pad) pb-2 empty:hidden"
          : "drag-region h-(--pane-bar) items-center pr-(--sidebar-pad) pl-21 in-[.is-mac]:pb-[calc(2*(max(var(--pane-gap),4px)-4px))]")}>
          {children}
        </div>
      )}
    </>
  );
}

// Mail stays mounted under Calendar. Carry just the pill's position to the next visible switch.
// -1 is the left end of the track and 1 the right, even when switching to a narrower toolbar.
let slide: { to: Surface; position: number } | undefined;
const center = (el: Element) => {
  const box = el.getBoundingClientRect();
  return box.left + box.width / 2;
};

export function SurfaceSwitch() {
  const surface = useApp(shownSurface);
  const track = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const choose = (to: Surface, event: Event) => {
    const group = track.current;
    const thumb = pill.current;
    slide = undefined;
    if (group && thumb && event instanceof MouseEvent && event.detail > 0 && motionNow()) {
      const middle = center(group);
      const travel = Math.abs(center(thumb.parentElement!) - middle);
      if (travel) slide = { to, position: (center(thumb) - middle) / travel };
    }
    const pending = slide;
    setSurface(to);
    // A render error can leave the destination without a switch. A later retry opens at rest.
    if (pending) queueMicrotask(() => { if (slide === pending) slide = undefined; });
  };
  useLayoutEffect(() => {
    const group = track.current;
    const thumb = pill.current;
    if (!group || !thumb || slide?.to !== surface || group.closest("[inert]")) return;
    const { position } = slide;
    slide = undefined;
    const duration = motionNow();
    if (!duration) return;
    const end = center(thumb) - center(group);
    const dx = position * Math.abs(end) - end;
    const animation = thumb.animate([{ translate: `${dx}px` }, { translate: "0px" }], {
      id: "surface-slide", duration, easing: motionToken("--motion-ease"),
    });
    // Script animations are outside the global CSS motion override.
    const stop = useAppearance.subscribe(() => { if (!motionNow()) animation.cancel(); });
    void animation.finished.then(stop, stop);
    return () => animation.cancel();
  }, [surface]);
  const keys = useApp((s) => s.settings?.characterKeys !== false);
  const spaces = useApp((s) => s.settings?.useSpaces === true);
  return (
    <ToggleGroup
      ref={track}
      aria-label={t("calendar.surface.switch")}
      value={[surface]}
      onValueChange={([next], { event }) => { if (next === "mail" || next === "calendar") choose(next, event); }}
      className="no-drag sidebar-ground @container/switch w-34 max-w-full shrink-0 gap-0.5 rounded-lg bg-sidebar-accent p-0.5"
      data-testid="surface-switch"
    >
      {(["mail", "calendar"] as const).map((value) => {
        const label = t(`calendar.surface.${value}`);
        const shortcut = shortcutsFor(`surface.${value}`, undefined, isMac).find((key) => keys || !isCharacterBinding(key));
        const Icon = value === "mail" ? Mail : CalendarDays;
        return (
          <Tooltip key={value}>
            <TooltipTrigger
              render={
                <ToggleGroupItem
                  value={value}
                  aria-label={label}
                  data-testid={`surface-${value}`}
                  className={cn(
                    "h-7 w-8 min-w-0 gap-1.5 rounded-md px-0 text-sm text-sidebar-muted hover:bg-transparent hover:text-sidebar-accent-foreground",
                    "transition-none aria-pressed:flex-1 aria-pressed:bg-transparent",
                    "@max-[8rem]/switch:w-7 @max-[8rem]/switch:gap-1 @max-[8rem]/switch:text-xs",
                    "@max-[7.25rem]/switch:w-6 @max-[7.25rem]/switch:gap-0.5 @max-[7.25rem]/switch:text-2xs @max-[7.25rem]/switch:tracking-tight",
                  )}
                >
                  {surface === value ? (
                    <span ref={pill} className="pointer-events-none relative z-20 flex size-full items-center justify-center gap-[inherit] rounded-[inherit] bg-sidebar-primary text-sidebar-primary-foreground shadow-(--depth-segment)">
                      <Icon aria-hidden className="size-[1.15em]" />
                      <span className="truncate">{label}</span>
                    </span>
                  ) : <Icon aria-hidden className="size-4" />}
                </ToggleGroupItem>
              }
            />
            <TooltipContent side="bottom" sideOffset={surface === "mail" && spaces ? 44 : undefined}>
              {label}
              {shortcut && <Shortcut keys={shortcut} />}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </ToggleGroup>
  );
}
