import { formatAddressList } from "@terno/core";
import type { MailtoDraft } from "@terno/core/mail-link";
import { fromPlainText, toEmailHtml } from "@terno/richtext";
import { t } from "@terno/i18n";
import { getApp, setApp, useApp } from "~/state/app";
import { composeLanding, leaveNewDraft, type ComposeLanding } from "./compose";
import { leaveStyleEditors } from "~/components/settings/writing-style";
import { attachmentUploading } from "./attachments";
import { discardDraft, materialize, useDrafts, type LocalDraft } from "./drafts";
import type { MenuLink } from "@terno/reader/menu-link";
import { snack } from "./snack";

/**
 * A new draft to an address a mail links to, from the account given (the message's), with the subject the link gives:
 * the menu's New message to (plan 284) and a click on the link (plan 311) alike. The link's body, cc and bcc aren't used.
 */
export function writeTo(link: Extract<MenuLink, { kind: "mail" }>, accountId: number | undefined): Promise<ComposeLanding> {
  return composeLanding("new", null, 0, () => ({ toText: formatAddressList([{ name: "", email: link.to }]), ...(link.subject ? { subject: link.subject } : {}) }), accountId);
}

/** Plan 313: a link waiting for somewhere to open (no account yet, or an account being added): the newest only, memory only. */
let held: MailtoDraft | null = null;
let stopHold: (() => void) | null = null;
/** the draft the last link made, and what the link put in it: replaced by the next link while it's still just that */
let lastFromLink: { key: string; fields: string } | null = null;

/** everything a person can change in a new message: who, what, from where, the body as text and as formatted, its files */
const fieldsOf = (d: LocalDraft) =>
  JSON.stringify([d.accountId, d.sendAs ?? null, d.toText, d.ccText, d.bccText, d.subject, d.bodyText, d.bodyHtml, (d.attachments ?? []).map((a) => a.assetId)]);
/** somewhere a new message can open without losing what's typed: an account exists, and none is being added */
const canOpen = () => getApp().accounts.length > 0 && getApp().dialog !== "addAccount";

/**
 * Plan 313: an email link clicked in another app while Terno is the default email app (main read it; null: it couldn't):
 * a new message with what it says (To, Cc, Bcc, subject, body), from the account in focus, as ⌘N opens one: an open new
 * message steps aside, kept if written; another dialog closes for it. With no account yet, or one being added, it waits
 * (said) and opens once there is. A draft an earlier link made and nobody touched is replaced, not kept: links clicked one
 * after another leave one draft. Never sent by itself, whatever the link says.
 */
export function openMailto(draft: MailtoDraft | null): void {
  // the newest open wins, whatever it is: a link still waiting won't open after it
  supersedeMailto();
  if (!draft) return void snack.error(t("defaultMail.badLink"), { description: t("defaultMail.badLinkHint") });
  held = draft;
  if (canOpen()) return void openHeld();
  if (getApp().accounts.length === 0) snack(t("compose.noAccount"), { description: t("defaultMail.heldHint") });
  stopHold ??= useApp.subscribe(() => {
    if (canOpen()) void openHeld();
  });
}

/** Plan 313: a newer open (another link, a notification's click) came: an email link still waiting opens nothing. */
export function supersedeMailto(): void {
  held = null;
  stopHold?.();
  stopHold = null;
}

async function openHeld(): Promise<void> {
  stopHold?.();
  stopHold = null;
  const d = held;
  held = null;
  if (!d) return;
  // Settings gives way, its open Writing style editors first (one with changes asks: never losing typing)
  if (getApp().dialog === "settings") {
    held = d;
    return leaveStyleEditors(() => {
      if (held !== d) return;
      held = null;
      setApp({ dialog: null });
      void openNow(d);
    });
  }
  if (getApp().dialog !== null) setApp({ dialog: null });
  return openNow(d);
}

async function openNow(d: MailtoDraft): Promise<void> {
  const app = getApp();
  // the message open now steps aside (kept if written); one only a link wrote goes (read as the editor has it now, so
  // words typed a moment ago count)
  const previous = lastFromLink;
  lastFromLink = null;
  const now = previous ? materialize(previous.key) : undefined;
  const untouched = !!previous && !!now && !now.sending && !attachmentUploading(previous.key) && fieldsOf(now) === previous.fields;
  if (app.compose) leaveNewDraft();
  if (previous && untouched && useDrafts.getState().drafts[previous.key]) void discardDraft(previous.key);
  const landing = await composeLanding("new", null, 0, () => ({
    ...(d.to && { toText: d.to }),
    ...(d.cc && { ccText: d.cc }),
    ...(d.bcc && { bccText: d.bcc }),
    ...(d.subject && { subject: d.subject, subjectEdited: true }),
    ...(d.body && { bodyText: d.body, bodyHtml: toEmailHtml(fromPlainText(d.body)) }),
  }));
  const made = landing.kind === "created" ? useDrafts.getState().drafts[landing.key] : undefined;
  if (made) lastFromLink = { key: made.key, fields: fieldsOf(made) };
}
