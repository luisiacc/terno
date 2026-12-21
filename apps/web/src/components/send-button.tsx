import { hasRecipient } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Spinner } from "@terno/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import { Clock, Send, AiMark } from "@terno/ui/icons";
import { useOpenedByKey } from "~/lib/input-way";
import { openAiDraft } from "~/lib/ai-draft";
import { useCanDraft } from "~/lib/ai-draft-state";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { useFilesOnTheirWay } from "~/lib/attachments";
import { emptyMessage, validRecipients, type LocalDraft } from "~/lib/drafts";
import { clearEmptySend, useEmptySend, type SendQuestion } from "~/lib/send-problem";
import { firstInvalid } from "~/lib/recipient-field";
import { shownInvalid, useRecipientTyping } from "~/lib/recipient-typing";
import { useHoldsKeys } from "~/lib/holds-keys";
import { SendLaterPicker } from "./send-later-picker";
import { useSendTap } from "~/lib/sounds";
import { canWaitForReply, type Later } from "~/lib/send-later";
import { useAiDraft, type AiPhase } from "~/lib/ai-draft";
import { forgetSendAt, useSendAtAsked } from "~/lib/send-at-asked";
import { reminderShort, reminderWhen } from "~/lib/when";

/** Plan 446: while AI is still on the draft, an asked-for time waits; it's offered once writing ends. */
const WRITING: ReadonlySet<AiPhase> = new Set(["reading", "resolving", "question", "writing", "waitingBody", "choice"]);

/** Plan 94: which composer's Send later is open (⌘⇧↩ opens it from the keyboard). */
export const useSendLater = create<{ open: string | null }>(() => ({ open: null }));
export const openSendLater = (key: string) => useSendLater.setState({ open: key });

/** ⌘⇧↩ (before ⌘↩: both are a modified Enter) */
export const isSendLaterKey = (e: React.KeyboardEvent) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.shiftKey;

/** Whether the draft has what a send needs: somebody to go to (To, Cc or Bcc), and nothing typed that isn't an address. */
export const canSendTo = (d: Pick<LocalDraft, "toText" | "ccText" | "bccText">): boolean =>
  anyRecipient(d) && firstInvalid(d.toText) === null && firstInvalid(d.ccText) === null && firstInvalid(d.bccText) === null;

/** Plan 392: somebody in To, Cc or Bcc (a Bcc-only message goes). */
const anyRecipient = (d: Pick<LocalDraft, "toText" | "ccText" | "bccText">): boolean =>
  hasRecipient({ to: validRecipients(d.toText), cc: validRecipients(d.ccText), bcc: validRecipients(d.bccText) });

/**
 * Send, and joined to its right the clock that schedules it (plan 94): one
 * filled shape split by a short inset hairline, like a macOS split button.
 * The clock opens Send now, Tomorrow at 8:00 and Custom above it. With nobody
 * to send to yet it reads as unavailable, but a click still says why, at the
 * field (plan 158): aria-disabled, never disabled.
 */
