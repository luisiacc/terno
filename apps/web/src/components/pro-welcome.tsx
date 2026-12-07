import { useEffect, useRef, useState } from "react";
import { t } from "@terno/i18n";
import { TernoMark } from "@terno/ui/brand/terno-mark";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { ListChecks, MessageSquareReply, Sparkles, SummaryDoc, Sun, Users } from "@terno/ui/icons";
import { applyPlan } from "~/lib/pro-account";
import { client } from "~/rpc/connection";
import { useApp, type AppState } from "~/state/app";

/** the welcome to show: Pro started from a purchase here and not seen yet (its time, which acknowledges it) */
const dueWelcome = (s: AppState): number | null => (s.plan.plan.tier === "pro" ? (s.plan.purchase?.welcome ?? null) : null);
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
    void client.call("plan.welcomeSeen", { at: open }).then(applyPlan, () => {});
  };
  return (
    <Dialog open onOpenChange={(next) => !next && close()}>
      <DialogContent showCloseButton={false} className="gap-5 sm:max-w-[27rem]" data-testid="pro-welcome">
        <WelcomePicture />
        <DialogHeader>
          <DialogTitle>{t("pro.welcome.title")}</DialogTitle>
          <DialogDescription>{t(aiOn ? "pro.welcome.lead" : "pro.welcome.leadAiOff")}</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2.5 text-sm" data-testid="pro-welcome-list">
          <Line icon={<Sun />} text={t("pro.welcome.1")} />
          <Line icon={<Users />} text={t("pro.welcome.2")} />
          <Line icon={<SummaryDoc />} text={t("pro.welcome.3")} />
          <Line icon={<MessageSquareReply />} text={t("pro.welcome.4")} />
          <Line icon={<ListChecks />} text={t("pro.welcome.5")} />
          <Line icon={<Sparkles />} text={t("pro.welcome.6")} />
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

function Line({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <li className="flex items-start gap-2.5">
      <span aria-hidden className="mt-[0.15em] flex shrink-0 text-primary [&_svg]:size-[1.15em]">
        {icon}
      </span>
      <span>{text}</span>
    </li>
  );
}

/** Terno's mark on a soft wash of its blue, and a sparkle beside it: the purchase worked. Decorative. */
function WelcomePicture() {
  return (
    <div aria-hidden data-testid="pro-welcome-picture" className="relative flex h-28 items-center justify-center overflow-hidden rounded-lg bg-primary/8 hairline">
      <div className="absolute size-40 rounded-full bg-primary/10" />
      <div className="absolute size-24 rounded-full bg-primary/12" />
      <TernoMark className="relative size-12 text-primary" />
      <Sparkles className="absolute top-6 left-[calc(50%+1.75rem)] size-4 text-primary" />
    </div>
  );
}
