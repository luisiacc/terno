import { identitiesIn, ownAddresses } from "@terno/client/compose-fields";
import { isValidEmail, type Account, type CalendarGuest, type ThreadDetail } from "@terno/core";

export function senderGuest(detail: ThreadDetail, messageId: number, accounts: string[], scope?: readonly number[]): CalendarGuest | null {
  const source = detail.messages.find((m) => m.id === messageId);
  if (!source || scope?.includes(source.accountId) === false) return null;
  const email = source.from.email.trim().toLowerCase();
  if (email.length > 320 || !isValidEmail(email) || identitiesIn(detail, accounts)(email)) return null;
  const name = source.from.name.trim();
  return { email, name: name && name.length <= 200 ? name : null };
}

/** Who a mail to the guests goes to: each once, never the user's own addresses, those an account sends as included. */
export function guestAddresses(guests: readonly CalendarGuest[], accounts: readonly Account[]) {
  const seen = new Set(ownAddresses(accounts).map((a) => a.toLowerCase()));
  return guests.flatMap((guest) => {
    const email = guest.email.trim().toLowerCase();
    if (!isValidEmail(email) || seen.has(email)) return [];
    seen.add(email);
    return [{ email, name: guest.name ?? "" }];
  });
}
