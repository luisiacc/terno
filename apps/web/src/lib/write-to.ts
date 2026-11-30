import { formatAddressList } from "@terno/core";
import { composeLanding, type ComposeLanding } from "./compose";
import type { MenuLink } from "./menu-link";

/**
 * A new draft to an address a mail links to, from the account given (the message's), with the subject the link gives:
 * the menu's New message to (plan 284) and a click on the link (plan 311) alike. The link's body, cc and bcc aren't used.
 */
export function writeTo(link: Extract<MenuLink, { kind: "mail" }>, accountId: number | undefined): Promise<ComposeLanding> {
  return composeLanding("new", null, 0, () => ({ toText: formatAddressList([{ name: "", email: link.to }]), ...(link.subject ? { subject: link.subject } : {}) }), accountId);
}
