import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { cn } from "@terno/ui/lib/utils";
import type { Ref } from "react";
import { useAttachmentUploads } from "~/lib/attachments";
import { focusDraft } from "~/lib/compose";
import { calendarDay } from "~/lib/format";
import { attachSentFile, dismissSentFile, refreshSentFile, type SentFileOffer } from "~/lib/sent-file-offer";
import { openFile, openFileLabel } from "../attachments";
import { OfferAction, OfferClose } from "./offer-line";

/** "You sent it to Ana on Mar 12", "…today", "…yesterday" */
function sentWhen(name: string, date: number): string {
  const day = calendarDay(date);
  if ("day" in day) return t(day.day === "today" ? "compose.sentFile.sentToday" : "compose.sentFile.sentYesterday", { name });
  return t("compose.sentFile.sent", { name, date: day.date });
}

/** the name: quiet, as the Cc offer's words are (it opens the file; Attach is the line's action) */
const NAME = "h-6 max-w-56 min-w-0 px-0 align-bottom font-normal text-foreground-soft hover:text-foreground hover:no-underline";

/**
 * Plan 434: "Proposal.pdf · You sent it to Ana on Mar 12 · Attach ×", on the quote's line at the far end, as plan 353's
 * Cc offer sits. The name opens the file as the reader does; Attach adds it to the draft; × puts the line away for this
 * draft. Attach and × look as plan 433's line's do (`offer-line.tsx`), the × at the offer's end. Focus goes back to the
 * text only while it was on the line (or nowhere): someone who moved on keeps their place.
 */
export function SentFileOfferLine({ draftKey, accountId, offer, className, ref }: { draftKey: string; accountId: number; offer: SentFileOffer; className?: string; ref?: Ref<HTMLDivElement> }) {
  const busy = useAttachmentUploads((s) => s.keys.has(draftKey));
  const { choice, name } = offer;
  const filename = choice.file.filename;
  const back = (line: Element | null) => {
    const active = document.activeElement;
    if (active && active !== document.body && !line?.contains(active)) return;
    if (!document.querySelector(`form[data-testid=composer][data-draft-key="${CSS.escape(draftKey)}"]`)) return;
    focusDraft(draftKey, "body");
  };
  return (
    // a line of text, not a row: where it's narrow it wraps whole, right-aligned, and never cuts off when it was sent
    <div ref={ref} role="group" aria-label={t("compose.sentFile.offer")} data-testid="compose-sent-file" className={cn("ml-auto max-w-full min-w-0 text-right text-xs/6 text-foreground-soft", className)}>
      <Button type="button" variant="link-secondary" size="xs" aria-label={openFileLabel(choice.file)} onClick={() => void openFile({ accountId, messageId: choice.message.messageId, a: choice.file }).then(() => refreshSentFile(draftKey, accountId, offer))} data-testid="compose-sent-file-open" className={NAME}>
        <span className="truncate">{filename}</span>
      </Button>
      {" "}<span aria-hidden className="mx-0.5">·</span>{" "}
      <span className="text-muted-foreground">{sentWhen(name, choice.message.date)}</span>
      {" "}<span aria-hidden className="mx-0.5">·</span>{" "}
      <span className="whitespace-nowrap">
        <OfferAction
          aria-label={t("compose.sentFile.attachName", { name: filename })}
          aria-busy={busy}
          disabled={busy}
          // a keyboard Attach that fails keeps its place on the button
          focusableWhenDisabled
          data-testid="compose-sent-file-attach"
          onClick={(e) => {
            const line = e.currentTarget.closest("[data-testid=compose-sent-file]");
            void attachSentFile(draftKey, offer).then((joined) => { if (joined) back(line); });
          }}
        >
          {t("compose.sentFile.attach")}
        </OfferAction>
        <OfferClose
          label={t("compose.sentFile.dismiss", { name: filename })}
          data-testid="compose-sent-file-dismiss"
          className="ml-2 align-middle"
          onClick={(e) => {
            const line = e.currentTarget.closest("[data-testid=compose-sent-file]");
            if (dismissSentFile(draftKey, offer.source)) back(line);
          }}
        />
      </span>
    </div>
  );
}