export function SendButton({ d, onSend, className }: { d: LocalDraft; onSend: (later?: Later) => void; className?: string }) {
  const open = useSendLater((s) => s.open === d.key);
  const setOpen = (o: boolean) => useSendLater.setState({ open: o ? d.key : null });
  // portaled out of the composer: its own hold on the mail's keys doesn't reach the menu (Codex's code review)
  useHoldsKeys(open);
  // plan 460: ⌘⇧Enter's picker is there at once; the clock clicked still pops it
  const still = useOpenedByKey(open);
  const start = useRef<HTMLElement | null>(null);
  const disabled = d.sending || Boolean(d.recovery);
  const uploading = useFilesOnTheirWay(d.key);
  const ready = canSendTo(d) && !uploading;
  // plan 209: what's said before Send leaves out the entry still being typed (Send itself refuses it, `ready`)
  const typing = useRecipientTyping((s) => s[d.key]);
  const invalid = shownInvalid(d, typing);
  const tap = useSendTap("button");
  const askedAt = useSendAtAsked((s) => s.byKey[d.key]);
  const writing = useAiDraft((s) => WRITING.has(s.sessions[d.key]?.phase as AiPhase));
  const offered = askedAt !== undefined && !writing && askedAt.at > Date.now() ? askedAt : undefined;
  // what Send itself does: only a time the words named exactly; a guess waits in Send later (Codex review)
  const asked = offered?.exact ? offered.at : undefined;
  // Ready, the group owns the fill (a primary button's, plan 118), radius and shadow, so the halves meet with no seam;
  // each half is the primary's own hover, open and press over it (bg-none: a half's own gradient would hide them).
  // Not ready (plan 118's unavailable: a click still says why), it reads as an outlined pair of quiet buttons (plan 173,
  // the owner): each half a ghost with its hover and press, the outline drawn over them (::after), so a hovered half
  // stays inside the pill and never covers its edge. Sending (disabled), the same outline, still.
  // The group clips, so focus is a ring inside each half: filled, 2 px in and in the text's color (the ring token is
  // primary itself, 1:1 there); outlined, the ring's own.
  const outlined = !ready || disabled;
  const half = cn(
    "border-0 shadow-none focus-visible:outline-none focus-visible:ring-0 active:not-aria-[haspopup]:scale-100",
    outlined
      ? // (Send still takes the click that says why, so it presses too, as the clock does; the halves keep the group's
        // corners, so a focus ring isn't clipped where the group is rounder than a ghost: Codex review)
        "rounded-[max(var(--cta-floor),min(var(--ds-radius-md),12px))] text-inherit hover:text-foreground aria-expanded:text-foreground unavailable:opacity-100 active:bg-[color-mix(in_oklab,var(--muted),var(--foreground)_6%)] dark:active:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
      : "bg-transparent bg-none text-inherit focus-visible:shadow-[inset_0_0_0_2px_var(--primary),inset_0_0_0_3.5px_var(--primary-foreground)]",
  );
  const variant = outlined ? "ghost" : "default";
  // plan 188: why it can't send yet, said with it (the tooltip is the pointer's; a press says it at the field too). An
  // aria-description, not a hidden copy of the words: the page's text stays the visible alert's alone
  const why = ready
    ? null
    : uploading
      ? t("compose.stillAdding")
      : invalid !== null
        ? t("compose.invalidRecipient", { entry: invalid })
        : // only the entry being typed stands in the way
          anyRecipient(d)
          ? t("compose.finishRecipient")
          : t("compose.noRecipient");
  return (
    <div
      className={cn(
        "relative flex shrink-0 items-stretch overflow-hidden rounded-[max(var(--cta-floor),min(var(--ds-radius-md),12px))]",
        outlined
          ? // the outline over the halves; firmer while either is under the pointer or open, as an outline button's border
            "text-muted-foreground after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--border)] hover:after:shadow-[inset_0_0_0_1px_var(--input)] has-aria-expanded:after:shadow-[inset_0_0_0_1px_var(--input)]"
          : "bg-primary bg-linear-to-b from-primary-hover to-primary text-primary-foreground dark:from-primary dark:to-primary-hover shadow-(--depth-ink)",
        className,
      )}
      data-testid="compose-send-group"
      data-ready={ready || undefined}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button type="submit" size="sm" variant={variant} data-testid="compose-send" data-ui-sound={tap} aria-label={asked !== undefined ? t("sendLater.asked", { when: reminderWhen(asked) }) : undefined} aria-busy={d.sending} aria-disabled={!disabled && !ready ? true : undefined} aria-description={why && !disabled ? why : undefined} disabled={disabled} className={cn(half, "peer gap-2 rounded-r-none pr-2")}>
              {/* (ask446-r05: "Schedule" wrapped the composer's foot at 1100x700; the time on it says when) */}
              <Send /> {t("common.send")}
              {/* plan 446 (ask446-r01): the time the sentence asked for is what Send does, said on it (the clock has the others) */}
              {asked !== undefined && (
                <span className="text-xs tabular" data-testid="compose-send-asked">
                  {reminderShort(asked)}
                </span>
              )}
            </Button>
          }
        />
        <TooltipContent className="flex items-center gap-2">
          {why ?? (asked !== undefined ? t("sendLater.asked", { when: reminderWhen(asked) }) : t("common.send"))}
          {ready && <Shortcut keys="mod+enter" />}
        </TooltipContent>
      </Tooltip>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button type="button" size="sm" variant={variant} aria-label={t("sendLater.button")} data-testid="compose-send-later" disabled={disabled} className={cn(half, "relative gap-0.5 rounded-l-none px-2 before:absolute before:inset-y-1.5 before:left-0 before:w-(--hairline-w) before:bg-current/25 peer-hover:before:opacity-0 hover:before:opacity-0 aria-expanded:before:opacity-0")} />
                }
              />
            }
          >
            <Clock />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            {t("sendLater.button")}
            <Shortcut keys="mod+shift+enter" />
          </TooltipContent>
        </Tooltip>
        {/* Send now first, as before: the reply's switch sits above it now (rating round 2) */}
        <PopoverContent still={still} side="top" align="end" sideOffset={6} initialFocus={start} className="w-72 gap-2 rounded-menu p-1.5" data-testid="send-later-popover" aria-label={t("sendLater.title")}>
          <SendLaterPicker start={start} sendKeys="mod+enter" reply={canWaitForReply(d)} {...(offered !== undefined ? { asked: offered } : {})} done={() => setOpen(false)}
            onPick={(at, { unlessReply }) => {
              forgetSendAt(d.key);
              onSend(at === "now" ? undefined : { at, ...(unlessReply && { unlessReply }) });
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * Plan 158: a Send with no message asks first, in the action row itself: "Send without a message?", Send and Cancel, in place
 * of the row's controls and at their height. Send (or ⌘↵ again) sends, Undo send as always after; Cancel, Esc or typing put
 * it away, focus back in the text. Otherwise the row as it is (`children`).
 */
export function SendOrAsk({ d, onSend, children }: { d: LocalDraft; onSend: (later?: Later) => void; children: React.ReactNode }) {
  const reason = useEmptySend((s) => (s.key === d.key ? (s.reason ?? "empty") : null));
  const empty = emptyMessage(d);
  // a file or a picture came in meanwhile: there's a message now
  useEffect(() => { if (reason === "empty" && !empty) clearEmptySend(d.key); }, [reason, empty, d.key]);
  if (reason === null || (reason === "empty" && !empty) || d.sending) return children;
  // plan 392: Send waits for a forward's files, in the row, then goes by itself
  if (reason === "attaching") return <AttachingFiles draftKey={d.key} />;
  return <EmptySendQuestion draftKey={d.key} onSend={onSend} reason={reason} />;
}

/**
 * Plan 392: Send pressed on a forward whose original's files are still coming: "Attaching files…" in the row, with a
 * way out (Cancel, Esc or typing); the Send goes on its own once they're in, or asks if they can't come.
 */
function AttachingFiles({ draftKey }: { draftKey: string }) {
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const toText = () => root.current?.closest("form")?.querySelector<HTMLElement>("[data-testid=compose-body]")?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    // pressed from Send itself: that button just gave its place, so focus stays in the row
    if (!document.activeElement || document.activeElement === document.body) cancel.current?.focus({ preventScroll: true });
    const form = root.current?.closest("form");
    const typed = () => clearEmptySend(draftKey);
    form?.addEventListener("input", typed);
    return () => form?.removeEventListener("input", typed);
  }, [draftKey]);
  const stop = () => {
    clearEmptySend(draftKey);
    toText();
  };
  return (
    <div
      ref={root}
      data-testid="compose-attaching"
      className="flex min-w-0 items-center gap-1"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        stop();
      }}
    >
      <span role="status" className="mr-2 flex min-w-0 items-center gap-2 pl-1 text-[length:var(--ds-text-control)] font-medium">
        <Spinner aria-hidden />
        <span className="truncate">{t("compose.attachingFiles")}</span>
      </span>
      <Button ref={cancel} type="button" size="sm" variant="outline" data-testid="compose-attaching-cancel" onClick={stop}>
        {t("common.cancel")}
      </Button>
    </div>
  );
}

