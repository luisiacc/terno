/**
 * Plan 292: what every source of the written demo mailbox must hold. The writer agents run these through
 * `scripts/demo-corpus/check.mjs` until their batch passes; the corpus test runs them over everything committed.
 * Self-contained on purpose: Node runs this file with type stripping, so it imports types only.
 */
import type { BulkSource, MailingList, MessageRecord, Person, Seed, SpamSource, ThreadRecord, World } from "./types";

export interface Issue {
  level: "error" | "warn";
  where: string;
  message: string;
}

/** Real companies and products: never a sender, a brand or an organisation, except a brand in REAL_BRANDS as itself. */
export const REAL_NAMES = [
  "google", "gmail", "youtube", "amazon", "apple", "icloud", "microsoft", "outlook", "hotmail", "uber", "lyft", "bolt", "cabify", "didi",
  "github", "gitlab", "linkedin", "netflix", "spotify", "airbnb", "booking.com", "expedia", "paypal", "stripe", "wise", "revolut", "monzo",
  "slack", "zoom", "notion", "figma", "dropbox", "twitter", "facebook", "instagram", "whatsapp", "tiktok", "medium", "substack", "mailchimp",
  "canva", "adobe", "atlassian", "jira", "trello", "asana", "linear", "vercel", "heroku", "docusign", "calendly", "shopify", "etsy", "ebay",
  "deliveroo", "doordash", "instacart", "rappi", "mercadolibre", "mercado libre", "oxxo", "telcel", "vodafone", "tesco", "sainsbury", "ikea",
  "zara", "nike", "ryanair", "easyjet", "british airways", "aeromexico", "aeroméxico", "bbva", "santander", "hsbc", "barclays", "banorte",
  "banamex", "nubank", "morning brew", "xataka", "platzi", "trainline", "ocado", "starbucks", "costco", "walmart", "openai", "anthropic",
  "strava",
];
/** Webmail domains a person's address may use; anything else in a person's address must be an org's domain or invented. */
export const WEBMAIL = ["gmail.com", "icloud.com", "outlook.com", "hotmail.com", "yahoo.com", "proton.me", "me.com", "hey.com"];

/** Phrases that mark text as written by a model, not typed by a person. */
export const MODEL_TELLS = [
  "i hope this email finds you well", "i hope this message finds you well", "i hope this finds you well", "i wanted to reach out",
  "please don't hesitate", "please do not hesitate", "delve", "as an ai", "i trust this email", "spero que este correo",
  "espero que este correo te encuentre bien", "espero que este correo le encuentre bien", "espero que te encuentres bien",
  "tapestry", "navigate the complexities", "rest assured",
];

const SPANISH_CHARS = /[áéíóúñ¿¡ÁÉÍÓÚÑ]/;
const ES_WORDS = new Set(["que", "de", "el", "la", "los", "las", "por", "para", "con", "una", "un", "es", "en", "lo", "se", "te", "le", "nos", "pero", "más", "gracias", "hola", "saludos", "y", "si", "ya", "está", "tengo", "quedo"]);
const EN_WORDS = new Set(["the", "and", "to", "of", "is", "it", "that", "for", "you", "with", "on", "this", "be", "are", "have", "will", "can", "thanks", "hi", "we", "i", "my", "your", "just", "if", "at"]);
const OFFSET_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

