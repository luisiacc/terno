import { t } from "@terno/i18n";
import { Chip } from "@terno/ui/components/chip";
import { Paperclip } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useAttachmentUploads } from "~/lib/attachments";
import { focusDraft } from "~/lib/compose";
import { calendarDay } from "~/lib/format";
import { attachSentFile, dismissSentFile, refreshSentFile, type SentFileOffer } from "~/lib/sent-file-offer";
import { openFile, openFileLabel } from "../attachments";
import { OfferAction, OfferClose } from "./offer-line";

/** "Sent to Ana · Oct 15", "· Today", "· Yesterday": who, then the day */
function sentTo(name: string, date: number): [string, string] {
  const day = calendarDay(date);
  return [t("compose.sentFile.sentTo", { name }), "day" in day ? t(day.day === "today" ? "date.today" : "date.yesterday") : day.date];
}

/**
 * Plan 434 (the owner's pick C1): the file you sent before, on a row of its own under the body, above the quote's line:
 * the file as the composer's own attachment chip, when and to whom it went, Attach, and ×. The chip opens the file as
 * the reader does; Attach adds it to the draft; × puts the row away for this draft. Attach and × look as plan 433's
 * line's do (`offer-line.tsx`). Narrow, it wraps calmly: the chip first, then the rest whole, its words cut before its
 * actions. Focus goes back to the text only while it was on the row (or nowhere): someone who moved on keeps their place.
 */
export function SentFileOfferRow({ draftKey, accountId, offer, className }: { draftKey: string; accountId: number; offer: SentFileOffer; className?: string }) {
  const busy = useAttachmentUploads((s) => s.keys.has(draftKey));
  const { choice, name } = offer;
  const filename = choice.file.filename;
  const [who, when] = sentTo(name, choice.message.date);
  const back = (row: Element | null) => {
    const active = document.activeElement;
    if (active && active !== document.body && !row?.contains(active)) return;
    if (!document.querySelector(`form[data-testid=composer][data-draft-key="${CSS.escape(draftKey)}"]`)) return;
    focusDraft(draftKey, "body");
  };
  const rowOf = (el: Element) => el.closest("[data-testid=compose-sent-file]");
  return (
    // on the body's content line (its padding), as the attachments' chips are
    <div role="group" aria-label={t("compose.sentFile.offer")} data-testid="compose-sent-file" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 pb-2 text-xs text-muted-foreground", className)}>
      <button
        type="button"
        aria-label={openFileLabel(choice.file)}
        data-testid="compose-sent-file-open"
        onClick={() => void openFile({ accountId, messageId: choice.message.messageId, a: choice.file }).then(() => refreshSentFile(draftKey, accountId, offer))}
        className="group/file flex max-w-56 min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Chip dot={<Paperclip className="size-3.5 shrink-0 text-muted-foreground" />} className="shrink group-hover/file:bg-accent">
          {filename}
        </Chip>
      </button>
      <span className="flex max-w-full min-w-0 items-center gap-2">
        {/* to whom gives way (a long address), never the day */}
        <span className="flex min-w-0 items-center" data-testid="compose-sent-file-when">
          <span className="min-w-0 truncate">{who}</span>
          <span className="shrink-0 whitespace-pre">
            {" "}<span aria-hidden className="mx-0.5">·</span>{" "}{when}
          </span>
        </span>
        {/* spaced as the dot before it (a space and 2 px each side): the row's gap less 2 px */}
        <span aria-hidden className="-mx-0.5">·</span>
        <span className="flex shrink-0 items-center gap-2">
          <OfferAction
            aria-label={t("compose.sentFile.attachName", { name: filename })}
            aria-busy={busy}
            disabled={busy}
            // a keyboard Attach that fails keeps its place on the button
            focusableWhenDisabled
            data-testid="compose-sent-file-attach"
            onClick={(e) => {
              const row = rowOf(e.currentTarget);
              void attachSentFile(draftKey, offer).then((joined) => { if (joined) back(row); });
            }}
          >
            {t("compose.sentFile.attach")}
          </OfferAction>
          <OfferClose
            label={t("compose.sentFile.dismiss", { name: filename })}
            data-testid="compose-sent-file-dismiss"
            onClick={(e) => {
              const row = rowOf(e.currentTarget);
              if (dismissSentFile(draftKey, offer.source)) back(row);
            }}
          />
        </span>
      </span>
    </div>
  );
}