/**
 * Plan 158's question, or (plan 162, after ai162-r04) the same question about a note for AI: "This reads as a note for
 * AI, not the email." Plan 164 (the owner: Send is always the primary): **Send as it is** is the primary, as this
 * question's Send is, and **Generate** the secondary beside it; the keys go to Generate, the safe answer.
 * Esc, Cancel or typing put it away.
 */
function EmptySendQuestion({ draftKey, onSend, reason }: { draftKey: string; onSend: (later?: Later) => void; reason: SendQuestion }) {
  const note = reason === "note";
  const canWrite = useCanDraft({ key: draftKey });
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const tap = useSendTap("button", useEmptySend((s) => s.later) !== undefined);
  const toText = () => root.current?.closest("form")?.querySelector<HTMLElement>("[data-testid=compose-body]")?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    // asked from Send itself (a click, Enter on it): that button just gave its place, so focus goes to this Send, never lost.
    // Asked once a wait ended (plan 392 after landing), the place was the wait's Cancel: this Cancel, so Enter never sends
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost) (reason === "files" && useEmptySend.getState().waited ? dismiss : confirm).current?.focus({ preventScroll: true });
    const form = root.current?.closest("form");
    const typed = () => clearEmptySend(draftKey);
    form?.addEventListener("input", typed);
    return () => form?.removeEventListener("input", typed);
  }, [draftKey]);
  const cancel = () => {
    clearEmptySend(draftKey);
    toText();
  };
  const send = () => {
    const at = useEmptySend.getState().later;
    // from the text, as ⌘↵ is: the composer's send puts focus where it goes next from there
    toText();
    onSend(at);
  };
  return (
    <div
      ref={root}
      role="group"
      aria-labelledby={id}
      data-testid="compose-empty-ask"
      className="flex min-w-0 items-center gap-1"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }}
    >
      <span id={id} role="alert" className="mr-2 truncate pl-1 text-[length:var(--ds-text-control)] font-medium">
        {t(note ? "aiDraft.note.question" : reason === "files" ? "compose.filesMissing.question" : "compose.emptySend.question")}
      </span>
      {note ? (
        <>
          <Button type="button" size="sm" data-testid="compose-note-send" data-ui-sound={tap} onClick={send}>
            <Send aria-hidden />
            {t("aiDraft.note.sendAnyway")}
          </Button>
          {canWrite ? (
            <>
              <Button ref={confirm} type="button" size="sm" variant="outline" aria-keyshortcuts="Meta+J" data-testid="compose-note-write" onClick={() => { clearEmptySend(draftKey); toText(); openAiDraft({ key: draftKey }); }}>
                <AiMark aria-hidden />
                {t("aiDraft.note.write")}
              </Button>
              {/* the question's way out without the keyboard (Esc and typing are the others) */}
              <CloseButton label={t("common.cancel")} onClick={cancel} data-testid="compose-note-cancel" />
            </>
          ) : (
            // plan 505: AI hidden since the note was typed: nothing generates, and the keys go to the safe answer
            <Button ref={confirm} type="button" size="sm" variant="outline" onClick={cancel} data-testid="compose-note-cancel">
              {t("common.cancel")}
            </Button>
          )}
        </>
      ) : (
        <>
          <Button ref={confirm} type="button" size="sm" data-testid="compose-empty-send" data-ui-sound={tap} onClick={send}>
            {t("common.send")}
          </Button>
          <Button ref={dismiss} type="button" size="sm" variant="outline" data-testid="compose-empty-cancel" onClick={cancel}>
            {t("common.cancel")}
          </Button>
        </>
      )}
    </div>
  );
}
