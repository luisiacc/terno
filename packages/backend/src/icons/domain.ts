/**
 * Plan 22: which site a sender's icon comes from. One registrable domain
 * (eTLD+1, the Public Suffix List's ICANN section) per sender, never the
 * address: `mail.netflix.com` and `info.netflix.com` are both `netflix.com`.
 */
import { registrableDomain, senderHost } from "@terno/core";
import { isFreemail } from "./freemail";

// plan 412: the host and its registrable domain live in core with the sender guard that reads them
export { registrableDomain, senderHost };

/** The registrable domain whose icon an address is shown with; null for freemail (a person, shown by initials) and addresses with no usable domain. */
export function iconDomain(email: string): string | null {
  const host = senderHost(email);
  const domain = host ? registrableDomain(host) : null;
  return domain && !isFreemail(domain) ? domain : null;
}
