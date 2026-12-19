import type { ImapForm } from "@terno/mail/imap-form";
import { serversFor } from "@terno/mail/mail-servers";

/** what's missing before Connect can go, by its catalog key (null: it can) */
export function missing(form: ImapForm): "mobile.imap.needEmail" | "mobile.imap.needPassword" | "mobile.imap.needServers" | null {
  if (!serversFor(form.email)) return "mobile.imap.needEmail";
  if (!form.password) return "mobile.imap.needPassword";
  const { imap, smtp } = form.servers;
  if (!imap.host.trim() || !smtp.host.trim() || !validPort(imap.port) || !validPort(smtp.port)) return "mobile.imap.needServers";
  return null;
}

const validPort = (port: number) => Number.isInteger(port) && port >= 1 && port <= 65535;
