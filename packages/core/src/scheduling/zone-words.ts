import { ONE_WAY_ZONES } from "../today-items";
import { regionClock } from "../zone-clock";

/** abbreviations used one way in mail, beside the ones a promise's words take */
const MORE: Readonly<Record<string, string>> = { cet: "Europe/Madrid", cest: "Europe/Madrid", wet: "Europe/Lisbon", aest: "Australia/Sydney", aedt: "Australia/Sydney", jst: "Asia/Tokyo", sgt: "Asia/Singapore" };

/** a city's clock: "3 pm London time", "a las 16:00 hora de Madrid" */
const CITIES = ["Europe/London", "Europe/Madrid", "Europe/Paris", "Europe/Berlin", "Europe/Lisbon", "Europe/Rome", "Europe/Amsterdam", "Europe/Dublin", "Europe/Zurich", "Europe/Stockholm", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto", "America/Mexico_City", "America/Bogota", "America/Lima", "America/Santiago", "America/Argentina/Buenos_Aires", "America/Sao_Paulo", "America/Costa_Rica", "America/Panama", "Asia/Tokyo", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Kolkata", "Asia/Dubai", "Australia/Sydney"];
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/_/g, " ").trim();
const CITY = new Map([...CITIES.map((z) => [plain(z.split("/").at(-1)!), z] as const), ["nueva york", "America/New_York"], ["ciudad de mexico", "America/Mexico_City"], ["cdmx", "America/Mexico_City"], ["londres", "Europe/London"], ["lisboa", "Europe/Lisbon"]]);

const BESIDE = /^\s*\(?\s*(?:(?<abbr>[A-Z]{1,4}T|UTC|GMT|(?:Pacific|Mountain|Central|Eastern|Atlantic)\b)(?:\s+(?:Standard\s+|Daylight\s+)?[Tt]ime)?(?<offset>\s*[+-]\s?\d{1,2})?|(?<whose>your|my|our|their|local)\s+time\b|(?<tu>tu|su|mi|nuestra)\s+hora\b|(?:hora|horario)\s+(?:de\s+|del\s+)?(?<lugar>\p{L}[\p{L}\s]{1,24})|(?<city>\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2})\s+time\b)/u;

/**
 * Plan 511: the zone an email names right after a clock. Null: none, so it's the reader's. "unknown": one that doesn't read one
 * way ("CST", "my time"), whose time can't be placed for sure.
 */
export function zoneBeside(after: string): string | null | "unknown" {
  const m = BESIDE.exec(after);
  if (!m) return null;
  const g = m.groups!;
  if (g.whose || g.tu) return g.whose === "your" || g.tu === "tu" || g.tu === "su" ? null : "unknown";
  if (g.abbr) {
    const zone = g.offset ? undefined : (ONE_WAY_ZONES[g.abbr.toLowerCase()] ?? MORE[g.abbr.toLowerCase()]);
    return zone ?? "unknown";
  }
  const named = plain(g.lugar ?? g.city ?? "");
  // "hora de Madrid el martes": the place is its first words
  for (let words = named.split(/\s+/); words.length; words = words.slice(0, -1)) {
    const zone = CITY.get(words.join(" "));
    if (zone && regionClock(zone)) return zone;
  }
  return "unknown";
}

const REGION = /^\W*(?<zone>[A-Z][A-Za-z]+(?:\/[A-Za-z_-]+){1,2})\W*$/;
const ALL_TIMES = /\b(?:(?:all|the|these|following) times|times|todas las horas|las horas|horas|horarios)\s+(?:(?:are|shown|listed|given|below|above|in|son|est[aá]n|en|the|hora|horario|de)\s+)*/iu;

/** A line that says the zone of every time in the mail: "All times ET", "(Madrid time)", or a zone's own name, as Find a time writes it. */
export function zoneLine(line: string): string | null | "unknown" {
  const region = REGION.exec(line)?.groups!.zone;
  if (region) return regionClock(region) ? region : null;
  const all = ALL_TIMES.exec(line);
  const rest = all && line.slice(all.index + all[0].length);
  if (rest) return zoneBeside(rest) ?? zoneBeside(`${rest.replace(/\W+$/, "")} time`);
  const alone = line.length <= 40 && !/\d/.test(line) ? zoneBeside(line.replace(/^(\W*)H(?=ora)/u, "$1h")) : null;
  return alone === "unknown" ? null : alone;
}
