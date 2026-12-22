import { formatAddressList, isValidEmail, type Account, type CalendarGuest } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { ExternalLink, Mail } from "@terno/ui/icons";
import { composeLanding } from "~/lib/compose";
import { openLink } from "~/lib/open-link";
import { setSurface } from "~/lib/surface";
import { useApp } from "~/state/app";
import { windowAccounts } from "~/lib/spaces";
import { useThreads } from "~/state/threads";
import { useMailEvent } from "./from-mail";
import { senderGuest } from "./sender-guest";

// Reuse the message already open in Mail. Never fetch a hidden account or invite on conversion.
export function SenderGuest({ messageId, threadId, add }: {
  messageId: number; threadId?: number | null; add(guest: CalendarGuest): void;
}) {
  const pendingThread = useMailEvent((s) => s.source?.messageId === messageId ? s.source.threadId : null);
  const accounts = useApp((s) => s.accounts);
  const id = threadId ?? pendingThread;
  const detail = useThreads((s) => id === null ? undefined : s.details.get(id));
  const guest = detail && senderGuest(detail, messageId, accounts.map((a) => a.email), windowAccounts());
  if (!guest) return null;
  const { email } = guest;
  return <Button type="button" variant="ghost" size="sm" className="max-w-full self-start" data-testid="calendar-add-sender"
    title={email} onClick={() => add(guest)}>
    <Mail /><span className="truncate">{t("calendar.addSender", { email })}</span>
  </Button>;
}

/** Who a mail to the guests goes to: each once, never the user's own addresses. */
export function guestAddresses(guests: readonly CalendarGuest[], accounts: readonly Pick<Account, "email">[]) {
  const seen = new Set(accounts.map((a) => a.email.toLowerCase()));
  return guests.flatMap((guest) => {
    const email = guest.email.trim().toLowerCase();
    if (!isValidEmail(email) || seen.has(email)) return [];
    seen.add(email);
    return [{ email, name: guest.name ?? "" }];
  });
}

/** A new mail to them in Mail, from the event's account; `details` goes in its body. */
export function emailGuests(accountId: number, subject: string, to: ReturnType<typeof guestAddresses>, details?: string) {
  setSurface("mail");
  void composeLanding("new", null, 0, () => ({ subject, ...(details && { bodyText: details }), toText: formatAddressList(to) }), accountId, { strictFrom: true });
}

export function DocumentLinks({ notes }: { notes: string }) {
  const urls = new Set<string>();
  for (const match of notes.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const value = match[0].replace(/[.,;:!?\])]+$/, "");
    if (!URL.canParse(value)) continue;
    const url = new URL(value);
    if (url.username || url.password) continue;
    urls.add(url.href);
  }
  return Array.from(urls, (href) => <Button key={href} variant="ghost" size="sm" className="-mx-2 max-w-full self-start"
    onClick={() => openLink(href)} title={href}><ExternalLink /><span className="truncate">{href}</span></Button>);
}
