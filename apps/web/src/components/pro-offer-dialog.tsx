import type { Price } from "@terno/core";
import { t } from "@terno/i18n";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@terno/ui/components/dialog";
import { designById, withFont } from "@terno/ui/designs/index";
import { useEffect, useMemo, useRef, useState } from "react";
import { baseId, resolveTheme, useAppearance } from "~/lib/appearance";
import { checkout, proOfferFrom, purchaseUnderway, type ProInterval } from "~/lib/pro-offer";
import { focusFooter } from "~/lib/sidebar-footer";
import { useWide } from "~/lib/wide";
import { getApp, setApp, useApp } from "~/state/app";
import { ProBuy, ProChoices, type ProFeature } from "./first-run-pro";
import { ProPreview } from "./first-run-pro-preview";

/**
 * Plan 348: Pro's offer from the sidebar's box (and a local build's Dev Stuff), a smaller sibling of the setup's step
 * (plan 297): the same title and line, the six compact (mark and name), the same buy block without the Free note
 * (this is opened from Free), and the chosen one drawn beside them on its sample mail, without notes. Its moves keep
 * the app's cap (the setup's 240 ms is the setup's alone): the tab slides at --motion-base and the example swaps at once.
 * A fresh offer only: a purchase under way (a checkout open, paid, or a sign-in asked again) is My Account's, so the box
 * goes there instead, and one starting while this is open (from here, or another window) closes it, as Pro starting does.
 * Plan 432: opened on Ask (its way in where no AI runs), Ask is the row chosen and the title and line are Ask's own.
 */
export function ProOfferDialog() {
  const settings = useApp((s) => s.settings);
  const tier = useApp((s) => s.plan.plan.tier);
  const underway = useApp(purchaseUnderway);
  const mode = useAppearance((s) => s.mode);
  const wide = useWide();
  // plan 432: app.tsx keys the dialog by it, so it's read once per opening
  const on = useApp((s) => s.proOfferOn);
  const [feature, setFeature] = useState<ProFeature>(on ?? "whatMatters");
  /** this opening, while it's mounted: a late answer closes only it, never Settings nor a later opening (Codex #2, #4) */
  const live = useRef(true);
  /** a checkout asked from here is in flight: its own "pending" (published before the browser opens) isn't a reason to
   * close, so a browser that fails to open still says why beside Get Pro (the Codex code review #1) */
  const asking = useRef(false);
  const close = () => live.current && getApp().dialog === "proOffer" && setApp({ dialog: null });
  // a purchase under way started elsewhere (another window's checkout, paid, a sign-in asked again) or Pro started:
  // nothing left to offer here. A change, so Dev Stuff can still show the offer over a purchase or Pro already there
  const was = useRef({ tier, underway });
  useEffect(() => {
    const before = was.current;
    if ((before.tier !== "pro" && tier === "pro") || (!before.underway && underway && !asking.current)) close();
    was.current = { tier, underway };
  }, [tier, underway]);
  // the opener gone meanwhile (the box dismissed in another window): focus lands on the footer, as the box's own × does
  const opener = useRef(proOfferFrom.focus);
  useEffect(
    () => () => {
      live.current = false;
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        if (opener.current?.isConnected) opener.current.focus();
        else focusFooter();
      });
    },
    [],
  );
  const design = useMemo(() => (settings ? withFont(designById(settings.design), settings.designFonts[settings.design]) : null), [settings]);
  if (!settings || !design) return null;
  // the picture's colours, only where it shows
  const theme = wide ? resolveTheme(settings, mode) : null;
  const buy = async (interval: ProInterval, tierId: string, revision: number | null, price: Price | null) => {
    asking.current = true;
    const error = await checkout(interval, tierId, revision, price);
    asking.current = false;
    if (!error) close();
    return error;
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        data-testid="pro-offer-dialog"
        className="h-[min(580px,90vh)] w-[min(1040px,94vw)] max-w-none grid-cols-[380px_minmax(0,1fr)] grid-rows-1 gap-0 overflow-hidden p-0 sm:max-w-none max-[761px]:grid-cols-1"
      >
        {/* the column scrolls as the setup's does (ProChoices' joined tab reaches across its px-6 to the preview) */}
        <div className="flex min-h-0 flex-col overflow-y-auto px-6 pt-6 pb-5">
          <DialogTitle className="text-lg font-semibold tracking-tight">{on === "ask" ? t("pro.dialog.ask.title") : t("firstRun.pro.title")}</DialogTitle>
          <DialogDescription className="mt-1.5">{on === "ask" ? t("pro.dialog.ask.description") : t("firstRun.pro.description")}</DialogDescription>
          <div className="mt-4 flex flex-1 flex-col">
            {/* narrow, the preview hides: each row keeps what it does (the Codex critique #8) */}
            <ProChoices compact={wide} joined={wide} motion="base" value={feature} onValueChange={setFeature} />
            <ProBuy onBuy={buy} />
          </div>
        </div>
        <div className="relative min-h-0 bg-tint p-6 max-[761px]:hidden">
          {theme && <ProPreview feature={feature} design={design} theme={theme} base={baseId(theme, settings)} mode={mode} caption={t("pro.dialog.sampleNote")} notes={false} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
