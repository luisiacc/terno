// Plan 387: the mail servers an address most likely uses, from its domain alone: a list in the app, never a lookup
// (no autoconfig or DNS: the address would leave the phone for someone other than its own server). Shared by the
// desktop's form and the phone's. A domain not listed gets imap.<domain> and smtp.<domain>, shown for checking.

export interface ServerAddress {
  host: string;
  port: number;
}

export interface MailServers {
  imap: ServerAddress;
  smtp: ServerAddress;
}

/** where the provider makes the app-specific password its IMAP takes (an account password is refused) */
export interface AppPasswordHelp {
  /** the provider's name, as people know it */
  provider: string;
  url: string;
}

export interface ServerGuess {
  domain: string;
  servers: MailServers;
  /** from the list (a guess otherwise: the form shows the servers to check) */
  known: boolean;
  appPassword: AppPasswordHelp | null;
  /** the account connects better another way: Google's sign-in (its IMAP takes only an app password) or Microsoft's (its IMAP takes none) */
  signIn: "google" | "microsoft" | null;
  /** served by a bridge on a computer (Proton Mail Bridge): nothing a phone reaches */
  bridge: boolean;
}

interface Preset {
  servers: MailServers;
  appPassword?: AppPasswordHelp;
  signIn?: "google";
  bridge?: true;
}

const APPLE: AppPasswordHelp = { provider: "Apple", url: "https://support.apple.com/102654" };
const YAHOO: AppPasswordHelp = { provider: "Yahoo", url: "https://login.yahoo.com/account/security" };
const AOL: AppPasswordHelp = { provider: "AOL", url: "https://login.aol.com/account/security" };
const FASTMAIL: AppPasswordHelp = { provider: "Fastmail", url: "https://www.fastmail.help/hc/en-us/articles/360058752854" };
const GOOGLE: AppPasswordHelp = { provider: "Google", url: "https://myaccount.google.com/apppasswords" };

const at = (imap: string, smtp: string, smtpPort: number, imapPort = 993): MailServers => ({ imap: { host: imap, port: imapPort }, smtp: { host: smtp, port: smtpPort } });

const ICLOUD: Preset = { servers: at("imap.mail.me.com", "smtp.mail.me.com", 587), appPassword: APPLE };
const YAHOO_MAIL: Preset = { servers: at("imap.mail.yahoo.com", "smtp.mail.yahoo.com", 465), appPassword: YAHOO };
const FASTMAIL_MAIL: Preset = { servers: at("imap.fastmail.com", "smtp.fastmail.com", 465), appPassword: FASTMAIL };
const GMX: Preset = { servers: at("imap.gmx.com", "mail.gmx.com", 587) };
const GMX_NET: Preset = { servers: at("imap.gmx.net", "mail.gmx.net", 587) };
const MAIL_COM: Preset = { servers: at("imap.mail.com", "smtp.mail.com", 587) };
const PROTON: Preset = { servers: at("127.0.0.1", "127.0.0.1", 1025, 1143), bridge: true };

const PRESETS: Record<string, Preset> = {
  "icloud.com": ICLOUD, "me.com": ICLOUD, "mac.com": ICLOUD,
  "yahoo.com": YAHOO_MAIL, "ymail.com": YAHOO_MAIL, "rocketmail.com": YAHOO_MAIL,
  "aol.com": { servers: at("imap.aol.com", "smtp.aol.com", 465), appPassword: AOL },
  "fastmail.com": FASTMAIL_MAIL, "fastmail.fm": FASTMAIL_MAIL,
  "gmx.com": GMX, "gmx.net": GMX_NET, "gmx.de": GMX_NET,
  "mail.com": MAIL_COM,
  "zoho.com": { servers: at("imap.zoho.com", "smtp.zoho.com", 465) },
  "gmail.com": { servers: at("imap.gmail.com", "smtp.gmail.com", 465), appPassword: GOOGLE, signIn: "google" },
  "googlemail.com": { servers: at("imap.gmail.com", "smtp.gmail.com", 465), appPassword: GOOGLE, signIn: "google" },
  "proton.me": PROTON, "protonmail.com": PROTON, "pm.me": PROTON,
};

/**
 * Outlook.com's own domains and their best-known country versions, listed (a pattern like `live.xx` would claim
 * unrelated domains such as live.fm, Codex review of plan 259 stage 3 #5). One missing only loses the hint.
 */
const MICROSOFT_DOMAINS = new Set([
  "outlook.com", "outlook.es", "outlook.fr", "outlook.de", "outlook.it", "outlook.jp", "outlook.com.ar", "outlook.com.au", "outlook.com.br",
  "hotmail.com", "hotmail.co.uk", "hotmail.fr", "hotmail.de", "hotmail.it", "hotmail.es", "hotmail.com.ar", "hotmail.com.br",
  "live.com", "live.co.uk", "live.fr", "live.de", "live.it", "live.nl", "live.ca", "live.com.mx", "live.com.ar", "live.com.au",
  "msn.com", "windowslive.com",
]);

/** an address's domain, lowercased; null without one */
export function domainOf(email: string): string | null {
  const at = email.trim().lastIndexOf("@");
  const domain = at < 0 ? "" : email.trim().slice(at + 1).toLowerCase();
  return domain && !/\s/.test(domain) ? domain : null;
}

/** plan 259: an address that connects with Microsoft, not IMAP: its domain, else null */
export function microsoftDomain(email: string): string | null {
  const domain = domainOf(email);
  return domain && MICROSOFT_DOMAINS.has(domain) ? domain : null;
}

/** The servers an address most likely uses; null until it has a domain. */
export function serversFor(email: string): ServerGuess | null {
  const domain = domainOf(email);
  if (!domain) return null;
  const preset = PRESETS[domain];
  const microsoft = MICROSOFT_DOMAINS.has(domain);
  return {
    domain,
    servers: preset?.servers ?? at(`imap.${domain}`, `smtp.${domain}`, 465),
    known: preset !== undefined,
    appPassword: preset?.appPassword ?? null,
    signIn: preset?.signIn ?? (microsoft ? "microsoft" : null),
    bridge: preset?.bridge === true,
  };
}

/** TLS from the first byte: IMAP on 993, SMTP on 465; any other port upgrades with STARTTLS (required) */
export const imapImplicitTls = (port: number) => port === 993;
export const smtpImplicitTls = (port: number) => port === 465;
