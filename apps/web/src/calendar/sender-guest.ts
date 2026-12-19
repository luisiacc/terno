import { identitiesIn } from "@terno/client/compose-fields";
import { isValidEmail, type CalendarGuest, type ThreadDetail } from "@terno/core";

export function senderGuest(detail: ThreadDetail, messageId: number, accounts: string[], scope?: readonly number[]): CalendarGuest | null {
  const source = detail.messages.find((m) => m.id === messageId);
  if (!source || scope?.includes(source.accountId) === false) return null;
  const email = source.from.email.trim().toLowerCase();
  if (email.length > 320 || !isValidEmail(email) || identitiesIn(detail, accounts)(email)) return null;
  const name = source.from.name.trim();
  return { email, name: name && name.length <= 200 ? name : null };
}
