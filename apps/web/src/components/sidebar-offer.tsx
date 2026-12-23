import { useCalendarOffer, useOfferFor } from "~/calendar/calendar-offer";
import { CalendarOfferCard } from "~/calendar/calendar-offer-card";
import { ProOfferCard, ProUpgradePrompt, useUpgradePrompt } from "./pro-offer-card";

/**
 * The one offer above the sidebar's footer. Plan 308: a subscriber's prompt says something about now, so it goes first;
 * plan 542: Pro's offer waits while Calendar's one card is up, a week at most.
 */
export function SidebarOffer() {
  const prompt = useUpgradePrompt() !== null;
  const calendar = useCalendarOffer();
  if (prompt) return <ProUpgradePrompt />;
  return calendar ? <CalendarOfferCard offer={calendar} /> : <ProOfferCard />;
}

/** Calendar's card is the one up, and turns Calendar on: the invitation tip, which says the same, holds. */
export function useCalendarOfferHoldsTip(): boolean {
  const prompt = useUpgradePrompt() !== null;
  return useOfferFor()?.on === false && !prompt;
}
