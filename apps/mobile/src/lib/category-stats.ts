import type { CategoryModelStats } from "@terno/core";
import { t } from "@terno/i18n";

/** A category's line: what it learned from, how right it was, what waits for review, and Paused when it is */
export function statsLine(s: CategoryModelStats | undefined, toSort: number): { text: string; danger: boolean } | null {
  if (!s) return null;
  const parts = [t("settings.categories.examples", { count: s.examples })];
  if (s.autoPrecision !== null) parts.push(t("settings.categories.precision", { percent: Math.round(s.autoPrecision * 100), total: s.kept + s.reverted }));
  if (toSort) parts.push(t("settings.categories.toReview", { n: toSort }));
  if (s.paused) parts.push(t("settings.categories.paused"));
  return { text: parts.join(" · "), danger: s.paused };
}
