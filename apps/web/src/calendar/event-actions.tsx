import { formatAddressList, isValidEmail, type CalendarGuest } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { ExternalLink, Mail } from "@terno/ui/icons";
import { composeLanding } from "~/lib/compose";
import { openLink } from "~/lib/open-link";
import { setSurface } from "~/lib/surface";
import { useApp } from "~/state/app";
import { windowAccounts } from "~/lib/spaces";
import { useThreads } from "~/state/threads";

// Reuse the message already open in Mail. Never fetch a hidden account or invite on conversion.
export function SenderGuest({ messageId, threadId, add }: {
  messageId: number; threadId?: number | null; add(guest: CalendarGuest): void;
}) {
  const selected = useApp((s) => s.selectedId);
  const accounts = useApp((s) => s.accounts);
  const id = threadId ?? selected;
  const source = useThreads((s) => id === null ? undefined : s.details.get(id)?.messages.find((m) => m.id === messageId));
  const email = source?.from.email.trim().toLowerCase();
  if (!source || !email || !isValidEmail(email) || windowAccounts()?.includes(source.accountId) === false
    || accounts.some((a) => a.email.toLowerCase() === email)) return null;
  return <Button type="button" variant="ghost" size="sm" className="max-w-full self-start" data-testid="calendar-add-sender"
    title={email} onClick={() => add({ email, name: source.from.name || null })}>
    <Mail /><span className="truncate">{t("calendar.addSender", { email })}</span>
  </Button>;
}

export function AttendeeMail({ accountId, subject, guests }: { accountId: number; subject: string; guests: readonly CalendarGuest[] }) {
  const accounts = useApp((s) => s.accounts);
  const seen = new Set(accounts.map((a) => a.email.toLowerCase()));
  const addresses = guests.flatMap((guest) => {
    const email = guest.email.trim().toLowerCase();
    if (!isValidEmail(email) || seen.has(email)) return [];
    seen.add(email);
    return [{ email, name: guest.name ?? "" }];
  });
  if (!addresses.length) return null;
  const compose = () => {
    setSurface("mail");
    void composeLanding("new", null, 0, () => ({ subject, toText: formatAddressList(addresses) }), accountId, { strictFrom: true });
  };
  return <Button variant="ghost" size="sm" className="-mx-2 self-start" data-testid="calendar-email-guests" onClick={compose}>
    <Mail />{t("calendar.emailGuests")}
  </Button>;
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
