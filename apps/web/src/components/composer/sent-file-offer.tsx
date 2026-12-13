import { t } from "@terno/i18n";
import { Chip } from "@terno/ui/components/chip";
import { Paperclip } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useAttachmentUploads } from "~/lib/attachments";
import { focusDraft } from "~/lib/compose";
import { calendarDay } from "~/lib/format";
import { attachSentFile, dismissSentFile, refreshSentFile, type SentFileOffer } from "~/lib/sent-file-offer";
import { openFile, openFileLabel } from "../attachments";
import { OfferAction, OfferClose, OfferDot, OfferEnd } from "./offer-line";

/**
 * "Ana asked for this · sent Oct 15" ("sent today", "sent yesterday"): why it's offered, then when it went. Raters read
 * "Sent to Ana" beside the chip as a file already attached; the owner chose words over a different chip (UI rating round 2).
 */
function askedFor(name: string, date: number): [string, string] {
  const day = calendarDay(date);
  const when = "day" in day ? t(day.day === "today" ? "compose.sentFile.sentToday" : "compose.sentFile.sentYesterday") : t("compose.sentFile.sentOn", { date: day.date });
  return [t("compose.sentFile.asked", { name }), when];
}

/**
 * Plan 434 (the owner's pick C1): the file you sent before, on a row of its own under the body, above the quote's line:
 * the file as an outlined chip (the attachments' chip, edged rather than filled: offered, not attached), who asked for it and when it went, Attach, and ×. The chip opens the file as
 * the reader does; Attach adds it to the draft; × puts the row away for this draft. Attach and × look as plan 433's
 * line's do (`offer-line.tsx`). Narrow, it wraps calmly: the chip first, then the rest whole, its words cut before its
 * actions. Focus goes back to the text only while it was on the row (or nowhere): someone who moved on keeps their place.
 */
export function SentFileOfferRow({ draftKey, accountId, offer, className }: { draftKey: string; accountId: number; offer: SentFileOffer; className?: string }) {
  const busy = useAttachmentUploads((s) => s.keys.has(draftKey));
  const { choice, name } = offer;
  const filename = choice.file.filename;
  const [who, when] = askedFor(name, choice.message.date);
  const back = (row: Element | null) => {
    const active = document.activeElement;
    if (active && active !== document.body && !row?.contains(active)) return;
    if (!document.querySelector(`form[data-testid=composer][data-draft-key="${CSS.escape(draftKey)}"]`)) return;
    focusDraft(draftKey, "body");
  };
  const rowOf = (el: Element) => el.closest("[data-testid=compose-sent-file]");
  return (
    // in the body's padding, its chip's edge on the chevron column below
    <div role="group" aria-label={t("compose.sentFile.offer")} data-testid="compose-sent-file" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 pb-2 text-xs text-muted-foreground", className)}>
      <button
        type="button"
        aria-label={openFileLabel(choice.file)}
        data-testid="compose-sent-file-open"
        onClick={() => void openFile({ accountId, messageId: choice.message.messageId, a: choice.file }).then(() => refreshSentFile(draftKey, accountId, offer))}
        // its edge on "Show quoted text"'s chevron column under it and the line above Send's glyph (their -ml-1): the row's
        // content line is theirs (rating round 2)
        className="group/file -ml-1 flex max-w-56 min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* outlined, not the attached files' filled chip: offered, not in the draft yet (the owner, after rating round 3) */}
        <Chip variant="outline" dot={<Paperclip className="size-3.5 shrink-0 text-muted-foreground" />} className="shrink group-hover/file:bg-accent">
          {filename}
        </Chip>
      </button>
      <span className="flex max-w-full min-w-0 items-center">
        {/* who asked gives way (a long address), never the day */}
        <span className="flex min-w-0 items-center" data-testid="compose-sent-file-when">
          <span className="min-w-0 truncate">{who}</span>
          <span className="shrink-0 whitespace-pre">
            {" "}<OfferDot />{" "}{when}
          </span>
        </span>
        {/* " · Attach ×", as the line above Send ends (rating round 2): plain spaced dots, the × right after the action */}
        <span className="shrink-0 whitespace-pre">
          {" "}
          <OfferEnd
            action={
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
            }
            close={
              <OfferClose
                label={t("compose.sentFile.dismiss", { name: filename })}
                data-testid="compose-sent-file-dismiss"
                onClick={(e) => {
                  const row = rowOf(e.currentTarget);
                  if (dismissSentFile(draftKey, offer)) back(row);
                }}
              />
            }
          />
        </span>
      </span>
    </div>
  );
}
