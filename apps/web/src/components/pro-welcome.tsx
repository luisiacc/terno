import { useEffect, useRef, useState } from "react";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Check, CircleCheck } from "@terno/ui/icons";
import { aiHidden } from "~/lib/ai";
import { landAfterPurchase } from "~/lib/first-run";
import { applyPlan } from "~/lib/pro-account";
import { client } from "~/rpc/connection";
import { useApp, type AppState } from "~/state/app";

/** the welcome to show: Pro started from a purchase here and not seen yet (its time, which acknowledges it); plan 505: it waits while AI is hidden */
const dueWelcome = (s: AppState): number | null => (!aiHidden(s) && s.plan.plan.tier === "pro" ? (s.plan.purchase?.welcome ?? null) : null);
/** a stage it may open on: the app up, no other dialog but Settings (it opens over it, where Pro was usually bought), no menu */
const clearStage = (s: AppState): boolean => s.ready && (s.dialog === null || s.dialog === "settings") && !s.menuOpen;

/** the window is the one in front: in two windows, only the one being looked at shows it (Codex critique #11) */
function useInFront(): boolean {
  const read = () => document.visibilityState === "visible" && document.hasFocus();
  const [front, setFront] = useState(read);
  useEffect(() => {
    const update = () => setFront(read());
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return front;
}

/**
 * Plan 344: the happy moment after buying Pro. Once Pro has started from a purchase on this Mac (no code, Terno AI on),
 * this says so and what Pro does, in plain words, once: in the window in front, after the setup (`held` while it's up)
 * and over Settings. Closing it acknowledges that purchase's welcome only (a newer one would still show).
 */
export function ProWelcome({ held }: { held: boolean }) {
  const due = useApp(dueWelcome);
  const stage = useApp(clearStage);
  const front = useInFront();
  const [open, setOpen] = useState<number | null>(null);
  /** welcomes closed here, while the backend's word that they're seen is on its way */
  const closed = useRef(new Set<number>());
  const aiOn = useApp((s) => s.plan.purchase?.aiConsent === true);
  useEffect(() => {
    if (due !== null && open === null && stage && front && !held && !closed.current.has(due)) setOpen(due);
    // Codex code review #8: seen in another window (or Pro gone): it closes here too
    else if (open !== null && due !== open) setOpen(null);
  }, [due, open, stage, front, held]);
  if (open === null) return null;
  const close = () => {
    closed.current.add(open);
    setOpen(null);
    // plan 501: where it opens settled before the welcome is gone (the invitation waits for that)
    void landAfterPurchase().then(() => client.call("plan.welcomeSeen", { at: open })).then(applyPlan, () => {});
  };
  return (
    <Dialog open onOpenChange={(next) => !next && close()}>
      <DialogContent showCloseButton={false} className="gap-5 sm:max-w-[29rem]" data-testid="pro-welcome">
        <WelcomePicture />
        {/* the owner (2026-12-07): happier, a big green check; the news first, centred under it */}
        <DialogHeader className="items-center text-center">
          <DialogTitle className="text-xl">{t("pro.welcome.title")}</DialogTitle>
          <DialogDescription className="text-sm text-balance">{t(aiOn ? "pro.welcome.lead" : "pro.welcome.leadAiOff")}</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2.5 rounded-lg bg-success/6 px-4 py-3.5 text-sm" data-testid="pro-welcome-list">
          {(["pro.welcome.1", "pro.welcome.2", "pro.welcome.3", "pro.welcome.4", "pro.welcome.5", "pro.welcome.6"] as const).map((key) => (
            <li key={key} className="flex items-start gap-2.5">
              <CircleCheck aria-hidden className="mt-[0.1em] size-[1.15em] shrink-0 text-success-ink" />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t("pro.welcome.data")}</p>
        <DialogFooter className="mt-0">
          <Button autoFocus onClick={close} data-testid="pro-welcome-start">
            {t("pro.welcome.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The purchase worked: a big green check on soft green rings, popping in on the spring at setup's 240 ms (plan 460: a
 * rare moment, the owner's exception to the cap as setup's is; none when motion is reduced or off). Decorative: the
 * title says it. (The sparkles around it went: the owner, 2026-12-07.)
 */
function WelcomePicture() {
  return (
    <div aria-hidden data-testid="pro-welcome-picture" className="relative flex h-36 items-center justify-center overflow-hidden rounded-lg bg-success/8">
      <div className="absolute size-48 rounded-full bg-success/8" />
      <div className="absolute size-30 rounded-full bg-success/12" />
      <div className="relative flex size-18 items-center justify-center rounded-full bg-success-ink text-background shadow-lg animate-in zoom-in-[0.8] fade-in-0 duration-(--motion-setup) ease-spring">
        <Check className="size-9 [--icon-line:3px]" />
      </div>
    </div>
  );
}
