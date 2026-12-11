import { t } from "@terno/i18n";

/**
 * How much mail an account downloads (plan 79), as a choice: the usual windows, and their names. Adding an account offers
 * them on every host; the phone's Settings offers them for all accounts and for one (plan 383).
 */

/** plan 79: how far back a new account downloads; the default sync window is preselected (and listed if it's none of these) */
const WINDOWS = [30, 90, 180, 365, 730];

export function windowLabel(days: number): string {
  if (days === 365) return t("account.window.year");
  if (days % 365 === 0) return t("account.window.years", { years: days / 365 });
  return t("account.window.days", { days });
}

/** the usual windows, with the default and (plan 383) an account's own when either is none of them */
export function windowChoices(general: number, current: number | null = null): number[] {
  return [...new Set([...WINDOWS, general, ...(current === null ? [] : [current])])].sort((a, b) => a - b);
}
