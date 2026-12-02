import { t } from "@terno/i18n";
import { CloseButton } from "@terno/ui/components/close-button";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useState, type ReactNode } from "react";
import { admit, dismissTip, markTipShown, tipShown, type TipId } from "~/lib/tips";
import { useApp } from "~/state/app";

/**
 * Plan 331: a tip that's a line in the page rather than a popover (Apple's TipKit: inline before overlay): it covers
 * nothing, takes no focus, and stays put until its × or until what holds it goes, so typing never moves what's around it.
 * Once `due`, it opens only when admitted (Tips on, none shown today), and from then on it's been seen.
 */
export function InlineTip({ id, due, className, children }: { id: TipId; due: boolean; className?: string; children: ReactNode }) {
  const [state, setState] = useState<"waiting" | "shown" | "closed">("waiting");
  const off = useApp((s) => s.settings?.tips === false);
  useEffect(() => {
    if (state !== "waiting" || !due || off) return;
    // another window showed it, or another hint had the day: not here, not now
    if (tipShown(id) || !admit()) return void setState("closed");
    markTipShown(id);
    dismissTip(id);
    setState("shown");
  }, [state, due, off, id]);
  if (state !== "shown" || off) return null;
  return (
    <div role="note" data-testid={`inline-tip-${id}`} className={cn("flex min-w-0 items-center gap-2 text-xs text-muted-foreground", className)}>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">{children}</span>
      <CloseButton size="2xs" label={t("tip.close")} data-testid="inline-tip-close" onClick={() => setState("closed")} />
    </div>
  );
}
