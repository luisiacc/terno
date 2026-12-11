/**
 * Plan 320 §0, plan 384 §3: an instant as the AI's prompts give it ("Thursday, 5 November 2026 at 14:30"; "jueves, 5 de
 * noviembre de 2026, 14:30"), in the host's zone. A shared job's first request must be the same bytes on every device, and
 * the platform's `Intl.DateTimeFormat` isn't: Hermes formats through Foundation on iOS and java.text on Android. So the
 * words are written here from the local date's own fields, in CLDR 48's patterns for en-GB and es (what Node, Chromium and
 * Electron gave, checked against Node's ICU for 480 instants in in-words.test.ts), and are the same everywhere.
 */

const EN = {
  days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
const ES = {
  days: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
  months: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
};

/** A wall clock's fields: the local date's (`fieldsOf`), or a zone's for a check that names one */
export interface WallFields {
  weekday: number;
  day: number;
  month: number;
  year: number;
  hour: number;
  minute: number;
}

export function fieldsOf(ms: number): WallFields {
  const d = new Date(ms);
  // as `Intl.DateTimeFormat#format` did before: an instant that isn't one is an error, not words
  if (!Number.isFinite(d.getTime())) throw new RangeError("Invalid time value");
  return { weekday: d.getDay(), day: d.getDate(), month: d.getMonth(), year: d.getFullYear(), hour: d.getHours(), minute: d.getMinutes() };
}

const two = (n: number) => String(n).padStart(2, "0");

/** The words for a wall clock: Spanish for "es", British English for everything else (as the prompts have always been) */
export function wordsOf(f: WallFields, language: string): string {
  const time = `${two(f.hour)}:${two(f.minute)}`;
  if (language === "es") return `${ES.days[f.weekday]}, ${f.day} de ${ES.months[f.month]} de ${f.year}, ${time}`;
  return `${EN.days[f.weekday]}, ${f.day} ${EN.months[f.month]} ${f.year} at ${time}`;
}

export const inWords = (ms: number, language: string): string => wordsOf(fieldsOf(ms), language);
