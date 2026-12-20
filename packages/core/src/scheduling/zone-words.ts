import type { LocaleId } from "@terno/i18n";
import { ONE_WAY_ZONES } from "../today-items";
import { regionClock } from "../zone-clock";
import { fold } from "./fold";

/** abbreviations used one way in mail, beside the ones a promise's words take */
const MORE: Readonly<Record<string, string>> = { cet: "Europe/Madrid", cest: "Europe/Madrid", wet: "Europe/Lisbon", aest: "Australia/Sydney", aedt: "Australia/Sydney", jst: "Asia/Tokyo", sgt: "Asia/Singapore", bst: "Europe/London", ct: "America/Chicago", cdt: "America/Chicago", central: "America/Chicago" };

/** a city's clock: "3 pm London time", "a las 16:00 hora de Madrid" */
const CITIES = ["Europe/London", "Europe/Madrid", "Europe/Paris", "Europe/Berlin", "Europe/Lisbon", "Europe/Rome", "Europe/Amsterdam", "Europe/Dublin", "Europe/Zurich", "Europe/Stockholm", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto", "America/Mexico_City", "America/Bogota", "America/Lima", "America/Santiago", "America/Argentina/Buenos_Aires", "America/Sao_Paulo", "America/Costa_Rica", "America/Panama", "Asia/Tokyo", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Kolkata", "Asia/Dubai", "Australia/Sydney"];
const plain = (s: string) => fold(s).replace(/_/g, " ").trim();
const CITY = new Map([...CITIES.map((z) => [plain(z.split("/").at(-1)!), z] as const), ["nueva york", "America/New_York"], ["ciudad de mexico", "America/Mexico_City"], ["cdmx", "America/Mexico_City"], ["londres", "Europe/London"], ["lisboa", "Europe/Lisbon"], ["este", "America/New_York"], ["pacifico", "America/Los_Angeles"], ["roma", "Europe/Rome"], ["estocolmo", "Europe/Stockholm"], ["tokio", "Asia/Tokyo"], ["singapur", "Asia/Singapore"], ["uk", "Europe/London"], ["british", "Europe/London"], ["british summer", "Europe/London"], ["central european", "Europe/Madrid"], ["central european summer", "Europe/Madrid"], ["spanish", "Europe/Madrid"], ["greenwich mean", "UTC"], ["nyc", "America/New_York"], ["san francisco", "America/Los_Angeles"], ["sf", "America/Los_Angeles"], ["boston", "America/New_York"], ["washington", "America/New_York"], ["seattle", "America/Los_Angeles"], ["barcelona", "Europe/Madrid"], ["manchester", "Europe/London"], ["edinburgh", "Europe/London"], ["bangalore", "Asia/Kolkata"], ["mumbai", "Asia/Kolkata"], ["medellin", "America/Bogota"]]);
/** abbreviations that mean more than one clock */
const TWO_WAYS = new Set(["cst", "ist", "ast", "gst", "atlantic"]);

const BESIDE = /^\s*(?:,\s*(?:(?:all|both|todas?|ambas)\s+)?(?:in\s+|en\s+)?)?\(?\s*(?:(?<abbr>(?:UTC|GMT|[A-Z]{1,4}T|(?:Pacific|Mountain|Central|Eastern|Atlantic)(?!\s+European))\b)(?:\s+(?:Standard\s+|Daylight\s+)?[Tt]ime)?(?<offset>\s?[+-]\s?\d{1,2}(?::?\d{2})?)?|(?<whose>your|my|our|their|local)\s+time\b|(?<tu>tu|su|mi|nuestra)\s+hora\b|(?:hora|horario)\s+(?:de\s+|del\s+)?(?<lugar>\p{L}[\p{L}\s]{1,24})|(?<city>\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2})\s+[Tt]ime\b)/u;

