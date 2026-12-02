import { t } from "@terno/i18n";
import { CloseButton } from "@terno/ui/components/close-button";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useState, type ReactNode } from "react";
import { admit, dismissTip, markTipShown, onTipRetired, onTipsReset, tipShown, type TipId } from "~/lib/tips";
import { useApp } from "~/state/app";

/**
 * Plan 331: a tip that's a line in the page rather than a popover (Apple's TipKit: inline before overlay): it covers
 * nothing, takes no focus, and stays put until its × or until what holds it goes, so typing never moves what's around it.
 * Once `due`, it opens only when admitted (Tips on, none shown today), and from then on it's been seen. It goes for good
 * when its feature is used, the tips are reset or Tips is turned off. `said`: its words, read once as it opens.
 */
export function InlineTip({ id, due, said, className, children }: { id: TipId; due: boolean; said: string; className?: string; children: ReactNode }) {
  const [state, setState] = useState<"waiting" | "shown" | "closed">("waiting");
  const off = useApp((s) => s.settings?.tips === false);
  useEffect(() => {
    const close = () => setState("closed");
    const offRetired = onTipRetired((retired) => retired === id && close());
    const offReset = onTipsReset(close);
    return () => {
      offRetired();
      offReset();
    };
  }, [id]);
  // turned off is closed, not hidden: turning Tips on again doesn't bring this one back
  useEffect(() => {
    if (off && state === "shown") setState("closed");
  }, [off, state]);
  useEffect(() => {
    if (state !== "waiting" || !due || off) return;
    // another window showed it, or another hint had the day: not here, not now
    if (tipShown(id) || !admit()) return void setState("closed");
    markTipShown(id);
    dismissTip(id);
    setState("shown");
  }, [state, due, off, id]);
  const shown = state === "shown" && !off;
  return (
    <>
      {/* read once as it opens: focus stays where the person is writing (Codex code review #14) */}
      <span aria-live="polite" className="sr-only">
        {shown && said}
      </span>
      {shown && (
        <div role="note" data-testid={`inline-tip-${id}`} className={cn("flex min-w-0 items-center gap-2 text-xs text-muted-foreground", className)}>
          <span aria-hidden className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">{children}</span>
          <span className="sr-only">{said}</span>
          <CloseButton size="2xs" label={t("tip.close")} data-testid="inline-tip-close" onClick={() => setState("closed")} />
        </div>
      )}
    </>
  );
}
