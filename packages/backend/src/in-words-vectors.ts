import type { WallFields } from "./in-words";

/**
 * Plan 384 §3: the formatter's matrix (plan 320's "480 instants in four zones"), shared by the desktop's test and the
 * phone's `terno://dev/vectors`, which compares `wordsOf` with the words it expects. The zones are named explicitly, as a
 * phone can't change its own; the wall clock comes from `Intl.DateTimeFormat` in numbers only (`wallFieldsIn`).
 */
export const INWORDS_ZONES = ["Europe/London", "America/New_York", "Asia/Tokyo", "Australia/Sydney"] as const;

/** 120 instants: three a month in 2026–2027 (a midnight, a noon, 23:59 UTC), the 2026–2027 clock changes a minute either side, and a run of weekdays at odd minutes */
export function inWordsInstants(): number[] {
  const out: number[] = [];
  for (const year of [2026, 2027])
    for (let month = 0; month < 12; month++)
      for (const [day, hour, minute] of [[1, 0, 0], [15, 12, 0], [28, 23, 59]] as const) out.push(Date.UTC(year, month, day, hour, minute));
  // 72 so far; the edges of London's, New York's and Sydney's clock changes in 2026 and 2027, a minute either side
  const edges = [Date.UTC(2026, 2, 29, 1), Date.UTC(2026, 9, 25, 1), Date.UTC(2026, 2, 8, 7), Date.UTC(2026, 10, 1, 6), Date.UTC(2026, 3, 4, 16), Date.UTC(2026, 9, 3, 16), Date.UTC(2027, 2, 28, 1), Date.UTC(2027, 9, 31, 1)];
  for (const e of edges) out.push(e - 60_000, e, e + 60_000);
  // and 24 of every weekday at odd minutes
  for (let i = 0; i < 24; i++) out.push(Date.UTC(2026, 5, 1 + i, (i * 7) % 24, (i * 13) % 60));
  return out;
}

const NUMERIC = new Map<string, Intl.DateTimeFormat>();

/** An instant's wall clock in `zone`, from numbers only (no words a platform might choose differently) */
export function wallFieldsIn(ms: number, zone: string): WallFields {
  let f = NUMERIC.get(zone);
  if (!f) NUMERIC.set(zone, (f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })));
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  const [year, month, day] = [Number(p.year), Number(p.month) - 1, Number(p.day)];
  // the weekday from the date itself, never from a platform's word for it (Neon's review of plan 384, 5)
  return { weekday: new Date(Date.UTC(year, month, day)).getUTCDay(), day, month, year, hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

/** The matrix's lines, `<ms> <zone> <language> <words>`, as `__vectors__/in-words.txt` keeps them (Node's ICU wrote it) */
export function inWordsLines(words: (ms: number, zone: string, language: "en" | "es") => string): string[] {
  const lines: string[] = [];
  for (const zone of INWORDS_ZONES) for (const ms of inWordsInstants()) for (const language of ["en", "es"] as const) lines.push(`${ms} ${zone} ${language} ${words(ms, zone, language)}`);
  return lines;
}

/** What this runtime writes differently from the file's lines (at most `limit` of them); [] when every line agrees */
export function checkInWords(expected: string, words: (ms: number, zone: string, language: "en" | "es") => string, limit = 5): string[] {
  const want = expected.trimEnd().split("\n");
  const got = inWordsLines(words);
  const problems: string[] = [];
  if (want.length !== got.length) problems.push(`${got.length} lines, the file has ${want.length}`);
  for (let i = 0; i < got.length && problems.length < limit; i++) if (got[i] !== want[i]) problems.push(`${got[i]} ≠ ${want[i]}`);
  return problems;
}