/** "2pm eastern time", "2pm est", "3pm london time": typed with no capitals, so only words that are a zone's count */
const TYPED_ABBR = /^\s*\(?\s*([a-z]{2,8})\b/;
/** "16:00 London", "at 8pm in Madrid": the clock there, when it's a city whose clock is known */
const PLACE = /^\s*(?:,\s*)?\(?(?:in\s+|en\s+)?(?<place>\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2})/u;
const TYPED_CITY = /^\s*\(?\s*([\p{Ll} ]{3,20}?)\s+time\b/u;

/**
 * Plan 511: the zone an email names right after a clock. Null: none. "reader": the reader's own ("your time"). "unknown": one
 * that doesn't read one way ("CST", "my time"), whose time can't be placed for sure. `own`: the reader wrote it, and "my
 * time" is theirs (plan 514).
 */
export type ZoneSaid = string | null | "unknown" | "reader";
export function zoneBeside(after: string, own = false): ZoneSaid {
  const m = BESIDE.exec(after);
  if (!m) {
    const abbr = TYPED_ABBR.exec(after)?.[1];
    if (abbr) {
      const zone = ONE_WAY_ZONES[abbr] ?? MORE[abbr];
      if (zone || TWO_WAYS.has(abbr)) return zone ?? "unknown";
    }
    const city = TYPED_CITY.exec(after)?.[1];
    return (city && CITY.get(plain(city))) || cityOf(PLACE.exec(after)?.groups!.place);
  }
  const g = m.groups!;
  if (g.whose || g.tu) {
    const mine = g.whose === "my" || g.whose === "our" || g.tu === "mi" || g.tu === "nuestra";
    if (own) return mine ? "reader" : "unknown";
    return g.whose === "your" || g.tu === "tu" || g.tu === "su" ? "reader" : "unknown";
  }
  if (g.abbr) {
    const zone = g.offset ? offsetZone(g.abbr, g.offset) : (ONE_WAY_ZONES[g.abbr.toLowerCase()] ?? MORE[g.abbr.toLowerCase()]);
    return zone ?? "unknown";
  }
  const said = g.lugar ?? g.city ?? "";
  return cityOf(said) ?? named(plain(said)) ?? "unknown";
}

/** cities Spanish, or their own people, write another way than the zone's name does */
const ES_CITY: Readonly<Record<string, string>> = { "Mexico City": "Ciudad de México", "New York": "Nueva York", London: "Londres", Lisbon: "Lisboa", Rome: "Roma", Paris: "París", Berlin: "Berlín", Dublin: "Dublín", Zurich: "Zúrich", Stockholm: "Estocolmo", Tokyo: "Tokio", Singapore: "Singapur", "Sao Paulo": "São Paulo", Bogota: "Bogotá", Panama: "Panamá", "Los Angeles": "Los Ángeles", Sydney: "Sídney" };
/** A zone as people say it: its city ("Mexico City", "Ciudad de México"). */
export function zoneCity(zone: string, language: LocaleId): string {
  const city = zone.split("/").at(-1)!.replaceAll("_", " ");
  return (language === "es" ? ES_CITY[city] : undefined) ?? city;
}
/** A zone's clock as mail writes it beside a time: "CET", "EDT", "GMT+1", and with no such name, its city's. */
export function zoneShort(zone: string, at: number, language: LocaleId): { name: string } | { city: string } {
  const said = ["en-US", "en-GB"].map((l) => new Intl.DateTimeFormat(l, { timeZone: zone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")!.value);
  // Mexico City's CST isn't Chicago's
  const name = zone === "America/Mexico_City" ? undefined : said.find((s) => /^[A-Z]{2,5}$/.test(s));
  return name ? { name } : zone.startsWith("Etc/") ? { name: said[0]! } : { city: zoneCity(zone, language) };
}
const REGIONS = ["America", "Europe", "Asia", "Africa", "Australia", "Pacific", "Atlantic"];
/** a city with a clock of its own name: "Guatemala time" */
const named = (city: string) => REGIONS.map((r) => `${r}/${city.replace(/(?:^| )\p{L}/gu, (l) => l.toUpperCase()).replaceAll(" ", "_")}`).find((z) => regionClock(z)) ?? null;

/** "Madrid el martes", "London Bridge": the place is its first words */
function cityOf(said: string | undefined): string | null {
  for (let words = plain(said ?? "").split(/\s+/); words.length; words = words.slice(0, -1)) {
    const zone = CITY.get(words.join(" "));
    if (zone && regionClock(zone)) return zone;
  }
  return null;
}

/** "UTC+1": the zones that keep whole hours from it have names, with the sign the other way round */
function offsetZone(abbr: string, offset: string): string | undefined {
  const [, sign, hours, minutes] = /([+-])\s?(\d{1,2})(?::?(\d{2}))?/.exec(offset)!;
  if (!/^(?:UTC|GMT)$/.test(abbr) || Number(minutes ?? 0) || Number(hours) > 12) return undefined;
  return Number(hours) ? `Etc/GMT${sign === "+" ? "-" : "+"}${Number(hours)}` : "UTC";
}

/** a zone said anywhere in a mail: "I'm on London time", "hora de Madrid", "(CET)" */
const ANYWHERE = /\b(?:UTC|GMT|[A-Z]{1,4}T)\b|\b(?:hora|horario)\s+(?:de\s+|del\s+)\p{Lu}[\p{L}]*|\b\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2}\s+[Tt]ime\b|\b(?:eastern|pacific|central|mountain|(?:new york|los angeles|mexico city|\p{Ll}{2,12}))\s+time\b/gu;
/** The zones a mail names, wherever it does. */
export function zonesIn(text: string): ZoneSaid[] {
  return [...text.matchAll(ANYWHERE)].flatMap((m) => {
    const z = zoneBeside(` ${m[0]}`);
    // "Call time", "New time": no city's
    return z === null || z === "reader" || (z === "unknown" && /time$/i.test(m[0])) ? [] : [z];
  });
}

const AWAY = /\b(?:I['’]?m|I am|I['’]ll be|we['’]?re|we are|[Ee]stoy|[Ee]stamos|[Ee]star[eé])\s+(?:\p{Ll}+\s+){0,3}?(?:in|based in|en)\s+(?<place>\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2})/u;
/** "I'm in New York this week": the writer may mean the clock there. Its zone; null: they don't say where they are. */
export const writerZone = (line: string): string | null => cityOf(AWAY.exec(line)?.groups!.place) ?? (MEANT_THERE.test(line) ? null : cityOf((THERE.exec(line) ?? LONE.exec(line))?.groups!.place));
/** "London, UK" under a name: where they write from */
const LONE = /^\W*(?<place>\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2})(?:,\s*\p{Lu}[\p{L}.]+)?\W*$/u;
/** "lunch … while you're in London": the place it ends on may be the clock's too */
const THERE = /\s(?:in|en)\s+(?<place>\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*){0,2})\W*$/u;
const MEANT_THERE = /\b(?:times?|all|availability|slots|options|horas?|horarios?|disponibilidad|todas)\b/iu;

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
  if (/\d/.test(line) || AWAY.test(line)) return null;
  const closing = MEANT_THERE.test(line) || /\)\W*$/.test(line) ? CLOSING.exec(line)?.groups : undefined;
  // a line of its own that could be anything else ("(TEST)") names no zone
  const alone = line.length <= 40 ? zoneBeside(line.replace(/^(\W*)H(?=ora)/u, "$1h")) : null;
  // a city and nothing else is who signs it, or where they are (`writerZone`)
  if (alone && LONE.test(line) && !/\b(?:time|[A-Z]{2,4}T|UTC|GMT)\b/.test(line) && !/^\W*\(/.test(line)) return null;
  return [alone, closing && zoneBeside((closing.inside ?? closing.end)!)].find((z) => z && z !== "unknown") ?? null;
}