const words = (text: string) => text.toLowerCase().match(/[a-záéíóúñü']+/g) ?? [];
/** "en" | "es" | null: which of the two the text reads as, by function words */
export function readsAs(text: string): "en" | "es" | null {
  let en = 0;
  let es = 0;
  for (const w of words(text)) {
    if (EN_WORDS.has(w)) en++;
    if (ES_WORDS.has(w)) es++;
  }
  if (en + es < 3) return null;
  return en > es * 1.5 ? "en" : es > en * 1.5 ? "es" : null;
}

/**
 * Every address outside webmail, and every link, is on the reserved `.example` suffix (RFC 2606): the demo reaches no
 * one's server. The exception is REAL_BRANDS (plan 329): each such brand's own sender and plain links to its own host.
 */
export const inertDomain = (domain: string) => WEBMAIL.includes(domain) || domain.endsWith(".example");

/**
 * Plan 329: the app brands that appear as themselves, by brand id (revision 2): only that brand may use its name, its
 * sender and its host. Routine notifications only: no bank, card, insurer, telecom, utility or carrier, and no security
 * alert (1Password stays fictional, revision 5), whose mail from a real name would read as phishing.
 */
export interface RealBrand {
  name: string;
  domain: string;
  sender: string;
}
export const REAL_BRANDS: Readonly<Record<string, RealBrand>> = {
  coderiver: { name: "GitHub", domain: "github.com", sender: "notifications@github.com" },
  cairn: { name: "Linear", domain: "linear.app", sender: "notifications@linear.app" },
  vellum: { name: "Figma", domain: "figma.com", sender: "no-reply@figma.com" },
  agendo: { name: "Calendly", domain: "calendly.com", sender: "notifications@calendly.com" },
  kerbside: { name: "Uber", domain: "uber.com", sender: "noreply@uber.com" },
  forkful: { name: "Deliveroo", domain: "deliveroo.co.uk", sender: "no-reply@deliveroo.co.uk" },
  "nightjar-stays": { name: "Airbnb", domain: "airbnb.com", sender: "automated@airbnb.com" },
  "stride-log": { name: "Strava", domain: "strava.com", sender: "no-reply@strava.com" },
  stripe: { name: "Stripe", domain: "stripe.com", sender: "notifications@stripe.com" },
};
/** The only pages a link to a real brand's host may open: generic ones, never an id, a token or an account action. */
export const REAL_LINK_PATHS = ["/", "/settings", "/notifications", "/dashboard"];
const REAL_BRAND_NAMES = Object.values(REAL_BRANDS).map((b) => b.name.toLowerCase());
const realBrandOn = (host: string) => Object.entries(REAL_BRANDS).find(([, b]) => b.domain === host)?.[0];

/**
 * Plan 329 (revision 4): the domain of what the loader makes itself for a brand (Message-IDs, the unsubscribe
 * address): a real brand's is a `.example` name, so no header points at its servers.
 */
export const transportDomain = (brand: { id: string; domain: string }) => (REAL_BRANDS[brand.id] ? `${brand.domain.split(".")[0]}.example` : brand.domain);

/** A URL's parts as written: scheme, authority (credentials, host, port), path, and whatever follows (query, fragment). */
const URL_PARTS = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(.*)$/i;
/** the host an authority names, as a browser reads it: after any credentials, before any port */
const hostOf = (authority: string) => authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "").toLowerCase();

/** What's wrong with a link to a real brand's host (revision 3), or null: https, that host exactly, a generic page, nothing more. */
function realLinkProblem(raw: string, real: RealBrand): string | null {
  const [, scheme = "", authority = "", path = "", rest = ""] = URL_PARTS.exec(raw) ?? [];
  if (scheme.toLowerCase() !== "https") return `${raw}: a link to ${real.domain} is https`;
  if (/[@:]/.test(authority) || rest) return `${raw}: no credentials, port, query or fragment on ${real.domain}`;
  if (authority.toLowerCase() !== real.domain) return `${raw}: a link to ${real.name} is on ${real.domain} exactly`;
  if (!REAL_LINK_PATHS.includes(path || "/")) return `${raw}: a link to ${real.domain} opens a generic page (${REAL_LINK_PATHS.join(", ")})`;
  return null;
}

/** One link's problem in mail from `brand` (a brand id, or none for people and spam), or null. */
function linkProblem(raw: string, brand: string | undefined): string | null {
  // a backslash reads as a slash in a browser: "https://x.example\@github.com" would go to github.com
  if (/\\/.test(raw)) return `${raw}: a backslash in a link`;
  const parts = URL_PARTS.exec(raw);
  const host = parts ? hostOf(parts[2]!) : "";
  // "https:///github.com/" names no host here, but a browser opens github.com
  if (!host) return `${raw}: a link names its host`;
  if (host.endsWith(".example")) return null;
  const real = brand ? REAL_BRANDS[brand] : undefined;
  if (real && host === real.domain) return realLinkProblem(raw, real);
  const owner = realBrandOn(host);
  return owner ? `link to ${host}: only ${REAL_BRANDS[owner]!.name}'s own mail links there` : `link to ${host}: links go to .example hosts only`;
}

/** the reserved second-level names (RFC 2606) a written address may use besides `.example` */
const RESERVED = ["example.com", "example.org", "example.net"];
const ADDRESS = /[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})/gi;
/** Every address written in text (a signature, a forward's headers, a mailto:) that isn't webmail or reserved: no one writes to a real company. */
export function addressProblems(text: string): string[] {
  return [...text.matchAll(ADDRESS)].filter((m) => !inertDomain(m[1]!.toLowerCase()) && !RESERVED.includes(m[1]!.toLowerCase())).map((m) => `address ${m[0]}: written addresses are webmail or .example`);
}

