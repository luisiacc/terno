import { aiFeaturesOffered, managedState, type AiOffer } from "@terno/client/ai-offer";
import type { SettingsChange } from "@terno/client/boot";
import type { AiSettings, Bootstrap } from "@terno/core/rpc";
import { localeTag, t } from "@terno/i18n";

/**
 * Plan 377 §6: Settings' logic, apart from its screens. Who the account button and Settings' card show: the owner Terno
 * knows, else the first account (a demo has no owner); nobody when there's no account yet.
 */
export function whoAmI(boot: Pick<Bootstrap, "owner" | "accounts">): { name: string; email: string } | null {
  if (boot.owner) return { name: boot.owner.displayName || boot.owner.email, email: boot.owner.email };
  const first = boot.accounts[0];
  return first ? { name: first.senderName || first.displayName || first.email, email: first.email } : null;
}

/**
 * Plan 380 §7: Settings → AI's first line, Terno AI's state as the backend says it (`managed`): on, paused until the month
 * renews, or ready and waiting for your yes (given in My Account). Without Pro, that AI comes with it; the sample mail
 * says it runs on the offline demo model.
 */
export function aiStateLine(ai: AiSettings | null | undefined, sample: boolean): string {
  if (sample) return t("mobile.ai.sample");
  const managed = ai?.managed;
  const state = managedState(ai);
  if (state === "on") return t("ai.managed.note");
  if (state === "paused" && managed?.state === "paused" && managed.pausedUntil !== null) return t("errors.ai.managed.paused", { date: new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long" }).format(managed.pausedUntil) });
  if (state === "needsConsent") return t("mobile.ai.needsConsent");
  return t("mobile.ai.withPro");
}

export type AiFeature = "summaries" | "replies" | "ask" | "followups";

/** The AI features' switches, the desktop's settings and words, in the order they show; none where AI isn't offered */
export function aiSwitches(offer: AiOffer): { id: AiFeature; label: string; on: boolean; change: (on: boolean) => SettingsChange }[] {
  if (!aiFeaturesOffered(offer)) return [];
  const s = offer.settings;
  return [
    { id: "summaries", label: t("ai.summaries.switch"), on: s?.summaries?.enabled === true, change: (enabled) => ({ summaries: { enabled } }) },
    { id: "replies", label: t("replies.settings.switch"), on: s?.replies?.enabled === true, change: (enabled) => ({ replies: { enabled } }) },
    { id: "ask", label: t("ai.ask.switch"), on: s?.ask?.enabled === true, change: (enabled) => ({ ask: { enabled } }) },
    { id: "followups", label: t("ai.followups.switch"), on: s?.followups?.enabled === true, change: (enabled) => ({ followups: { enabled } }) },
  ];
}
