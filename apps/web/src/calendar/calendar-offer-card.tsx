import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { onSeenChange, seenNow } from "~/lib/seen";
import { focusFooter } from "~/lib/sidebar-footer";
import { calendarOfferSeen, closeCalendarOffer, setUpCalendar, type CalendarOffer } from "./calendar-offer";

const body = ({ google, outlook }: CalendarOffer) =>
  t(google && outlook ? "calendar.offer.both" : google ? "calendar.offer.google" : outlook ? "calendar.offer.outlook" : "calendar.offer.own.body");

/** Plan 542: Calendar told once, in Pro's place and the Christmas card's shape. One press sets it up. */
export function CalendarOfferCard({ offer }: { offer: CalendarOffer }) {
  const card = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const look = () => {
      if (seenNow(el)) calendarOfferSeen();
    };
    look();
    return onSeenChange(el, look);
  }, []);
  const provider = offer.google || offer.outlook;
  const dismiss = () => {
    // focus that was in the card goes to the footer, the next thing down; anywhere else it stays
    const had = card.current?.contains(document.activeElement);
    closeCalendarOffer();
    if (had) focusFooter();
  };
  const press = async () => {
    setBusy(true);
    await setUpCalendar(offer);
    setBusy(false);
  };
  return (
    <div ref={card} data-testid="calendar-offer" className="relative flex shrink-0 gap-3 rounded-2xl border border-sidebar-border px-3 py-2.5 text-xs">
      <CalendarPicture />
      <div className="flex min-w-0 flex-col">
        {/* only the title shares its line with the × */}
        <p className="pr-6 font-medium text-balance text-sidebar-foreground">{t(provider ? "calendar.offer.title" : "calendar.offer.own.title")}</p>
        <p className="mt-0.5 text-balance text-sidebar-muted">{body(offer)}</p>
        <Button variant="link" surface="sidebar" size="sm" className="mt-1.5 h-auto min-h-7 self-start text-left text-xs whitespace-normal" data-testid="calendar-offer-set-up" loading={busy} onClick={() => void press()}>
          {t(provider ? "calendar.offer.setUp" : "calendar.offer.own.open")}
        </Button>
      </div>
      <Tooltip>
        <TooltipTrigger render={<CloseButton label={t("calendar.offer.dismiss")} data-testid="calendar-offer-dismiss" onClick={dismiss} className="absolute top-2 right-2" surface="sidebar" />} />
        <TooltipContent>{t("calendar.offer.dismiss")}</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** A page of a calendar: its band, its days, and one of them picked. */
function CalendarPicture() {
  return (
    <div aria-hidden className="flex h-10 w-8 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-background" data-testid="calendar-offer-picture">
      <span className="h-2.5 bg-primary" />
      <span className="grid flex-1 grid-cols-4 place-content-center place-items-center gap-[3px]">
        {Array.from({ length: 12 }, (_, i) => <i key={i} className={cn("size-[3px] rounded-full", i === 6 ? "scale-150 bg-primary" : "bg-muted-foreground/45")} />)}
      </span>
    </div>
  );
}
