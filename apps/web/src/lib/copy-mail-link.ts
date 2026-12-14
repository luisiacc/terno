/**
 * Plan 458: "Copy link to this message" and "Copy link to conversation". A plan 201 link (terno://message/<Message-ID>) on
 * the clipboard, to paste into Notes, a CRM or a to-do app, where a click opens the email in Terno. Every way in (the
 * message's menus, the reader's, the list's, the palette) ends here.
 */
import { DIGEST_ROW_ID, type MessageDetail } from "@terno/core";
import { mailLink } from "@terno/core/mail-link";
import { t } from "@terno/i18n";
import { escapeHtml } from "@terno/richtext/quote";
import { WEB } from "~/lib/diag";
import { printableThread } from "~/lib/print-open";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { listRow } from "~/state/list";
import { useThreads } from "~/state/threads";

/** the web build has nowhere such a link opens (plan 201): it offers none */
export const MAIL_LINKS_OFFERED = !WEB;

/** A message's link: none for a draft (its Message-ID is an unsent copy's) or a message without a Message-ID. */
export function messageLink(m: Pick<MessageDetail, "rfcMessageId" | "isDraft">): string | null {
  return m.isDraft ? null : mailLink(m.rfcMessageId);
}

/** The two forms a paste can take: the bare link for a plain field, the link titled with the subject for rich text. */
export function linkClip(url: string, subject: string): { text: string; html: string } {
  const title = subject.trim() || t("common.noSubject");
  return { text: url, html: `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>` };
}

/** a conversation with no message a link can name */
class NoLink extends Error {}

/**
 * The write starts inside the click, its parts promised (a browser may refuse one that starts after a wait). A refused
 * write says so at once; one whose link turned out missing says that instead (known by then: the part's refusal is what
 * failed the write).
 */
function write(clip: Promise<{ text: string; html: string }>): void {
  let missing = false;
  clip.catch((e: unknown) => void (missing = e instanceof NoLink));
  const blob = (type: "text/plain" | "text/html", pick: (c: { text: string; html: string }) => string) => {
    const p = clip.then((c) => new Blob([pick(c)], { type }));
    // a write refused before it reads its parts leaves them unread: their rejection is expected, not an error
    p.catch(() => {});
    return p;
  };
  const item = new ClipboardItem({ "text/plain": blob("text/plain", (c) => c.text), "text/html": blob("text/html", (c) => c.html) });
  void navigator.clipboard.write([item]).then(
    () => snack(t("threadMenu.linkCopied"), { duration: 2000 }),
    () => (missing ? snack.error(t("mailLink.none"), { description: t("mailLink.noneHint") }) : snack.error(t("threadMenu.copyFailed"))),
  );
}

export function copyMessageLink(m: Pick<MessageDetail, "rfcMessageId" | "isDraft" | "subject">): void {
  const url = messageLink(m);
  if (url) write(Promise.resolve(linkClip(url, m.subject)));
}

/**
 * A conversation's link is its newest message's at the time of copying, by the rule the MCP's links follow (links.of):
 * one link for both. Its title is the conversation's subject, from the list's row or the reader's, whichever holds it.
 */
export function copyThreadLink(threadId: number): void {
  const subject = listRow(threadId)?.subject ?? useThreads.getState().details.get(threadId)?.thread.subject ?? "";
  write(
    client.call("links.of", { threadIds: [threadId] }).then(({ threads }) => {
      const url = mailLink(threads[threadId]);
      if (!url) throw new NoLink();
      return linkClip(url, subject);
    }),
  );
}

/** The palette: the open conversation, when there is one (the digest's row isn't). */
export function copyOpenThreadLink(): void {
  const id = printableThread();
  if (id !== null && id !== DIGEST_ROW_ID) copyThreadLink(id);
}
