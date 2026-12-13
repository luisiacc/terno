import { localeTag, t } from "@terno/i18n";

/** "just now", "5 minutes ago", "yesterday": how long ago `at` was, in the app's language (a time ahead reads as now). */
export function ago(at: number, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(localeTag(), { numeric: "auto" });
  const s = Math.round((at - now) / 1000);
  if (s > -60) return t("common.justNow");
  const m = Math.round(s / 60);
  if (Math.abs(m) < 60) return rtf.format(m, "minute");
  const h = Math.round(m / 60);
  if (Math.abs(h) < 24) return rtf.format(h, "hour");
  return rtf.format(Math.round(h / 24), "day");
}
