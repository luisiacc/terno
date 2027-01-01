import { DictateDraft } from "./dictate-button";
import { FindTime } from "~/calendar/find-time";
import { AiProgress } from "./composer/ai-draft";
import { AttachButton, DraftAttachments } from "./attachments";
import { useComposerDrop } from "./composer-drop";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { Trash2 } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { openedByKey } from "~/lib/input-way";
import type { Later } from "~/lib/send-later";
import { finishComposeFocus } from "~/lib/compose";
import { sendDraft } from "~/lib/compose";
import { discardDraft, restoreDiscarded, useDrafts } from "~/lib/drafts";
import { DraftCommandsHost } from "~/lib/draft-commands";
import { warmAutocomplete } from "~/lib/autocomplete";
import { focusReading, pinDraft, unpinDraft } from "~/lib/pinned-draft";
import { draftMaxHeight, usePinned } from "~/lib/pinned-draft-state";
import { usePinnedAsk } from "~/lib/pinned-ask-state";
import { dockLift, selectionDock, toastFoot, useSelectionDock } from "~/lib/selection-dock";
import { registerUndo, snack, useSnack } from "~/lib/snack";
import { setApp, useApp } from "~/state/app";
import { DraftFieldsForm, DraftPin, focusSoon, DraftTail, SaveState } from "./inline-draft";
import { DraftSignature, SignatureMenu } from "./composer/draft-signature";
import { CcOthers, useReplyAllAdds } from "./composer/cc-others";
import { BeforeSend } from "./composer/before-send";
import { isSendLaterKey, openSendLater, SendButton, SendOrAsk } from "./send-button";
import { popupOpen } from "./composer/controller";
import { ComposerFormatBar, FormatToggle, LinkButton } from "./composer/controls";
import { RichBody } from "./composer/rich";
import { focusSelector, type InlineFocusMove } from "~/lib/compose-focus-move";
import { AiDraftButton } from "./composer/ai-slot";
import { aiDraftHooks } from "~/lib/ai-draft-state";
import { cancelEmptySend } from "~/lib/send-problem";

/** The card's distance from the pane's edges (px; right-3 bottom-3). */
const GAP = 12;
/** The List layout's snack dock: 30rem at the bottom left (snack-dock.tsx). */
const DOCK_WIDTH = 480;

/** The last focus request the card answered: a remount (Split ↔ List) never takes focus again. */
const answered = { focus: 0 };


/**
 * Plan 115: the pinned draft, docked at the reading area's bottom right while
 * other mail is read. The same parts as the inline draft (fields, editor,
 * attachments, format bar), in a card that floats over the pane; it publishes
 * its height so the reader's end scrolls clear of it.
 */
