import { shortcutsFor } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Spinner } from "@terno/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { AiMark, Search, Settings2 } from "@terno/ui/icons";
import type { ReactNode, Ref } from "react";
import { aiHidden } from "~/lib/ai";
import { isMac } from "~/lib/select";
import { openSettings } from "~/lib/settings-place";
import { useApp } from "~/state/app";

/** a binding as `aria-keyshortcuts` writes it ("mod+shift+k" → "Meta+Shift+K", "Control+Shift+K" off the Mac) */
function ariaKeys(keys: string): string {
  const names: Record<string, string> = { mod: isMac ? "Meta" : "Control", meta: "Meta", ctrl: "Control", alt: "Alt", shift: "Shift" };
  return keys.split("+").map((k) => names[k] ?? (k.length === 1 ? k.toUpperCase() : k)).join("+");
}

// The footer stays outside each surface's scroller. Mail remains mounted under Calendar.
export function SidebarFooter({ calendar, children }: { calendar?: boolean; children: ReactNode }) {
  return (
    <div className="@container flex shrink-0 items-center gap-1 py-2 pr-(--sidebar-pad) pl-2">
      {children}
      <Tooltip>
        <TooltipTrigger render={
          <Button data-testid={calendar ? "calendar-open-settings" : "open-settings"} variant="ghost" surface="sidebar"
            size="icon-sm" aria-label={t("common.settings")} onClick={() => openSettings(calendar ? "calendar" : undefined)}>
            <Settings2 />
          </Button>
        } />
        <TooltipContent>{t("common.settings")}</TooltipContent>
      </Tooltip>
    </div>
  );
}

interface AskProps {
  ref?: Ref<HTMLButtonElement>;
  calendar?: boolean;
  label: string;
  onClick: (opener: HTMLButtonElement) => void;
  name?: string;
  description?: string;
  waiting?: boolean;
  expanded?: boolean;
  working?: boolean;
  flagged?: boolean;
}

export function SidebarAsk({ ref, calendar, label, onClick, name, description, waiting, expanded, working, flagged }: AskProps) {
  const keys = shortcutsFor(calendar ? "calendar.ask" : "ask.open", undefined, isMac)[0];
  const id = calendar ? "calendar-open-ask" : "open-ask";
  // Calendar's own reads nothing with AI, so it stays when AI is hidden (plan 505), without AI's mark
  const noAi = useApp(aiHidden);
  return (
    <Button ref={ref} data-testid={id} data-waiting={waiting || undefined}
      variant="ghost" surface="sidebar" size="sm"
      aria-expanded={expanded || undefined} aria-keyshortcuts={keys ? ariaKeys(keys) : undefined}
      aria-label={name} aria-description={description}
      className="min-w-0 flex-1 justify-start gap-2 text-sidebar-foreground dark:aria-expanded:bg-sidebar-ghost/50"
      onClick={(e) => onClick(e.currentTarget)}>
      {noAi ? <Search className="text-sidebar-glyph" /> : <AiMark className="text-sidebar-glyph" />}
      <span className={calendar ? "min-w-0 flex-1 truncate text-left @max-[13rem]:text-xs" : "min-w-0 flex-1 truncate text-left"} data-testid={`${id}-label`}>{label}</span>
      {working && <Spinner aria-hidden className="size-3 shrink-0" />}
      {flagged && <span aria-hidden data-testid="ask-waiting-dot" className="size-2 shrink-0 rounded-full bg-sidebar-unread" />}
      {keys && !flagged && !working && (
        <span aria-hidden className={calendar ? "hidden shrink-0 @min-[15rem]:inline-flex" : "shrink-0"}>
          <Shortcut keys={keys} tone="sidebar" />
        </span>
      )}
    </Button>
  );
}
