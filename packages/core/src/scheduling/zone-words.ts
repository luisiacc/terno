import { ONE_WAY_ZONES } from "../today-items";
import { regionClock } from "../zone-clock";

/** abbreviations used one way in mail, beside the ones a promise's words take */
const MORE: Readonly<Record<string, string>> = { cet: "Europe/Madrid", cest: "Europe/Madrid", wet: "Europe/Lisbon", aest: "Australia/Sydney", aedt: "Australia/Sydney", jst: "Asia/Tokyo", sgt: "Asia/Singapore" };

/** a city's clock: "3 pm London time", "a las 16:00 hora de Madrid" */
const CITIES = ["Europe/London", "Europe/Madrid", "Europe/Paris", "Europe/Berlin", "Europe/Lisbon", "Europe/Rome", "Europe/Amsterdam", "Europe/Dublin", "Europe/Zurich", "Europe/Stockholm", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto", "America/Mexico_City", "America/Bogota", "America/Lima", "America/Santiago", "America/Argentina/Buenos_Aires", "America/Sao_Paulo", "America/Costa_Rica", "America/Panama", "Asia/Tokyo", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Kolkata", "Asia/Dubai", "Australia/Sydney"];
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/_/g, " ").trim();
const CITY = new Map([...CITIES.map((z) => [plain(z.split("/").at(-1)!), z] as const), ["nueva york", "America/New_York"], ["ciudad de mexico", "America/Mexico_City"], ["cdmx", "America/Mexico_City"], ["londres", "Europe/London"], ["lisboa", "Europe/Lisbon"], ["este", "America/New_York"], ["pacifico", "America/Los_Angeles"]]);
/** abbreviations that mean more than one clock */
const TWO_WAYS = new Set(["ct", "cst", "cdt", "ist", "bst", "ast", "gst", "central", "atlantic"]);

const BESIDE = /^\s*\(?\s*(?:(?<abbr>[A-Z]{1,4}T|UTC|GMT|(?:Pacific|Mountain|Central|Eastern|Atlantic)\b)(?:\s+(?:Standard\s+|Daylight\s+)?[Tt]ime)?(?<offset>\s*[+-]\s?\d{1,2})?|(?<whose>your|my|our|their|local)\s+time\b|(?<tu>tu|su|mi|nuestra)\s+hora\b|(?:hora|horario)\s+(?:de\s+|del\s+)?(?<lugar>\p{L}[\p{L}\s]{1,24})|(?<city>\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2})\s+time\b)/u;

/** "2pm eastern time", "2pm est", "3pm london time": typed with no capitals, so only words that are a zone's count */
const TYPED_ABBR = /^\s*\(?\s*([a-z]{2,8})\b/;
const TYPED_CITY = /^\s*\(?\s*([\p{Ll} ]{3,20}?)\s+time\b/u;

/**
 * Plan 511: the zone an email names right after a clock. Null: none. "reader": the reader's own ("your time"). "unknown": one
 * that doesn't read one way ("CST", "my time"), whose time can't be placed for sure.
 */
export type ZoneSaid = string | null | "unknown" | "reader";
export function zoneBeside(after: string): ZoneSaid {
  const m = BESIDE.exec(after);
  if (!m) {
    const abbr = TYPED_ABBR.exec(after)?.[1];
    if (abbr) {
      const zone = ONE_WAY_ZONES[abbr] ?? MORE[abbr];
      if (zone || TWO_WAYS.has(abbr)) return zone ?? "unknown";
    }
    const city = TYPED_CITY.exec(after)?.[1];
    return (city && CITY.get(plain(city))) || null;
  }
  const g = m.groups!;
  if (g.whose || g.tu) return g.whose === "your" || g.tu === "tu" || g.tu === "su" ? "reader" : "unknown";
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
/** "Some times that work (ET):", "Here's my availability, all in Pacific time:" */
const CLOSING = /(?:[([](?<inside>[^()[\]]{2,30})[)\]]|,?\s(?:all )?in (?<end>[\p{L} ]{2,30}?))\W*$/u;

/** A line that says the zone of every time in the mail: "All times ET", "(Madrid time)", or a zone's own name, as Find a time writes it. */
export function zoneLine(line: string): ZoneSaid {
  const region = REGION.exec(line)?.groups!.zone;
  if (region) return regionClock(region) ? region : null;
  const all = ALL_TIMES.exec(line);
  const rest = all && line.slice(all.index + all[0].length);
  const said = rest && (zoneBeside(rest) ?? zoneBeside(`${rest.replace(/\W+$/, "")} time`));
  if (said) return said;
  if (/\d/.test(line)) return null;
  const closing = CLOSING.exec(line)?.groups;
  // a line of its own that could be anything else ("(TEST)") names no zone
  const alone = line.length <= 40 ? zoneBeside(line.replace(/^(\W*)H(?=ora)/u, "$1h")) : null;
  return [alone, closing && zoneBeside((closing.inside ?? closing.end)!)].find((z) => z && z !== "unknown") ?? null;
}
