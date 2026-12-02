import { t } from "@terno/i18n";
import { Popover, PopoverContent } from "@terno/ui/components/popover";
import { Shortcut, shortcutText } from "@terno/ui/components/shortcut";
import { useEffect } from "react";
import { closeNudge, NUDGE_MS, useNudge } from "~/lib/shortcut-nudge";

/**
 * Plan 333: the key hint after the mouse (lib/shortcut-nudge): "Next time, press E" under the button (beside a sidebar
 * row), on the tooltip's surface. It never takes focus and goes after a few seconds, on any key, on a click anywhere,
 * or when the button goes. Rendered only while one is up.
 */
export function ShortcutNudge() {
  const shown = useNudge((s) => s.shown);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(closeNudge, NUDGE_MS);
    // the next thing done ends it (the key it names included: it worked)
    window.addEventListener("keydown", closeNudge, true);
    window.addEventListener("pointerdown", closeNudge, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", closeNudge, true);
      window.removeEventListener("pointerdown", closeNudge, true);
    };
  }, [shown]);
  if (!shown) return null;
  const inSidebar = shown.anchor.closest("#app-sidebar") !== null;
  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">
        {t("nudge.said", { keys: shortcutText(shown.keys) })}
      </span>
      <Popover open onOpenChange={(open) => !open && closeNudge()}>
        <PopoverContent
          anchor={shown.anchor}
          side={inSidebar ? "right" : "bottom"}
          sideOffset={6}
          initialFocus={false}
          finalFocus={false}
          aria-hidden
          data-testid="shortcut-nudge"
          // the tooltip's surface and size (BoardUI's tooltip), not a popover's card
          className="w-fit flex-row items-center gap-2 rounded-lg px-2.5 py-1.5 pr-1 text-xs font-medium"
        >
          {t("nudge.text")}
          <Shortcut keys={shown.keys} />
        </PopoverContent>
      </Popover>
    </>
  );
}
