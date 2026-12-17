import { weekdayLong, weekdayShort } from "@terno/client/calendar/format";
import { addDays, bandSpan } from "@terno/client/calendar/view";
import { normalizeText, type CalendarInstance } from "@terno/core";
import { getLocale, t } from "@terno/i18n";

export const RESULT_LIMIT = 20;

// Match date words on a single covered day. A 5 in a title or a time can't satisfy “January 5”.
function searchTerms(query: string, days: readonly number[], today: number) {
  const words = normalizeText(query).split(/[\s,.]+/).filter(Boolean);
  if (!words.length) return { days, words };
  const month = new Intl.DateTimeFormat(getLocale(), { month: "long" });
  const short = new Intl.DateTimeFormat(getLocale(), { month: "short" });
  const tomorrow = addDays(today, 1);
  const dates = days.map((day) => {
    const relative = day === today ? t("calendar.today") : day === tomorrow ? t("calendar.tomorrow") : "";
    const names = [relative, month.format(day), short.format(day).replace(/\.$/, ""), weekdayLong(day), weekdayShort(day)].map(normalizeText);
    return { day, names };
  });
  const names = new Set(dates.flatMap((d) => d.names));
  const dateWords = words.filter((word) => names.has(word));
  if (!dateWords.length) return { days, words };
  const number = words.find((word) => /^\d{1,2}$/.test(word));
  return {
    days: dates.filter((d) => (!number || new Date(d.day).getDate() === Number(number)) && dateWords.every((w) => d.names.includes(w))).map((d) => d.day),
    words: words.filter((w) => !names.has(w) && w !== number && !(number && w === "de" && getLocale() === "es")),
  };
}

// The store returns each occurrence once in start order. Stop before formatting the rest of a dense six-week range.
export function findEvents(instances: readonly CalendarInstance[], calendars: ReadonlyMap<number, string>, days: readonly number[], today: number, query: string) {
  const { days: matching, words } = searchTerms(query, days, today);
  const results: CalendarInstance[] = [];
  if (!matching.length) return results;
  for (const i of instances) {
    if (!calendars.has(i.calendarId)) continue;
    if (words.length) {
      const text = normalizeText([i.title || t("calendar.untitled"), i.location, calendars.get(i.calendarId)].join(" "));
      if (!words.every((w) => text.includes(w))) continue;
    }
    if (!bandSpan(i, matching)) continue;
    results.push(i);
    if (results.length === RESULT_LIMIT) break;
  }
  return results;
}
