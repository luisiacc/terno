import { aiFeaturesOffered, managedState, type AiOffer } from "@terno/client/ai-offer";
import type { SettingsChange } from "@terno/client/boot";
import { windowChoices, windowLabel } from "@terno/client/sync-window";
import { allInboxOffered, type Account } from "@terno/core";
import type { AiSettings, Bootstrap } from "@terno/core/rpc";
import { getLocale, localeTag, LOCALES, t } from "@terno/i18n";

/**
 * Plan 397 §6: Settings' logic, apart from its screens. Who the account button and Settings' card show: the owner Terno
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

/** Plan 383: the device in Settings' sentences ("used by Terno on this iPhone") */
export const thisDevice = (os: string): string => t(os === "ios" ? "mobile.device.iphone" : "mobile.device.phone");

/** Plan 383 §2: the language Terno shows, by its own name (the system's for Terno, `i18n.ts`) */
export const languageName = (): string => LOCALES[getLocale()].name;

/**
 * Whether the system has a language for each app (iOS; Android from 13, API 33, for an app declaring its languages:
 * app.json's `plugins/android-locales`), so General's Language row can send the person there. Elsewhere Terno follows the
 * phone's language, and the row only says so (Astra's review 10).
 */
export const perAppLanguage = (os: string, version: string | number): boolean => os === "ios" || (os === "android" && Number(version) >= 33);

/**
 * Plan 383 §3–4: Download mail from's choices. For all accounts, the usual windows (and the one set, if it's none of
 * them); for one account, "Same as all accounts" (no window of its own: `null`) first, with the general one under it.
 */
export function windowRows(general: number, current: number | null, forAccount: boolean): { days: number | null; label: string; line: string | null; on: boolean }[] {
  const days = windowChoices(general, forAccount ? current : null).map((d) => ({ days: d as number | null, label: windowLabel(d), line: null as string | null, on: current === d }));
  return forAccount ? [{ days: null, label: t("mobile.window.general"), line: windowLabel(general), on: current === null }, ...days] : days;
}

/** Plan 383 §3: an account's Mailbox and AI rows that apply: all-accounts Inbox (plan 238's rule), follow-ups while its AI is on */
export function accountRows(account: Pick<Account, "ai" | "unified">, accounts: number, aiOffered: boolean): { allInbox: boolean; ai: boolean; followups: boolean } {
  return { allInbox: allInboxOffered(account, accounts), ai: aiOffered, followups: aiOffered && account.ai !== false };
}
