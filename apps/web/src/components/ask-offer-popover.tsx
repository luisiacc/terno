import type { Price } from "@terno/core";
import { t } from "@terno/i18n";
import { CloseButton } from "@terno/ui/components/close-button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle } from "@terno/ui/components/popover";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useOpenedByKey } from "~/lib/input-way";
import { useAskOffer } from "~/lib/ask-offer";
import { checkout, purchaseUnderway, type ProInterval } from "~/lib/pro-offer";
import { useApp } from "~/state/app";
import { ProBuy } from "./first-run-pro";
import { AskSample } from "./first-run-pro-examples";
import { proSample } from "./first-run-pro-sample";

/**
 * Plan 432, the owner's pick (Claude 3): with no AI, Ask's row (or ⇧⌘K) grows Pro's offer for Ask out of the row, and
 * nothing behind it dims: Ask's title and line, one worked answer on the setup's sample mail (as Ask draws it, inert),
 * then the setup's buy block, whose Get Pro opens the checkout at once. Esc, × or a click elsewhere closes it, back on
 * the row. A purchase starting (from here or another window) or Pro starting closes it too: My Account carries it on.
 */
export function AskOfferPopover({ row }: { row: RefObject<HTMLElement | null> }) {
  const open = useAskOffer((s) => s.open);
  const setOpen = (next: boolean) => useAskOffer.setState({ open: next });
  // plan 460: ⇧⌘K opens it at once (by setting `open`, which its root never hears); a click on its row still pops it
  const still = useOpenedByKey(open);
  // the row gone (Pro no longer sold, AI turned on) takes it along: an open flag left behind keeps the mailbox's keys
  // from the list (keyboard.ts counts it as modal; the Codex code review)
  useEffect(() => () => useAskOffer.setState({ open: false }), []);
  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        // a press on the row itself is the row's to answer (its click closes it), not an outside press that closes it
        // just before the click opens it again
        if (!next && details.reason === "outside-press" && details.event.target instanceof Node && row.current?.contains(details.event.target)) return details.cancel();
        setOpen(next);
      }}
    >
      <PopoverContent still={still} side="top" align="start" sideOffset={6} anchor={row} finalFocus={row} className="max-h-(--available-height) w-[400px] max-w-(--available-width) gap-0 overflow-y-auto p-0" data-testid="ask-offer">
        {/* mounted only while it shows or fades out (the portal's own life): it fades with what it says, never empty */}
        <Offer close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function Offer({ close }: { close: () => void }) {
  // built once while it shows: its dates don't move under it
  const sample = useMemo(() => proSample(), []);
  const tier = useApp((s) => s.plan.plan.tier);
  const underway = useApp(purchaseUnderway);
  /** a checkout asked from here is in flight: its own "pending" isn't a reason to close, so a refusal is said beside Get Pro */
  const asking = useRef(false);
  const was = useRef({ tier, underway });
  useEffect(() => {
    const before = was.current;
    if ((before.tier !== "pro" && tier === "pro") || (!before.underway && underway && !asking.current)) close();
    was.current = { tier, underway };
  }, [tier, underway]);
  const buy = async (interval: ProInterval, tierId: string, revision: number | null, price: Price | null) => {
    asking.current = true;
    const error = await checkout(interval, tierId, revision, price);
    asking.current = false;
    if (!error) close();
    return error;
  };
  return (
    <>
      <div className="relative px-4 pt-3.5 pb-3">
        <PopoverTitle className="pr-7 text-base font-semibold tracking-tight">{t("pro.askOffer.title")}</PopoverTitle>
        <PopoverDescription className="mt-0.5 text-pretty">{t("pro.askOffer.description")}</PopoverDescription>
        <CloseButton label={t("common.close")} data-testid="ask-offer-close" onClick={close} className="absolute top-2.5 right-2.5" />
      </div>
      {/* the worked answer, as Ask draws it: shown, not used (the title and line say it in words) */}
      <div inert aria-hidden data-testid="ask-offer-sample" className="mx-3 overflow-hidden rounded-xl bg-tint [&>section]:bg-transparent">
        <AskSample sample={sample} actions={false} />
      </div>
      <p className="px-4 pt-2 text-xs text-muted-foreground">{t("pro.askOffer.sample")}</p>
      <div className="px-4 pb-4 [&>[data-testid=first-run-pro-buy]]:pt-3">
        <ProBuy onBuy={buy} />
      </div>
    </>
  );
}
