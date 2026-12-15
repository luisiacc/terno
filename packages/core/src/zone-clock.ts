// A region's clock, from the runtime's time zone data (plan 210's arithmetic, shared with plan 464's invitations).

/** A region's name, never an abbreviation: the runtime takes "IST" and "CST" as one place each. */
export const IANA_NAME = /^(?:[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+|UTC)$/;

/** Formatters made, by zone: making one is the costly part (a recurring invitation asks for the same zone hundreds of times). */
const FORMATS = new Map<string, Intl.DateTimeFormat | null>();
const FORMATS_MAX = 64;

function formatFor(zone: string): Intl.DateTimeFormat | null {
  const known = FORMATS.get(zone);
  if (known !== undefined) return known;
  let f: Intl.DateTimeFormat | null;
  try {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    f = null;
  }
  if (FORMATS.size >= FORMATS_MAX) FORMATS.delete(FORMATS.keys().next().value!);
  FORMATS.set(zone, f);
  return f;
}

/** An instant's wall clock in `zone`, read as if it were UTC: `Date.UTC` of what a clock there shows (to the second). Throws for a zone the runtime doesn't know. */
export function zoneClock(zone: string): (ms: number) => number {
  const f = formatFor(zone);
  if (!f) throw new RangeError(`Invalid time zone: ${zone}`);
  return (ms) => {
    const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  };
}

/** `zone`'s clock when it's a region the runtime knows, else null ("Europe/Barcelona" looks like one). */
export function regionClock(zone: string): ((ms: number) => number) | null {
  if (!IANA_NAME.test(zone) || !formatFor(zone)) return null;
  return zoneClock(zone);
}

/**
 * The instants a clock shows `wall` at (a wall time as `Date.UTC` reads it), earliest first: one on most days, two in an
 * autumn overlap, none in a spring-forward gap. The clock's offset a day either side: on any day one of them is its offset
 * at the instant, and both are in an overlap.
 */
export function instantsAt(wall: number, there: (ms: number) => number): number[] {
  const day = 86_400_000;
  const fits = [wall - (there(wall - day) - (wall - day)), wall - (there(wall + day) - (wall + day))].filter((ms) => there(ms) === wall);
  return [...new Set(fits)].sort((a, b) => a - b);
}
