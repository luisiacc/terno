import { parse } from "tldts";

/**
 * A sender's site (plan 22's icons read it) and the guard against senders named like a security desk (plan 204). Moved
 * here from the backend for plan 412: the newsletter fact (`people.ts`) applies the guard where both stores compute it.
 */

/** A sender's host: lowercased, trailing dot dropped, IDN as punycode; null for what isn't a public hostname. */
export function senderHost(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 0) return null;
  let host = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253 || /[\s/\\?#@:[\]%]/.test(host)) return null;
  try {
    host = new URL(`https://${host}/`).hostname;
  } catch {
    return null;
  }
  if (!host.includes(".") || /^[\d.]+$/.test(host)) return null;
  return host;
}

/** eTLD+1 of a host, or null when the host is a bare suffix, an IP or not under an ICANN suffix (`.local`, `.test`, `localhost`). */
export function registrableDomain(host: string): string | null {
  const p = parse(host, { allowPrivateDomains: false });
  if (p.isIp || p.isIcann !== true || !p.domain) return null;
  return p.domain;
}

/**
 * Plan 204 (after the fourth panel round): a sender whose own site is named like a bank's security desk, two phishing
 * mails the panel's Today showed as alerts ("security@tririver-fcu-alerts.com", while the real bank writes from
 * tririverfcu.org; "seguridad@bbva-mx-alertas.com.verifica-acceso.info"). What decides is the registrable domain (the
 * Public Suffix List's, as plan 22's icons read it: `accounts.google.com` is google.com, `bbva.com.mx` keeps its
 * `.com.mx`): words joined by a hyphen, one of them a security or account word, in English or Spanish. A bank's real
 * domain is its name ("tririverfcu.org", "bbva.mx"); one made to look like a security desk is the impostor's. Conservative
 * by design: no hyphen, no word, nothing said. Local, and no list to fetch.
 */
const WORDS: ReadonlySet<string> = new Set([
  "alert", "alerts", "secure", "security", "verify", "verification", "login", "signin", "account", "accounts", "support", "update", "updates",
  "seguridad", "verifica", "verificar", "verificacion", "acceso", "cuenta", "cuentas", "alerta", "alertas", "soporte",
  // plan 210 (iteration 4's code review): a helpdesk's and a credential's words too
  "helpdesk", "validate", "validation", "appeal", "appeals", "recovery", "password", "validar", "validacion", "recuperacion", "contrasena",
]);

/** The registrable domain, or, for a name the list doesn't hold (`.test`, `.local`), its last two labels. */
function siteOf(email: string): string | null {
  const host = senderHost(email);
  if (!host) return null;
  return registrableDomain(host) ?? host.split(".").slice(-2).join(".");
}

export function suspiciousSender(email: string): boolean {
  // exact and cheap (plan 412: it runs at ingest): the site's name is part of the host, so an ASCII host with no hyphen
  // (nothing punycode could give one) has none, with no parse of the suffix list
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (!domain.includes("-") && !/[^ -~]/.test(domain)) return false;
  const site = siteOf(email);
  // the site's own name, its suffix left out ("tririver-fcu-alerts" of tririver-fcu-alerts.com)
  const name = site?.split(".")[0] ?? "";
  if (!name.includes("-")) return false;
  return name.split("-").some((w) => WORDS.has(w));
}

/**
 * Plan 210 (iteration 4's code review): a site named like the reader's own organization's with a word joined by a hyphen
 * isn't theirs: the panel's "it-helpdesk@lumora-io.co" to priya@lumora.io, while Lumora writes from lumora.io. `own` is the
 * reader's accounts' addresses; their site's name, four letters or more, is one of the sender's hyphenated words, and the
 * sites differ. Like `suspiciousSender`, the caller trusts whoever the user has written to.
 */
export function impersonates(email: string, own: readonly string[]): boolean {
  const site = siteOf(email);
  const name = site?.split(".")[0] ?? "";
  if (!site || !name.includes("-")) return false;
  const words = name.split("-");
  return own.some((mine) => {
    const theirs = siteOf(mine);
    const label = theirs?.split(".")[0] ?? "";
    return !!theirs && theirs !== site && label.length >= 4 && words.includes(label);
  });
}
