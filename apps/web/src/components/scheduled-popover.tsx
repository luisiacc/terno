import type { ScheduledElsewhere, ScheduledInfo } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Ban, ChevronDown, Clock } from "@terno/ui/icons";
import { Fragment, useRef, useState, type RefObject } from "react";
import { reminderWhen } from "~/lib/when";
import { cancelElsewhere, editScheduled, rescheduleScheduled, scheduledLabel, scheduledParts, setScheduledUnlessReply, useScheduled } from "~/lib/scheduled";
import { useHoldsKeys } from "~/lib/holds-keys";
import { useOpenedByKey } from "~/lib/input-way";
import { SendLaterPicker } from "./send-later-picker";

/**
 * Plan 94: Send later on a scheduled send (Send now, a new time, Edit message), around the trigger `children` renders.
 * Plan 175: or opened by its owner (`open`), under `anchor`, when what was clicked was a menu's item that has gone.
 */
export function ScheduledPopover({ s, align, children, open: given, onOpenChange, anchor, finalFocus }: { s: ScheduledInfo; align: "start" | "end"; children?: (open: boolean) => React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void; anchor?: RefObject<HTMLElement | null>; finalFocus?: RefObject<HTMLElement | null> }) {
  const [own, setOwn] = useState(false);
  const open = given ?? own;
  const setOpen = (next: boolean) => (onOpenChange ?? setOwn)(next);
  useHoldsKeys(open);
  // plan 460 (Codex code review): opened by its owner (a menu's row chosen), it mounts open, so its root never hears how
  const keyed = useOpenedByKey(open);
  // opens on the menu itself, no row lit: Send now is never a Return away on a reply held on purpose (rating round 2)
  const start = useRef<HTMLElement | null>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {children?.(open)}
      <PopoverContent still={given === undefined ? undefined : keyed} side="bottom" align={align} sideOffset={4} anchor={anchor} finalFocus={finalFocus} initialFocus={start} className="w-72 gap-2 rounded-menu p-1.5" data-testid="scheduled-popover" aria-label={t("sendLater.title")}>
        <SendLaterPicker
          start={start}
          current={s}
          done={() => setOpen(false)}
          onPick={(at) => void (at === "now" ? rescheduleScheduled(s.draftId, Date.now(), true) : rescheduleScheduled(s.draftId, at))}
          onEdit={() => void editScheduled(s.draftId)}
          // plan 435 (the owner's pick B1): a reply's condition, turned here; not while its cancel waits, nor for one whose
          // draft has no conversation to wait on (Codex's code review)
          onUnlessReply={(s.mode === "reply" || s.mode === "replyAll") && s.threadId !== null && !s.cancelling ? (on) => void setScheduledUnlessReply(s.draftId, on) : undefined}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Plan 371: a send another device scheduled, kept here too: when it goes, and Don't send (it's edited only where it was
 * scheduled). Under the trigger `children` renders, or opened by its owner under `anchor`, as Send later's is.
 */
export function ElsewherePopover({ e, align, children, open: given, onOpenChange, anchor, finalFocus }: { e: ScheduledElsewhere; align: "start" | "end"; children?: (open: boolean) => React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void; anchor?: RefObject<HTMLElement | null>; finalFocus?: RefObject<HTMLElement | null> }) {
  const [own, setOwn] = useState(false);
  const open = given ?? own;
  const setOpen = (next: boolean) => (onOpenChange ?? setOwn)(next);
  useHoldsKeys(open);
  // plan 460 (Codex code review): opened by its owner (a menu's row chosen), it mounts open, so its root never hears how
  const keyed = useOpenedByKey(open);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {children?.(open)}
      <PopoverContent still={given === undefined ? undefined : keyed} side="bottom" align={align} sideOffset={4} anchor={anchor} finalFocus={finalFocus} className="w-72 gap-2 rounded-menu p-1.5" data-testid="elsewhere-popover" aria-label={t("sendLater.elsewhere")}>
        <div className="flex flex-col gap-0.5 px-2 pt-1">
          <p className="text-xs text-muted-foreground">{t("sendLater.elsewhere")}</p>
          <p className="text-xs text-muted-foreground" data-testid="elsewhere-when">
            {t(e.unlessReply ? "sendLater.currentUnlessReply" : "sendLater.current", { when: reminderWhen(e.sendAt) })}
          </p>
          {e.unsure && <p className="text-xs text-destructive-ink">{t("sendLater.unsure")}</p>}
        </div>
        <button
          type="button"
          data-testid="elsewhere-dont-send"
          className="flex h-8 w-full items-center gap-3 rounded-md px-2 text-left text-sm outline-none hover:bg-accent/50 hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground [&>svg]:size-[1.15em] [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
          onClick={() => {
            setOpen(false);
            void cancelElsewhere(e.sendId);
          }}
        >
          <Ban aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t("sendLater.dontSend")}</span>
        </button>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Plan 94: in a conversation, its scheduled reply (or forward), quietly above the reply bar: a click opens Send later on
 * it. A chevron at its end says so before a hover does (rating round 2).
 */
export function ScheduledReplyLine({ threadId }: { threadId: number }) {
  const s = useScheduled((x) => x.items.find((i) => i.threadId === threadId && i.mode !== "new"));
  if (!s) return null;
  return (
    <ScheduledPopover s={s} align="start">
      {() => (
        <PopoverTrigger
          render={
            <button
              type="button"
              data-testid="reader-scheduled"
              aria-label={scheduledLabel(s, s.to[0]?.name || s.to[0]?.email || "")}
              className="mt-5 -ml-2.5 flex h-8 items-center gap-2 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            />
          }
        >
          <Clock className="size-[1.15em] text-primary" aria-hidden />
          <span>{t("sendLater.reader")}</span>
          {/* one separator, spaced alike, between every part: "Reply scheduled · Tomorrow at 8:00 AM · unless they reply" */}
          {scheduledParts(s).map((part, i) => (
            <Fragment key={i}>
              <span aria-hidden>·</span>
              <span className={i === 0 ? (s.error ? "text-destructive-ink tabular" : "tabular") : undefined}>{part}</span>
            </Fragment>
          ))}
          {/* a menu opens here: said at rest as the app's other menu triggers say it, a small muted chevron (rating round 2) */}
          <ChevronDown aria-hidden data-testid="reader-scheduled-chevron" className="-ml-1 size-3 text-muted-foreground" />
        </PopoverTrigger>
      )}
    </ScheduledPopover>
  );
}
