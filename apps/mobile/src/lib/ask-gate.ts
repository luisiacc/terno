import { aiAllowed, askOffered, askReady, managedState, type AiOffer } from "@terno/client/ai-offer";
import type { AppleOfferView } from "@terno/client/apple-purchase";
import type { AiSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";

/**
 * Plan 431 §3 (Neon's critique, 4): what the Ask tab shows. Ask itself where it's offered; else what Ask does and, in a
 * line, why it isn't here, with the one way on where there is one: Pro's offer where Pro is sold (the sample mail shows
 * it, never sells), My Account where Terno AI waits for your yes, Ask's own switch where it's only off (a month's Terno
 * AI paused is still offered: Ask's answer says so). A device that can't buy, a server selling nothing or a purchase
 * being confirmed say so, with no button that can't help. Anything else points to Settings → AI.
 */
export type AskGate =
  | { kind: "open" }
  | { kind: "closed"; line: string; way: "pro" | "consent" | "turnOn" | "settings" | null };

export function askGate(offer: AiOffer, view: AppleOfferView): AskGate {
  if (askOffered(offer)) return { kind: "open" };
  const ai: AiSettings | null | undefined = offer.settings?.ai;
  if (managedState(ai) === "needsConsent") return { kind: "closed", line: t("mobile.ai.needsConsent"), way: "consent" };
  // AI runs and could answer: Ask is only switched off
  if (aiAllowed(offer) && askReady(ai)) return { kind: "closed", line: t("mobile.ask.gate.off"), way: "turnOn" };
  switch (view.kind) {
    case "sell":
    case "sample":
      return { kind: "closed", line: t("mobile.ask.gate.pro"), way: "pro" };
    case "noStore":
      return { kind: "closed", line: t("mobile.pro.noStore"), way: null };
    case "closed":
      return { kind: "closed", line: t("mobile.pro.closed"), way: null };
    case "confirming":
      return { kind: "closed", line: t("mobile.ask.gate.confirming"), way: null };
    case "none":
      return { kind: "closed", line: t("mobile.ask.gate.setUp"), way: "settings" };
  }
}