export function PinnedDraft({ overList, beside }: {
  /** it's over List's rows, its list alone (the dock is on the reader's column once one is open beside) */
  overList: boolean;
  /** plan 165: an answer is pinned to its left: the draft is a little narrower, and stands where the answer must */
  beside: boolean;
}) {
  const key = usePinned((s) => s.key);
  const focusSeq = usePinned((s) => s.focus);
  // plan 460: mounted for each pin; ⌘Z bringing a discarded one back puts it there at once, its pin button slides it up
  const [still] = useState(openedByKey);
  const d = useDrafts((s) => (key ? s.drafts[key] : undefined));
  const accounts = useApp((s) => s.accounts);
  const draftFocus = useApp((s) => (key && s.draftFocus?.key === key ? s.draftFocus : null));
  // the dock is in the card's pane in either layout (plan 158)
  const snackInset = useSnack((s) => s.inset);
  const cardRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLFormElement>(null);
  const move = useRef<InlineFocusMove | null>(null);
  const formatId = useId();
  const titleId = useId();
  const [narrow, setNarrow] = useState(false);
  // plan 573: List's selection bar, at the same foot: whether it reaches under the card
  const barInset = useSelectionDock((s) => s.inset);
  const [overBar, setOverBar] = useState(false);

  useEffect(warmAutocomplete, []);
  useEffect(() => () => move.current?.cancel(), []);

  // the snack dock is at the bottom left; where the pane is too narrow for both, the card stands on it
  const lift = Math.max(narrow ? toastFoot(snackInset, overList ? barInset : 0) : 0, overBar ? dockLift(barInset) : 0);
  // feet on one line with the pinned answer: where the dock meets that card, the draft stands there too
  const askFloor = usePinnedAsk((s) => (beside ? s.floor : 0));
  const bottom = Math.max(GAP + lift, askFloor);
  // the card's height (and its lift) is the scroll end's buffer for whatever reads under it
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const pane = card.parentElement;
    const measure = () => {
      usePinned.setState({ inset: Math.ceil(card.offsetHeight) + bottom + GAP, width: card.offsetWidth, bottom });
      // where the dock's card is (on the reader's column in Split, plan 158), else where it would be
      const dock = pane?.querySelector<HTMLElement>(":scope > [data-testid=snack-dock] [data-snack-card]")?.getBoundingClientRect();
      if (dock && dock.width) setNarrow(dock.right + GAP > card.getBoundingClientRect().left);
      else if (pane) setNarrow(pane.clientWidth < DOCK_WIDTH + card.offsetWidth + GAP * 3);
      setOverBar(!!bar && bar.getBoundingClientRect().right + GAP > card.getBoundingClientRect().left);
    };
    const bar = overList && barInset > 0 ? selectionDock() : null;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(card);
    if (pane) ro.observe(pane);
    if (bar) ro.observe(bar);
    return () => ro.disconnect();
  // (and when List's page comes or goes: the dock moves onto the reader's column and back, its size unchanged)
  }, [key, bottom, !!d, overList, barInset]);
  useEffect(() => () => usePinned.setState({ inset: 0, width: 0, bottom: 0 }), []);

  // pinned, or asked for (its conversation's reply bar, r/a/f there, the strip): the body takes focus, once per request
  useEffect(() => {
    if (!key || answered.focus === focusSeq) return;
    answered.focus = focusSeq;
    focusSoon("[data-testid=compose-body]", rootRef.current, 12);
  }, [key, focusSeq]);
  // an explicit focus request for this draft (Unpin → pin again, a palette command): honored here, as the slot would
  useEffect(() => {
    if (!draftFocus || useApp.getState().draftFocus !== draftFocus) return;
    const selector = focusSelector(draftFocus.target);
    if (draftFocus.move) {
      if (draftFocus.move.bind(rootRef.current, selector)) move.current = draftFocus.move;
    } else focusSoon(selector, rootRef.current, 12, draftFocus.leased ? (fallback) => finishComposeFocus(draftFocus.key, draftFocus.seq, fallback) : undefined);
    if (useApp.getState().draftFocus === draftFocus) setApp({ draftFocus: null });
  }, [draftFocus?.seq]);

  // plan 353: a reply that leaves people out offers to Cc them, here as inline
  const pinnedFrom = usePinned((s) => s.threadId);
  const ccAdds = useReplyAllAdds(d, pinnedFrom, true);
  const drop = useComposerDrop(key ?? "", d?.sending ?? false);
  if (!key || !d) return null;
  /** the card went away with focus in it: reading goes on where it was */
  const away = () => focusReading();
  const send = async (later?: Later) => { if (await sendDraft(key, later)) away(); };
  const discard = async () => {
    const gone = await discardDraft(key);
    if (!gone) return;
    away();
    // undo puts it back exactly: pinned, where it was
    const undo = registerUndo(() => { pinDraft(restoreDiscarded(gone)); });
    snack(t("compose.discarded"), { action: { label: t("common.undo"), name: t("compose.undoDiscard"), undo } });
  };
  const who = d.toText.split(",")[0]?.replace(/<.*$/, "").replace(/"/g, "").trim() || d.toText;
  const what = d.mode === "new" ? t("compose.newMessage") : d.mode === "forward" ? (who ? t("compose.form.forward", { name: who }) : t("compose.form.forwardEmpty")) : who ? t("compose.form.reply", { name: who }) : t("compose.form.replyEmpty");

  return (
    <section
      ref={cardRef}
      aria-label={t("compose.pinnedLabel", { name: what })}
      data-testid="pinned-draft"
      data-draft-key={key}
      style={{ bottom, maxHeight: draftMaxHeight(bottom) }}
      // beside a pinned answer, 28.5 rem: its foot (27.25 rem) still holds Generate's word on one line (composer/ai-slot)
      className={cn("pointer-events-auto absolute right-3 z-[6] flex flex-col", beside ? "w-[min(28.5rem,calc(100%-1.5rem))]" : "w-[min(32rem,calc(100%-1.5rem))]", "overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-popover", !still && "animate-in fade-in-0 slide-in-from-bottom-1 duration-base")}
    >
      <form
        ref={rootRef}
        aria-labelledby={titleId}
        data-testid="composer"
        data-draft-key={key}
        data-mode={d.mode}
        data-pinned
        className="relative flex min-h-0 flex-1 flex-col"
        {...drop.handlers}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        onKeyDown={(e) => {
          // keys from a popover or menu (portaled: React still bubbles them here) aren't the composer's
          if (!e.currentTarget.contains(e.target as Node) || e.nativeEvent.isComposing) return;
          if (isSendLaterKey(e)) {
            e.preventDefault();
            openSendLater(key);
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          } else if (e.key === "Escape" && !popupOpen()) {
            e.preventDefault();
            e.stopPropagation();
            // Send's question first (plan 158), then the AI row: it stops a stream, closes itself (§10.4)
            if (cancelEmptySend(key) || aiDraftHooks.escape(key)) return;
            // Esc leaves the card (it stays pinned): back to the list, or List's page, so j/k read on
            focusReading(false);
          }
        }}
      >
        <div className="hairline-b flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3.5">
          <span id={titleId} className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="pinned-draft-title">
            {what}
            {d.subject && <span className="font-normal text-muted-foreground"> · {d.subject}</span>}
          </span>
          <DraftPin pinned onClick={() => unpinDraft(key)} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto" data-draft-scroll>
          <DraftFieldsForm d={d} accounts={accounts} showSubject={d.mode === "forward" || d.mode === "new"} />
          <ComposerFormatBar draftKey={key} id={formatId} />
          <RichBody draftKey={key} className="rt-measure block min-h-[132px] w-full px-3.5 pt-3 pb-3" />
          <DraftAttachments d={d} />
          <DraftSignature d={d} className="rt-measure px-3.5 pb-3" />
          <DraftTail d={d} aside={ccAdds.length ? <CcOthers draftKey={key} adds={ccAdds} /> : undefined} />
        </div>
        <div className="shrink-0">
          <AiProgress draftKey={key} />
          {/* plan 433: as inline; a reply that came in is read in its conversation, not from here */}
          <BeforeSend d={d} threadId={pinnedFrom} load />
          <div className="@container/foot flex items-center gap-1 px-2.5 pt-2 pb-2.5">
            <SendOrAsk d={d} onSend={(at) => void send(at)}>
              <SendButton d={d} onSend={(at) => void send(at)} className="mr-1.5 @max-[31rem]/foot:mr-0" />
              <DictateDraft
                draftKey={key}
                disabled={d.sending}
                before={
                  <>
                    <AiDraftButton draftKey={key} disabled={d.sending} testId="compose-ai" />
                    <FormatToggle controls={formatId} />
                    <AttachButton d={d} />
                  </>
                }
                after={
                  <>
                    <FindTime draftKey={key} disabled={d.sending} />
                    <LinkButton draftKey={key} disabled={d.sending} />
                    <SignatureMenu d={d} className="@max-[25rem]/foot:hidden" />
                    {/* as the inline composer's (plan 162, after ai162-r05): a narrow foot keeps one line; a problem saving always shows */}
                    <span className={cn("ml-auto flex min-w-0", !d.recovery && d.status !== "error" && "@max-[34rem]/foot:[&>*]:sr-only")} data-urgent={!!d.recovery || d.status === "error" || undefined} data-testid="draft-status-slot">
                      <SaveState d={d} />
                    </span>
                    <span className="flex gap-0.5">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("compose.discard")} onClick={() => void discard()} data-testid="compose-discard" disabled={d.sending} className="text-muted-foreground hover:text-foreground">
                              <Trash2 />
                            </Button>
                          }
                        />
                        <TooltipContent>{t("compose.discard")}</TooltipContent>
                      </Tooltip>
                    </span>
                  </>
                }
              />
            </SendOrAsk>
          </div>
        </div>
        {drop.layer}
        <DraftCommandsHost draftKey={key} root={rootRef} send={(at) => void send(at)} discard={() => void discard()} sending={d.sending} />
      </form>
    </section>
  );
}