/** a link as the reader makes one of plain text (apps/web's mail-body URL_RE): the whole run, a trailing "." or "?" too */
const TEXT_URL = /\bhttps?:\/\/[^\s<>"')]+/gi;
/** Every link and address in plain text (a subject, a body, an HTML text node) that may not be there, as problems. */
export function textLinkProblems(text: string, brand?: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(TEXT_URL)) {
    const p = linkProblem(m[0], brand);
    if (p) out.push(p);
  }
  return [...out, ...addressProblems(text)];
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", period: ".", colon: ":", sol: "/", bsol: "\\", commat: "@", num: "#", quest: "?", lpar: "(", rpar: ")" };
/** HTML character references as a browser decodes them (numeric, and the named ones a URL could hide behind) */
const decodeEntities = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (whole, hex?: string, dec?: string, name?: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (NAMED[name!.toLowerCase()] ?? whole),
  );
/** CSS escapes as a browser decodes them ("\2e" is ".") */
const decodeCss = (s: string) => s.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, hex?: string, char?: string) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : char!));

const RESOURCE_HOST = /(?:[a-z][a-z0-9+.-]*:)?\/\/([^/\s"'()<>?#]*)/gi;
const TAG = /<([a-z][a-z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
/**
 * Every link or resource in HTML that may not be there (revision 3), read as a browser reads it (character references
 * and CSS escapes decoded): an anchor's `href` is a link (the policy above), a `mailto:` there an address, and a URL in
 * the text a link too; anything else that names a host (src, srcset, a style's url(), any other attribute, a style or
 * script block) loads by itself, so it is on `.example` only.
 */
export function htmlLinkProblems(html: string, brand?: string): string[] {
  const out: string[] = [];
  const resource = (where: string, value: string) => {
    for (const m of decodeCss(value).matchAll(RESOURCE_HOST)) {
      const host = hostOf(m[1]!);
      if (!host.endsWith(".example")) out.push(`${where} loads ${host || m[0]}: only .example hosts load`);
    }
    out.push(...addressProblems(value));
  };
  const blocks = /<(style|script)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  for (const m of html.matchAll(blocks)) resource(`a <${m[1]!.toLowerCase()}> block`, m[2]!);
  const rest = html.replace(blocks, " ");
  for (const t of rest.matchAll(TAG)) {
    const tag = t[1]!.toLowerCase();
    for (const a of t[2]!.matchAll(ATTR)) {
      const name = a[1]!.toLowerCase();
      const value = decodeEntities(a[2] ?? a[3] ?? a[4] ?? "").trim();
      if (tag === "a" && name === "href") {
        const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1]?.toLowerCase();
        if (scheme === "http" || scheme === "https") {
          const p = linkProblem(value, brand);
          if (p) out.push(p);
        } else if (scheme === "mailto") out.push(...addressProblems(value));
        else if (scheme) out.push(`a link to ${scheme}: links are http(s) or mailto`);
        else resource(`href on <a>`, value);
      } else resource(`${name} on <${tag}>`, value);
    }
  }
  out.push(...textLinkProblems(decodeEntities(rest.replace(TAG, " ")), brand));
  return out;
}

/** A message's links and resources, text and HTML, by the policy above. */
export function linkProblems(text: string, html: string | null | undefined, brand?: string): string[] {
  return [...textLinkProblems(text, brand), ...(html ? htmlLinkProblems(html, brand) : [])];
}

const WEEKDAYS_EN = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKDAYS_ES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS_EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const EN_A = new RegExp(`\\b(${WEEKDAYS_EN.join("|")}),? (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTHS_EN.join("|")})\\b`, "gi");
const EN_B = new RegExp(`\\b(${WEEKDAYS_EN.join("|")}),? (${MONTHS_EN.join("|")}) (\\d{1,2})(?:st|nd|rd|th)?\\b`, "gi");
const ES_A = new RegExp(`(?<![\\p{L}])(${WEEKDAYS_ES.join("|")}),? (\\d{1,2}) de (${MONTHS_ES.join("|")})(?![\\p{L}])`, "giu");

/**
 * "Thursday 6 November" must be a Thursday: the year is the one that puts the date nearest the message's own (within
 * about six months either side). Returns each named day that is wrong.
 */
export function wrongWeekdays(text: string, sent: number): string[] {
  const out: string[] = [];
  const test = (weekday: number, day: number, month: number, said: string) => {
    const year = new Date(sent).getUTCFullYear();
    const candidates = [year - 1, year, year + 1].map((y) => Date.UTC(y, month, day, 12));
    const best = candidates.reduce((a, b) => (Math.abs(b - sent) < Math.abs(a - sent) ? b : a));
    if (new Date(best).getUTCDate() !== day) return; // 31 February: not a date at all
    if (new Date(best).getUTCDay() !== weekday) out.push(`"${said}" is a ${WEEKDAYS_EN[new Date(best).getUTCDay()]} (${new Date(best).toISOString().slice(0, 10)})`);
  };
  for (const m of text.matchAll(EN_A)) test(WEEKDAYS_EN.indexOf(m[1]!.toLowerCase()), Number(m[2]), MONTHS_EN.indexOf(m[3]!.toLowerCase()), m[0]);
  for (const m of text.matchAll(EN_B)) test(WEEKDAYS_EN.indexOf(m[1]!.toLowerCase()), Number(m[3]), MONTHS_EN.indexOf(m[2]!.toLowerCase()), m[0]);
  for (const m of text.matchAll(ES_A)) test(WEEKDAYS_ES.indexOf(m[1]!.toLowerCase()), Number(m[2]), MONTHS_ES.indexOf(m[3]!.toLowerCase()), m[0]);
  return out;
}

/** minutes east of UTC an ISO date says, or null */
function offsetOf(iso: string): number | null {
  if (iso.endsWith("Z")) return 0;
  const m = /([+-])(\d{2}):(\d{2})$/.exec(iso);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null;
}
/** minutes east of UTC in `zone` at `utc`, or null for a zone this runtime doesn't know */
export function zoneOffset(utc: number, zone: string): number | null {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(utc);
    const n = (t: string) => Number(p.find((x) => x.type === t)!.value);
    return Math.round((Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute")) - Math.floor(utc / 60_000) * 60_000) / 60_000);
  } catch {
    return null;
  }
}
const formatOffset = (min: number) => `${min < 0 ? "-" : "+"}${String(Math.floor(Math.abs(min) / 60)).padStart(2, "0")}:${String(Math.abs(min) % 60).padStart(2, "0")}`;

/** the first real company `s` names, other than those `allowed` (lower case) */
const realName = (s: string, allowed: readonly string[] = []) => {
  const l = s.toLowerCase();
  return REAL_NAMES.filter((n) => !allowed.includes(n)).find((n) => new RegExp(`(^|[^a-z])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(l));
};

function checkPerson(p: Person, where: string, world: World, out: Issue[]) {
  const err = (message: string) => out.push({ level: "error", where, message });
  if (!ID.test(p.id)) err(`id "${p.id}" isn't kebab-case`);
  if (!EMAIL.test(p.email)) err(`address "${p.email}" isn't a lower-case address`);
  const domain = p.email.split("@")[1] ?? "";
  if (!inertDomain(domain)) err(`address "${p.email}": outside webmail (${WEBMAIL.join(", ")}) every domain ends in .example`);
  // plan 329 (Codex code review): a real company's name is its own brand's alone, never a sender's display name
  const r = realName(p.name);
  if (r) err(`"${r}" is a real company: a person's name is invented`);
  if (p.lang !== "en" && p.lang !== "es") err(`lang "${p.lang}"`);
  if (!p.timezone.includes("/") && p.timezone !== "UTC") err(`timezone "${p.timezone}" isn't an IANA zone`);
  for (const a of p.accounts ?? []) if (!world.accounts.some((x) => x.key === a)) err(`account "${a}" doesn't exist`);
  if (p.org && !world.orgs.some((o) => o.id === p.org)) err(`org "${p.org}" doesn't exist`);
  if (!p.style || !p.style.register || !p.style.quoting) err("no style card");
  if (p.accounts?.some((a) => world.accounts.find((x) => x.key === a)?.lang === "en") && SPANISH_CHARS.test(p.name)) err(`"${p.name}" writes to an English account: no Spanish accents in the name (plan 289)`);
}

export function validateWorld(world: World): Issue[] {
  const out: Issue[] = [];
  const err = (where: string, message: string) => out.push({ level: "error", where, message });
  if (Number.isNaN(Date.parse(world.anchor))) err("anchor", "not a date");
  if (!world.owner?.bio) err("owner", "no bio");
  // the accounts are created first when the mailbox is seeded: one that can't be is caught here, before any write
  const keys = new Set<string>();
  for (const a of world.accounts ?? []) {
    const where = `accounts/${a.key}`;
    if (keys.has(a.key)) err(where, "twice");
    keys.add(a.key);
    if (a.kind !== "gmail" && a.kind !== "imap") err(where, `kind "${a.kind}"`);
    if (a.lang !== "en" && a.lang !== "es") err(where, `lang "${a.lang}"`);
    if (!EMAIL.test(a.email ?? "")) err(where, `address "${a.email}"`);
    else if (!inertDomain(a.email.split("@")[1]!)) err(where, `address "${a.email}": the demo's own addresses are webmail or .example`);
    if (!a.displayName || !a.ownerName || !a.color) err(where, "needs displayName, ownerName and color");
    else if (realName(a.ownerName)) err(where, `owner name "${a.ownerName}" names a real company`);
    if (!Array.isArray(a.folders)) err(where, "folders");
  }
  if (!world.accounts?.length) err("accounts", "none");
  if (!world.categories?.length) err("categories", "none");
  for (const lang of ["en", "es"] as const) if (!world.owner?.style?.[lang]) err("owner", `no ${lang} style card`);
  const ids = new Set<string>();
  const emails = new Set(world.accounts.map((a) => a.email));
  for (const p of world.people) {
    if (ids.has(p.id)) err(`people/${p.id}`, "duplicate id");
    ids.add(p.id);
    if (emails.has(p.email)) err(`people/${p.id}`, `duplicate address ${p.email}`);
    emails.add(p.email);
    checkPerson(p, `people/${p.id}`, world, out);
  }
  const orgIds = new Set<string>();
  for (const o of world.orgs) {
    if (orgIds.has(o.id)) err(`orgs/${o.id}`, "duplicate id");
    orgIds.add(o.id);
    const r = realName(o.name) ?? realName(o.domain.replace(/\.[a-z]+$/, ""));
    if (r) err(`orgs/${o.id}`, `"${r}" is a real company`);
    if (!o.domain.endsWith(".example")) err(`orgs/${o.id}`, `domain ${o.domain} doesn't end in .example`);
  }
  const brandIds = new Set<string>();
  for (const b of world.brands) {
    if (brandIds.has(b.id)) err(`brands/${b.id}`, "duplicate id");
    brandIds.add(b.id);
    const real = REAL_BRANDS[b.id];
    if (real) {
      // plan 329: a listed brand is itself, exactly: its name, its host, its sender, and no other company's name
      if (b.name !== real.name) err(`brands/${b.id}`, `is ${real.name}, not "${b.name}"`);
      if (b.domain !== real.domain || b.fromEmail !== real.sender) err(`brands/${b.id}`, `${real.name} writes from ${real.sender} on ${real.domain}`);
      const other = realName(b.fromName, [real.name.toLowerCase()]);
      if (other) err(`brands/${b.id}`, `"${other}" is another real company`);
      if (b.listId && !b.listId.endsWith(".example")) err(`brands/${b.id}`, `list id ${b.listId} is on .example`);
    } else {
      const r = realName(b.name) ?? realName(b.fromName) ?? realName(b.domain.replace(/\.[a-z]+$/, "")) ?? realName(b.fromEmail.split("@")[1]!.replace(/\.[a-z]+$/, ""));
      if (r) err(`brands/${b.id}`, `"${r}" is a real company`);
      if (!b.domain.endsWith(".example")) err(`brands/${b.id}`, `domain ${b.domain} doesn't end in .example`);
    }
    if (!b.fromEmail.endsWith(`@${b.domain}`) && !b.fromEmail.endsWith(`.${b.domain}`)) err(`brands/${b.id}`, `sender ${b.fromEmail} isn't on ${b.domain}`);
    for (const a of b.accounts) {
      const acc = world.accounts.find((x) => x.key === a);
      if (!acc) err(`brands/${b.id}`, `account "${a}" doesn't exist`);
      else if (acc.lang !== b.lang) err(`brands/${b.id}`, `writes ${b.lang} to ${a}, a ${acc.lang} account`);
    }
  }
  for (const s of world.storylines) {
    for (const p of s.people) if (!ids.has(p)) err(`storylines/${s.id}`, `person "${p}" doesn't exist`);
    if (!world.accounts.some((a) => a.key === s.account)) err(`storylines/${s.id}`, `account "${s.account}"`);
  }
  for (let i = 1; i < world.timeline.length; i++) if (world.timeline[i]!.date < world.timeline[i - 1]!.date) err(`timeline/${i}`, "out of order");
  return out;
}

function checkMessage(m: MessageRecord, i: number, t: ThreadRecord, known: Map<string, Person>, world: World, out: Issue[]) {
  const where = `${t.id}/message ${i + 1}`;
  const err = (message: string) => out.push({ level: "error", where, message });
  const warn = (message: string) => out.push({ level: "warn", where, message });
  const party = (id: string) => id === "me" || known.has(id) || (id === "list" && Boolean(t.listId));
  if (!party(m.from)) err(`from "${m.from}" isn't a person`);
  for (const id of [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])]) if (!party(id)) err(`recipient "${id}" isn't a person`);
  if (!m.to.length) err("no To");
  const recipients = [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])];
  if (m.from !== "me" && !recipients.includes("me") && !recipients.includes("list")) err("the owner neither sent nor received it (on a list, address it to \"list\")");
  if (!OFFSET_ISO.test(m.date) || Number.isNaN(Date.parse(m.date))) err(`date "${m.date}" isn't ISO with an offset`);
  if (Date.parse(m.date) > Date.parse(world.anchor)) err(`dated after the anchor (${world.anchor})`);
  // a person's mail carries their zone's offset on that day (London is +00:00 in winter); a warning, people travel
  const zone = m.from === "me" ? undefined : known.get(m.from)?.timezone; // he travels (Christmas in Guadalajara): not checked
  const said = offsetOf(m.date);
  if (zone && said !== null && OFFSET_ISO.test(m.date)) {
    const want = zoneOffset(Date.parse(m.date), zone);
    if (want !== null && want !== said) warn(`offset ${m.date.slice(-6)} isn't ${zone}'s on that day (${formatOffset(want)})`);
  }
  if (typeof m.read !== "boolean") err("read is missing");
  const text = m.text ?? "";
  if (!text.trim()) err("empty text");
  if (/^>/m.test(text) || /\bwrote:\s*$/m.test(text) || /\bescribió:\s*$/m.test(text) || /-{3,}\s*(Forwarded|Mensaje reenviado)/i.test(text)) err("contains quoted history or a forwarded block: the loader adds those");
  const lower = text.toLowerCase();
  for (const tell of MODEL_TELLS) if (lower.includes(tell)) err(`model tell: "${tell}"`);
  const dashes = (text.match(/—/g) ?? []).length;
  if (dashes > 1) warn(`${dashes} em dashes`);
  const lang = world.accounts.find((a) => a.key === t.account)?.lang;
  if (lang === "en" && SPANISH_CHARS.test(text + (m.subject ?? ""))) err("Spanish letters on an English account (plan 289)");
  const reads = readsAs(text);
  if (lang && reads && reads !== lang) err(`reads as ${reads} on a ${lang} account`);
  // plan 329: the listed brands are part of his world (Calendly links, an Airbnb review); any other name is a warning
  const r = realName(text, REAL_BRAND_NAMES);
  if (r) warn(`mentions "${r}", a real company`);
  // a person's mail links only to .example: no one writes as a listed brand
  for (const p of textLinkProblems(text)) err(p);
  for (const w of wrongWeekdays(text, Date.parse(m.date))) err(`weekday and date disagree: ${w}`);
  for (const a of m.attachments ?? []) if (!a.filename || !a.mime || !(a.size > 0)) err("an attachment needs filename, mime, size");
}

export function validateThreads(world: World, threads: ThreadRecord[], seeds: Seed[] = [], lists?: MailingList[]): Issue[] {
  const out: Issue[] = [];
  const err = (where: string, message: string) => out.push({ level: "error", where, message });
  const people = new Map(world.people.map((p) => [p.id, p]));
  const seedOf = new Map(seeds.map((s) => [s.id, s]));
  const threadIds = new Set<string>();
  const oneOff = new Map<string, string>();
  for (const l of lists ?? []) {
    if (realName(l.name)) err(`lists/${l.id}`, `"${l.name}" names a real company`);
    if (!inertDomain(l.address.split("@")[1] ?? "")) err(`lists/${l.id}`, `address ${l.address} isn't on .example`);
  }
  for (const t of threads) {
    const where = t.id ?? "?";
    if (threadIds.has(t.id)) err(where, "duplicate thread id");
    threadIds.add(t.id);
    const account = world.accounts.find((a) => a.key === t.account);
    if (!account) {
      err(where, `account "${t.account}"`);
      continue;
    }
    if (t.lang !== account.lang) err(where, `lang ${t.lang} on a ${account.lang} account`);
    if (!t.subject?.trim()) err(where, "no subject");
    if (account.lang === "en" && SPANISH_CHARS.test(t.subject)) err(where, "Spanish letters in the subject of an English account");
    if (t.folder && !account.folders.some((f) => f.key === t.folder && f.selectable)) err(where, `folder "${t.folder}" isn't one of ${t.account}'s`);
    if (t.storyline && !world.storylines.some((s) => s.id === t.storyline)) err(where, `storyline "${t.storyline}" doesn't exist`);
    if (t.listId && lists && !lists.some((l) => l.listId === t.listId && l.account === t.account)) err(where, `listId "${t.listId}" isn't one of ${t.account}'s lists in lists.json`);
    if (!t.tags?.length) err(where, "no tags");
    if (!t.state || typeof t.state.inbox !== "boolean") err(where, "no state.inbox");
    const known = new Map(people);
    for (const p of t.people ?? []) {
      if (people.has(p.id)) err(where, `one-off person "${p.id}" shadows a world person`);
      const prior = oneOff.get(p.id);
      if (prior && prior !== t.id) err(where, `one-off person "${p.id}" is also defined in ${prior}`);
      oneOff.set(p.id, t.id);
      known.set(p.id, p);
      checkPerson({ ...p, accounts: p.accounts ?? [t.account] }, `${where}/people/${p.id}`, world, out);
    }
    if (!t.messages?.length) {
      err(where, "no messages");
      continue;
    }
    t.messages.forEach((m, i) => checkMessage(m, i, t, known, world, out));
    for (let i = 1; i < t.messages.length; i++) if (Date.parse(t.messages[i]!.date) <= Date.parse(t.messages[i - 1]!.date)) err(`${where}/message ${i + 1}`, "not after the message before it");
    if (!t.truth || typeof t.truth.summary !== "string" || !Array.isArray(t.truth.ownerOwes) || !Array.isArray(t.truth.facts)) err(where, "truth is incomplete");
    const seed = seedOf.get(t.id);
    if (seed) checkSeed(seed, t, out);
    else if (seeds.length) err(where, "no seed has this id");
  }
  for (const s of seeds) if (!threadIds.has(s.id)) err(s.id, "seed not written");
  return out;
}

const BUILTINS = new Set(["date", "time", "weekday", "month", "year", "first"]);
const ZONE = /^[A-Z][A-Za-z_]+\/[A-Za-z_]+$|^UTC$/;

/** The machine mail's templates and the spam: links on .example only, slots defined, schedules a loader can expand. */
export function validateBulk(world: World, bulk: BulkSource[], spam: SpamSource[]): Issue[] {
  const out: Issue[] = [];
  const err = (where: string, message: string) => out.push({ level: "error", where, message });
  const warn = (where: string, message: string) => out.push({ level: "warn", where, message });
  const seen = new Set<string>();
  for (const b of bulk) {
    const where = `bulk/${b.brand}/${b.account}`;
    const brand = world.brands.find((x) => x.id === b.brand);
    if (!brand) {
      err(where, "no such brand in world.json");
      continue;
    }
    if (seen.has(where)) err(where, "twice");
    seen.add(where);
    if (!brand.accounts.includes(b.account)) err(where, `${b.brand} doesn't write to ${b.account}`);
    const s = b.schedule;
    if (!s || !["daily", "weekdays", "weekly", "fortnightly", "monthly", "random"].includes(s.every)) err(where, "schedule.every");
    else if (!ZONE.test(s.zone ?? "")) err(where, `schedule.zone "${s.zone}"`);
    else if (s.at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.at)) err(where, `schedule.at "${s.at}"`);
    else if (zoneOffset(0, s.zone) === null) err(where, `schedule.zone "${s.zone}" isn't a zone this runtime knows`);
    else if ((s.every === "weekly" || s.every === "fortnightly") && s.day !== undefined && !(s.day >= 0 && s.day <= 6)) err(where, `schedule.day ${s.day}`);
    else if (s.every === "monthly" && (s.nth ? !(s.nth[0] >= 1 && s.nth[0] <= 5 && s.nth[1] >= 0 && s.nth[1] <= 6) : s.day !== undefined && !(s.day >= 1 && s.day <= 31))) err(where, "schedule.day or nth");
    else if ((s.from && Number.isNaN(Date.parse(s.from))) || (s.to && Number.isNaN(Date.parse(s.to)))) err(where, "schedule.from or to");
    // where, the subject and text, the HTML: links are checked as plain text in the first, as HTML in the second
    const texts: [string, string, string][] = [];
    if (brand.kind === "newsletter") {
      const need = s?.every === "daily" || s?.every === "weekdays" ? 15 : s?.every === "weekly" || s?.every === "fortnightly" ? 6 : 3;
      if ((b.issues?.length ?? 0) < need) err(where, `${b.issues?.length ?? 0} issues, a ${s?.every} newsletter needs ${need}`);
      b.issues?.forEach((x, i) => texts.push([`${where}/issue ${i + 1}`, `${x.subject}\n${x.text}`, x.html ?? ""]));
    } else if (!b.templates?.length) err(where, "no templates");
    b.templates?.forEach((t, i) => {
      const all = `${t.subject}\n${t.text}\n${t.html ?? ""}`;
      texts.push([`${where}/template ${i + 1}`, `${t.subject}\n${t.text}`, t.html ?? ""]);
      for (const m of all.matchAll(/\{(\w+)\}/g)) if (!BUILTINS.has(m[1]!) && !t.slots?.[m[1]!]) err(`${where}/template ${i + 1}`, `{${m[1]}} has no slot`);
    });
    for (const [w, text, html] of texts) {
      for (const p of linkProblems(text, html, brand.id)) err(w, p);
      if (/<script/i.test(html)) err(w, "a script");
      const lang = brand.lang;
      if (lang === "en" && SPANISH_CHARS.test(`${text}\n${html}`.replace(/<[^>]+>/g, ""))) err(w, "Spanish letters on an English account");
      const lower = `${text}\n${html}`.toLowerCase();
      for (const tell of MODEL_TELLS) if (lower.includes(tell)) warn(w, `model tell: "${tell}"`);
    }
  }
  for (const b of world.brands) for (const a of b.accounts) if (!seen.has(`bulk/${b.id}/${a}`)) warn(`brands/${b.id}`, `no bulk source for ${a} yet`);
  spam.forEach((s, i) => {
    const where = `spam/${i + 1}`;
    if (!world.accounts.some((a) => a.key === s.account)) err(where, `account "${s.account}"`);
    const domain = s.fromEmail.split("@")[1] ?? "";
    if (!domain.endsWith(".example")) err(where, `sender ${s.fromEmail}: spam comes from .example domains`);
    const r = realName(s.fromName);
    if (r) err(where, `"${r}" is a real company: spam imitates invented ones`);
    for (const p of linkProblems(s.text, s.html)) err(where, p);
    if (!(s.daysAgo >= 0 && s.daysAgo <= 730)) err(where, "daysAgo");
  });
  return out;
}

/** What a brief fixes that code can hold the writer to. */
function checkSeed(s: Seed, t: ThreadRecord, out: Issue[]) {
  const err = (message: string) => out.push({ level: "error", where: t.id, message });
  if (t.account !== s.account) err(`account ${t.account}, the seed says ${s.account}`);
  const n = t.messages.length;
  if (n < s.messages[0] || n > s.messages[1]) err(`${n} messages, the seed says ${s.messages[0]}–${s.messages[1]}`);
  const [from, to] = [Date.parse(s.window[0]), Date.parse(s.window[1]) + 86_400_000];
  t.messages.forEach((m, i) => {
    const d = Date.parse(m.date);
    if (d < from || d >= to) err(`message ${i + 1} (${m.date}) is outside the seed's window ${s.window[0]}–${s.window[1]}`);
  });
  if (t.state.inbox !== s.inbox) err(`inbox ${t.state.inbox}, the seed says ${s.inbox}`);
  if (Boolean(t.state.trash) !== Boolean(s.trash)) err(`trash ${Boolean(t.state.trash)}, the seed says ${Boolean(s.trash)}`);
  const first = t.messages[0]!;
  const last = t.messages.at(-1)!;
  if (s.firstFrom === "me" && first.from !== "me") err("the seed says the owner sends the first message");
  if (s.firstFrom === "them" && first.from === "me") err("the seed says someone else sends the first message");
  if (s.lastFrom === "me" && last.from !== "me") err("the seed says the owner sends the last message");
  if (s.lastFrom === "them" && last.from === "me") err("the seed says someone else sends the last message");
  if (s.list && !t.listId) err(`the seed is a discussion on the "${s.list}" list: set listId`);
  const cut = s.unreadFrom ? Date.parse(s.unreadFrom) : Infinity;
  t.messages.forEach((m, i) => {
    if (m.from === "me") return;
    const want = Date.parse(m.date) < cut;
    if (m.read !== want) err(`message ${i + 1} should be ${want ? "read" : "unread"} (${s.unreadFrom ? `unreadFrom ${s.unreadFrom}` : "the seed has no unreadFrom: all read"})`);
  });
  for (const p of s.people) if (!t.messages.some((m) => m.from === p || m.to.includes(p) || m.cc?.includes(p))) err(`seed person "${p}" isn't in the thread`);
}
