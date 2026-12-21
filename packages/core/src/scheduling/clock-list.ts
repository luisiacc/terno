// Plan 523: "1pm, 2pm or 3pm", "a la 1, 2 o 3 p. m.": a list of clocks is each of them. The half of the day is often said
// once, at its end; each of the others is in the half that puts it nearest its neighbour.

const ITEM = String.raw`\d{1,2}(?::\d{2}|\.\d{2}(?!\d))?(?:\s?[ap]\.?\s?m\b\.?)?`;
const JOIN = String.raw`(?:\s*,\s*(?:(?:or|and|o|u|y)\b\s*)?|\s+(?:or|and|o|u|y)\s+|\s+/\s+|(?<=m\.?)\s*/\s*)(?:(?:at|a\s+las?|las?)\s+)?`;
const COUNTED = String.raw`\s*(?:of\b|people|persons?|personas?|pax|guests?|invitados|adults?|kids|min(?:ute|uto)?s?\b|h(?:ou)?rs?\b|h\b|horas?|days?|d[ií]as?|weeks?|semanas?|months?|meses|times|veces|things|cosas|more\b|m[aá]s\b|%)`;
const LIST = new RegExp(String.raw`(?<![\d/:.$€£#\p{L}-])(?<lead>(?:at|a\s+las?)\s+)?(?<items>${ITEM}(?:${JOIN}${ITEM})+)(?!${JOIN}\d|[\d:/-]|${COUNTED})`, "giu");
const EACH = new RegExp(String.raw`(?<join>${JOIN})?(?<item>${ITEM})`, "giuy");
/** a date's number comes after it: "November 3, 4 or 5pm" */
const MONTH = /\b(?:jan\p{L}*|feb\p{L}*|mar(?:ch|zo)?|apr\p{L}*|abr\p{L}*|may(?:o)?|june?|junio|july?|julio|aug\p{L}*|ago\p{L}*|sep\p{L}*|oct\p{L}*|nov\p{L}*|dec\p{L}*|dic\p{L}*|ene\p{L}*|the|el|d[ií]a)\.?\s+$/iu;
const WEEKDAY = /\b(?:mon|tue|wed|thu|fri|sat|sun|lun|mar|mi[eé]|jue|vie|s[aá]b|dom)\p{L}*\.?\s+$/iu;
/** a clock further than this from the next one isn't told by it: "9 or 4pm" */
const NEAR = 3 * 60;
const HALF = 12 * 60;

interface Item {
  at: number;
  was: string;
  /** it has its own "at" before it, in the list or above it */
  led: boolean;
  h: number;
  mi: number;
  half: "am" | "pm" | null;
  /** minutes into the day, once its half is known */
  m: number | null;
}
const minutes = (i: Item, half: "am" | "pm"): number => (i.h % 12) * 60 + i.mi + (half === "pm" ? HALF : 0);

/** The clocks of a sentence's lists, each as it's to be read, in their order. */
export function clocksListed(sentence: string): { at: number; was: string; now: string }[] {
  return [...sentence.matchAll(LIST)].flatMap((list) => {
    const lead = list.groups!.lead ?? "";
    const start = list.index + lead.length;
    const before = sentence.slice(0, start);
    if (MONTH.test(before) && !lead) return [];
    let items: Item[] = [];
    let joined = "";
    EACH.lastIndex = start;
    for (let m = EACH.exec(sentence); m && m.index < start + list.groups!.items!.length; m = EACH.exec(sentence)) {
      joined = m.groups!.join ?? "";
      const [, h, mi, half] = /^(\d{1,2})(?:[:.](\d{2}))?\s?([ap])?/i.exec(m.groups!.item!)!;
      const item: Item = { at: m.index + joined.length, was: m.groups!.item!, led: items.length ? /\p{L}\s+$/u.test(joined) && !/^\s*,?\s*(?:or|and|o|u|y)\s+$/iu.test(joined) : lead !== "", h: Number(h), mi: Number(mi ?? 0), half: half ? (half.toLowerCase() === "a" ? "am" : "pm") : null, m: null };
      if (item.h > 23 || item.mi > 59 || (item.half && (item.h < 1 || item.h > 12))) return [];
      items.push(item);
    }
    // "viernes 6, a las 7 u 8 pm": the 6th, as only what follows is said to be a clock (Astra's review)
    if (!lead && !items[0]!.half && !items[0]!.was.includes(":") && items.some((i) => i.led) && WEEKDAY.test(before)) items = items.slice(1);
    if (items.length < 2) return [];
    const said = items.some((i) => i.half);
    if (!said) {
      // "at 9, 10 or 11": each is a clock as the first is; nothing says so of "9, 10 or 11"
      if (!lead || (items.length < 3 && !/\p{L}/u.test(joined))) return [];
      return items.filter((i) => !i.led).map((i) => ({ at: i.at, was: i.was, now: `at ${i.was}` }));
    }
    // "Friday 2, 3pm" is the 2nd: a number is only a clock in a list that ends in "or 3pm"
    // ("at 8, 9, 10pm" says they're clocks itself)
    if (!lead && items.some((i) => !i.half) && !/\p{L}|\//u.test(joined)) return [];
    const settle = () => {
      for (const i of items) i.m = i.half ? minutes(i, i.half) : null;
      const from = (i: Item, next: Item | undefined) => {
        if (i.m !== null || next?.m == null || i.h < 1 || i.h > 12) return;
        const m = [minutes(i, "am"), minutes(i, "pm")].reduce((a, b) => (Math.abs(b - next.m!) < Math.abs(a - next.m!) ? b : a));
        if (Math.abs(m - next.m) <= NEAR) i.m = m;
      };
      for (let n = items.length - 2; n >= 0; n--) from(items[n]!, items[n + 1]);
      for (let n = 1; n < items.length; n++) from(items[n]!, items[n - 1]);
      const ms = items.map((i) => i.m);
      return ms.every((m, n) => m !== null && (n === 0 || m > ms[n - 1]!)) || ms.every((m, n) => m !== null && (n === 0 || m < ms[n - 1]!));
    };
    if (!settle()) {
      // "viernes 6, 4 o 5 pm": the 6th
      if (lead || items[0]!.half || !WEEKDAY.test(before)) return [];
      items = items.slice(1);
      if (items.length < 2 || !settle()) return [];
    }
    return items.map((i) => ({ at: i.at, was: i.was, now: `${sentence[i.at - 1] === "/" ? " " : ""}${i.led ? "" : "at "}${(i.m! % HALF) < 60 ? 12 : Math.floor((i.m! % HALF) / 60)}:${String(i.mi).padStart(2, "0")}${i.m! >= HALF ? "pm" : "am"}` }));
  });
}
