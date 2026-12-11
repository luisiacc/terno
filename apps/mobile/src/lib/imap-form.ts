import { imapImplicitTls, serversFor, smtpImplicitTls, type MailServers, type ServerGuess } from "@terno/mail/mail-servers";

/**
 * Plan 387: the phone's IMAP form as data (`ui/imap-account-form` draws it). Typing the address fills the servers from
 * the list in the app, all but the ones the person edited; a known provider's servers stay folded under one row, a guess is
 * shown to check. Nothing here reaches the network: the servers come from `mail-servers`.
 */
export interface ImapForm {
  email: string;
  name: string;
  password: string;
  servers: MailServers;
  /** the sign-in name, when it isn't the address (empty: the address) */
  user: string;
  /** the server fields the person edited: the address no longer refills those, and refills the rest (Codex code review 1:
   * a port edited for one domain never keeps the old hosts when the address moves to another) */
  edited: readonly ServerField[];
  /** the servers are open for checking (a guess opens them; a known provider's open on request) */
  open: boolean;
}

export const EMPTY_SERVERS: MailServers = { imap: { host: "", port: 993 }, smtp: { host: "", port: 465 } };

export const EMPTY_IMAP_FORM: ImapForm = { email: "", name: "", password: "", servers: EMPTY_SERVERS, user: "", edited: [], open: false };

export function withEmail(form: ImapForm, email: string): ImapForm {
  const guess = serversFor(email);
  const fill = guess?.servers ?? EMPTY_SERVERS;
  const kept = (field: ServerField) => form.edited.includes(field);
  const { imap, smtp } = form.servers;
  const servers: MailServers = {
    imap: { host: kept("imapHost") ? imap.host : fill.imap.host, port: kept("imapPort") ? imap.port : fill.imap.port },
    smtp: { host: kept("smtpHost") ? smtp.host : fill.smtp.host, port: kept("smtpPort") ? smtp.port : fill.smtp.port },
  };
  return { ...form, email, servers, open: form.open && guess !== null };
}

/** the person changed a server field (or the sign-in name) */
export const edited = (form: ImapForm): boolean => form.edited.length > 0;

export type ServerField = "imapHost" | "imapPort" | "smtpHost" | "smtpPort" | "user";

export function withServer(form: ImapForm, field: ServerField, text: string): ImapForm {
  const port = (t: string) => Number(t.replace(/\D/g, "").slice(0, 5)) || 0;
  const { imap, smtp } = form.servers;
  const servers =
    field === "imapHost" ? { imap: { ...imap, host: text }, smtp }
      : field === "imapPort" ? { imap: { ...imap, port: port(text) }, smtp }
        : field === "smtpHost" ? { imap, smtp: { ...smtp, host: text } }
          : field === "smtpPort" ? { imap, smtp: { ...smtp, port: port(text) } }
            : form.servers;
  const marked = form.edited.includes(field) ? form.edited : [...form.edited, field];
  return field === "user" ? { ...form, user: text, edited: marked } : { ...form, servers, edited: marked };
}

/** what the form says under the address: a way in that suits it better, the app password it needs, or nothing */
export type ImapAdvice =
  | { kind: "signIn"; method: "google" | "microsoft"; domain: string }
  | { kind: "bridge" }
  | { kind: "appPassword"; provider: string; url: string }
  | null;

/**
 * `signIns`: the sign-ins this build can do (`connectChoice`'s providers), none when signing in again (that keeps the
 * account's id: a sign-in would add another, Astra's review 2); a sign-in it can't do falls to the app password (review 4)
 */
export function adviceFor(guess: ServerGuess | null, signIns: readonly ("google" | "microsoft")[]): ImapAdvice {
  if (!guess) return null;
  if (guess.signIn && signIns.includes(guess.signIn)) return { kind: "signIn", method: guess.signIn, domain: guess.domain };
  if (guess.bridge) return { kind: "bridge" };
  return guess.appPassword ? { kind: "appPassword", ...guess.appPassword } : null;
}

/** the servers are shown: opened, a guess (to check), or edited */
export const serversShown = (form: ImapForm): boolean => form.open || edited(form) || serversFor(form.email)?.known === false;

/** what's missing before Connect can go, by its catalog key (null: it can) */
export function missing(form: ImapForm): "mobile.imap.needEmail" | "mobile.imap.needPassword" | "mobile.imap.needServers" | null {
  if (!serversFor(form.email)) return "mobile.imap.needEmail";
  if (!form.password) return "mobile.imap.needPassword";
  const { imap, smtp } = form.servers;
  if (!imap.host.trim() || !smtp.host.trim() || !validPort(imap.port) || !validPort(smtp.port)) return "mobile.imap.needServers";
  return null;
}

const validPort = (port: number) => Number.isInteger(port) && port >= 1 && port <= 65535;

/** `accounts.addImap`'s input: TLS from the first byte on 993 and 465, STARTTLS (required) on any other port */
export function addRequest(form: ImapForm) {
  const email = form.email.trim();
  const user = form.user.trim() || email;
  const { imap, smtp } = form.servers;
  return {
    email,
    displayName: form.name.trim() || email,
    password: form.password,
    imap: { host: imap.host.trim(), port: imap.port, secure: imapImplicitTls(imap.port), user },
    smtp: { host: smtp.host.trim(), port: smtp.port, secure: smtpImplicitTls(smtp.port), user },
  };
}
