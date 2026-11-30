import { formatAddressList } from "@terno/core";
import type { MailtoDraft } from "@terno/core/mail-link";
import { fromPlainText, toEmailHtml } from "@terno/richtext";
import { t } from "@terno/i18n";
import { getApp, setApp, useApp } from "~/state/app";
import { composeLanding, leaveNewDraft, type ComposeLanding } from "./compose";
import { discardDraft, materialize, useDrafts } from "./drafts";
import type { MenuLink } from "./menu-link";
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

const fieldsOf = (d: { toText: string; ccText: string; bccText: string; subject: string; bodyText: string }) => JSON.stringify([d.toText, d.ccText, d.bccText, d.subject, d.bodyText]);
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
  if (!draft) return void snack.error(t("defaultMail.badLink"), { description: t("defaultMail.badLinkHint") });
  held = draft;
  if (canOpen()) return void openHeld();
  if (getApp().accounts.length === 0) snack(t("compose.noAccount"), { description: t("defaultMail.heldHint") });
  stopHold ??= useApp.subscribe(() => {
    if (canOpen()) void openHeld();
  });
}

async function openHeld(): Promise<void> {
  stopHold?.();
  stopHold = null;
  const d = held;
  held = null;
  if (!d) return;
  const app = getApp();
  if (app.dialog !== null) setApp({ dialog: null });
  // the message open now steps aside (kept if written); one only a link wrote goes (read as the editor has it now, so
  // words typed a moment ago count)
  const previous = lastFromLink;
  lastFromLink = null;
  const now = previous ? materialize(previous.key) : undefined;
  const untouched = !!previous && !!now && !now.sending && fieldsOf(now) === previous.fields;
  if (app.compose) leaveNewDraft();
  if (untouched && useDrafts.getState().drafts[previous.key]) void discardDraft(previous.key);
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
