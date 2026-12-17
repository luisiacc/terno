import { defaultRemindAt, type FollowupRow, type MessageDetail, type ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Popover, PopoverContent } from "@terno/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { ArrowRight, CalendarClock, ChevronDown, Clock } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { focusReader } from "~/lib/pane-focus";
import { useOpenedByKey } from "~/lib/input-way";
import { followupsOffered } from "~/lib/ai";
import { useCanDraft } from "~/lib/ai-draft-state";
import { laterPresets } from "~/lib/dated";
import { actOnFollowup, followupLine, followupWhen, mayHaveArrived, owedLate } from "~/lib/followups";
import { useDrafts } from "~/lib/drafts";
import { presetLabel, presetWhen } from "~/lib/reminders";
import { revealSummaryMessage } from "~/lib/summaries";
import { nudge, nudgeDraft, nudgeState, openNudge } from "~/lib/followup-nudge";
import { useAiDraft } from "~/lib/ai-draft";
import { offerTip, usePendingTip } from "~/lib/tips";
import { useApp } from "~/state/app";
import { useFollowups } from "~/state/followups";
import { AI_ACTIONS, AI_CARD, AI_GLYPH, AI_HEADER, AI_PAD, AI_TITLE, messageSource } from "./ai-card";
import FollowupsTip from "./followups-tip";
import { WhenForm } from "./when-fields";

/**
 * Plan 161: the line in the AI suggestions' anatomy. Pass 3: on their card too, as Reply ready is (plan 148 left a card out
 * of its scope; raters read the bare line as mail metadata): the fact is the title ("Waiting for Arjun’s reply", plan 162), when it
 * comes back is under it, then the buttons, the source, and who found it at the row's end. A wait's only: a promise of yours
 * is on the reader's line (plan 210, iteration 3).
 */
function Line({ row, messages }: { row: FollowupRow; messages: readonly MessageDetail[] }) {
  // plan 147: a follow-up stays readable when its key goes; a nudge is a draft, and can't be written
  const canNudge = useCanDraft({ threadId: row.threadId });
  const mine = useApp((s) => s.accounts).map((a) => a.email);
  // the nudge Write a follow-up made, still a draft: the line offers it rather than another
  const drafted = useDrafts((s) => nudgeDraft(row.id, s.drafts) !== null);
  // plan 162 (after ai162-r03): "Open your follow-up" only once it has words; while the composer asks or writes, the
  // card says so and takes you to that draft (it offered to open it over an empty body)
  const nudging = useAiDraft((s) => (drafted ? nudgeState(s.sessions[nudgeDraft(row.id) ?? ""]?.phase) : null));
  return <FollowupCardView row={row} messages={messages} mine={mine} canNudge={canNudge} drafted={drafted} nudging={nudging} />;
}

/**
 * A follow-up's card from props alone (plan 297: the setup step draws it with a sample row): `mine` the accounts'
 * addresses; `canNudge`, a reminder can be written (`useCanDraft`); `drafted`, the one written is still a draft, and
 * `nudging` where its writing is (`nudgeState`), null with none.
 */
export function FollowupCardView({ row, messages, mine, canNudge, drafted, nudging }: { row: FollowupRow; messages: readonly MessageDetail[]; mine: readonly string[]; canNudge: boolean; drafted: boolean; nudging: ReturnType<typeof nudgeState> | null }) {
  // plan 280 (§6): a promise of theirs that may have been kept asks first, and offers no reminder
  const theirs = row.kind === "theirs";
  const arrived = mayHaveArrived(row, messages);
  const name = row.personName?.split(/\s+/)[0] || row.personEmail?.split("@")[0] || t("followup.someone");
  const line = arrived === "wrote" ? t("followup.theirsWroteSince", { name }) : arrived === "notice" ? t("followup.theirsMayHaveArrived") : followupLine(row);
  // a reminder only for a firm one that's late, and no service said it arrived; the QA panel: their mail since asks
  // first (Done leads) but keeps the reminder, since their mail is often about something else
  const offersNudge = !theirs || (row.state === "due" && row.firm !== false && arrived !== "notice");
  // the one filled button is the likeliest step: Done when something says it may have come, else the reminder
  const doneFirst = theirs && arrived !== null;
  const nudgeVariant = doneFirst ? "outline" : "default";
  const nudgeTone = doneFirst ? "text-foreground" : undefined;
  // when it comes back
  const when = followupWhen(row);
  const now = new Date();
  // any moment ahead
  const later = laterPresets({ before: null, limit: null }, now.getTime());
  // the QA panel: the mail the card speaks of: the service's notice it asks about, the debtor's mail that gave it its day, or the promise's own
  const target = [arrived === "notice" ? row.arrivedHint : null, row.movedBy, row.messageId].find((id) => id != null && messages.some((m) => m.id === id)) ?? row.messageId;
  const source = messageSource(messages, target, mine);
  const laterRef = useRef<HTMLButtonElement>(null);
  // Later can put the wait out of view. Keep focus in the conversation if the trigger still owns it.
  useLayoutEffect(() => {
    const button = laterRef.current;
    return () => {
      if (button && button === document.activeElement) focusReader(button.closest("[data-testid=reader]"));
    };
  }, []);
  // its own moment starts where the reminder's own picker does (plan 87): the next sensible moment, never one already past
  const [picking, setPicking] = useState(false);
  // plan 460: "Pick date & time…" chosen by Enter opens its picker at once
  const pickingStill = useOpenedByKey(picking);
  return (
    <div data-testid="followup-line" data-kind={row.kind} data-state={row.state} data-firm={theirs ? String(row.firm !== false) : undefined} data-arrived={arrived ?? undefined} className={cn(AI_CARD, AI_PAD)}>
      {/* the news first, at the text's size: it's what the card is */}
      <p data-testid="followup-header" className={AI_HEADER}>
        <Clock aria-hidden className={cn(AI_GLYPH, "text-sm")} />
        <span data-testid="followup-text" className={cn(AI_TITLE, "text-sm")}>{line}</span>
      </p>
      {/* plan 280: a promise of theirs says what it is ("Alex promised to send you the contract") under the question */}
      {arrived !== null && <p data-testid="followup-promised" className="text-sm text-muted-foreground">{followupLine(row)}</p>}
      {/* plan 355 (the owner: "less tall"): when it comes back, where it came from and who found it, one quiet line above the
          buttons, on every card (the QA panel's rule: never beside the buttons on one card and below on another). The
          source is named ("Your message, Oct 22"), its words (the quote) on hover; nothing when it's the one message on
          screen. The second QA round: late for certain, the day in the list's owed ink (it went grey where you act) */}
      {(when || source !== null) && (
        <div data-testid="followup-meta" className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground tabular">
          {when && <span data-testid="followup-due" className={cn(owedLate(row) && arrived === null && "text-draft-foreground")}>{when}</span>}
          {when && source !== null && <span aria-hidden>·</span>}
          {source !== null && (
            <Tooltip>
              {/* link-style, its text on the line; still a 28 px target */}
              <TooltipTrigger render={<Button variant="link-secondary" size="xs" data-testid="followup-go" className="h-7 text-sm font-normal" onClick={() => revealSummaryMessage(target)} />}>
                {source}
                <ArrowRight aria-hidden />
              </TooltipTrigger>
              {row.quote && target === row.messageId && <TooltipContent data-testid="followup-quote">{row.quote}</TooltipContent>}
            </Tooltip>
          )}
        </div>
      )}
      <div className={cn(AI_ACTIONS, "mt-2")} data-testid="followup-actions">
        {/* plan 280: Done first for a promise of theirs (the QA panel: "Received" was wrong for a call or an answer) */}
        {theirs && (
          <Button size="sm" variant={doneFirst ? "default" : "outline"} className={doneFirst ? undefined : "text-foreground"} data-testid="followup-done" onClick={() => void actOnFollowup(row, "done")}>
            {t("followup.done")}
          </Button>
        )}
        {!offersNudge ? null : drafted && nudging === "writing" ? (
          // plan 162 (after ai162-r05): its words without a spinner: the composer's "Writing…" is the one working mark
          <Button size="sm" variant="outline" className="text-foreground" data-testid="followup-nudging" aria-disabled onClick={() => void openNudge(row.id)}>{t("followup.nudging")}</Button>
        ) : drafted && nudging === "waiting" ? (
          <Button size="sm" variant={nudgeVariant} className={nudgeTone} data-testid="followup-nudge" onClick={() => void openNudge(row.id)}>{t("followup.nudge")}</Button>
        ) : drafted ? (
          <Button size="sm" variant={nudgeVariant} className={nudgeTone} data-testid="followup-open-nudge" onClick={() => void openNudge(row.id)}>{t("followup.openNudge")}</Button>
        ) : (
          canNudge && <Button size="sm" variant={nudgeVariant} className={nudgeTone} data-testid="followup-nudge" onClick={() => void nudge(row)}>{t("followup.nudge")}</Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button ref={laterRef} size="sm" variant="outline" className="text-foreground" data-testid="followup-later" />}>
            {t("followup.later")}
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          {/* pass 3: as wide as what it holds (it was the trigger's 128 px, and clipped its labels): BoardUI's label and
              shortcut row, the moment each resolves to in the shortcut's place, and nothing in it shrinks */}
          <DropdownMenuContent align="start" className="w-max" data-testid="followup-later-menu">
            {later.map((p) => (
              <DropdownMenuItem key={p.id} data-testid={`followup-later-${p.id}`} onClick={() => void actOnFollowup(row, "later", p.at)}>
                <span className="whitespace-nowrap">{presetLabel(p.id)}</span>
                <DropdownMenuShortcut data-testid="followup-later-when" className="tracking-normal whitespace-nowrap tabular-nums">{presetWhen(p, now.getTime())}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
            {/* plan 162: any moment, with the reminder's own date and time (plan 87): the four presets couldn't say one */}
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="followup-later-pick" onClick={() => setPicking(true)}>
              <CalendarClock aria-hidden />
              <span className="whitespace-nowrap">{t("remind.pick")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Popover open={picking} onOpenChange={(open) => { setPicking(open); if (!open) laterRef.current?.focus({ preventScroll: true }); }}>
          <PopoverContent still={pickingStill} anchor={laterRef} align="start" className="w-80" data-testid="followup-later-custom" aria-label={t("followup.later")}>
            <WhenForm
              start={defaultRemindAt(new Date())}
              testPrefix="followup-later"
              submit={t("dated.laterSet")}
              onSet={(at) => {
                setPicking(false);
                laterRef.current?.focus({ preventScroll: true });
                void actOnFollowup(row, "later", at);
              }}
            />
          </PopoverContent>
        </Popover>
        {/* a nudge's dismissal keeps its words and weight: it isn't a task; a promise of theirs read wrong is Not a promise */}
        <Button size="sm" variant="outline" className="text-foreground" data-testid="followup-dismiss" onClick={() => void actOnFollowup(row, "dismiss")}>
          {t(theirs ? "followup.notAPromise" : "followup.dismiss")}
        </Button>
      </div>
    </div>
  );
}

const NO_ROWS: readonly FollowupRow[] = [];

/** Plan 485: in Follow-ups you can manage a wait at once. Elsewhere it appears one local day before it's due. */
function readerFollowups(rows: readonly FollowupRow[] | undefined, list: boolean, now: number) {
  let next = Infinity;
  if (list || !rows) return { shown: rows, next };
  const shown = rows.filter((row) => {
    if (row.kind !== "awaiting" || row.state !== "open") return true;
    const due = new Date(row.dueAt);
    const at = due.setDate(due.getDate() - 1);
    if (!Number.isFinite(at) || at <= now) return true;
    next = Math.min(next, at);
    return false;
  });
  return { shown, next };
}

export interface FollowupCards {
  tip: FollowupRow | undefined;
  waits: readonly FollowupRow[];
}

/** The reader's cards and header count share one selection. Only a fresh, visible follow-up can supply the tip. */
export function useFollowupCards(detail: ThreadDetail): FollowupCards {
  const enabled = useApp((s) => followupsOffered(s, detail.thread.accountId));
  const rows = useFollowups((s) => s.byThread.get(detail.thread.id));
  const list = useApp((s) => s.followups);
  const active = enabled && !detail.thread.inTrash && !detail.thread.inSpam ? rows : undefined;
  // A new snapshot (including Undo) needs its own reading, even if the old wait never woke.
  const [clock, setClock] = useState(() => ({ rows: active, now: Date.now() }));
  if (clock.rows !== active) setClock({ rows: active, now: Date.now() });
  const { shown, next } = readerFollowups(active, list, clock.now);

  // A conversation can stay open across the boundary, even with its cards collapsed. Later can be months away.
  useEffect(() => {
    if (next === Infinity) return;
    const wake = () => setClock({ rows: active, now: Date.now() });
    const timer = setTimeout(wake, Math.min(2 ** 31 - 1, Math.max(0, next - Date.now())));
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [next, active, clock]);
  return { tip: shown?.find((r) => !r.fromScan), waits: shown?.filter((r) => r.kind === "awaiting" || r.kind === "theirs") ?? NO_ROWS };
}

/**
 * Plan 142 §7: a quiet card for each wait in this conversation, above its summary; plan 280, for each promise of theirs. Plan 210 (iteration 3, Codex revision
 * 10): a promise of yours is one of the conversation's items, on the reader's line with its dated ones (`ThreadItems`); a
 * nudge (waiting on their reply) isn't a task, and keeps its card here.
 */
export default function ThreadFollowups({ detail, cards }: { detail: ThreadDetail; cards: FollowupCards }) {
  const { waits } = cards;
  const tipFor = usePendingTip("followups-first");
  const fresh = cards.tip !== undefined;
  useEffect(() => {
    if (fresh) offerTip("followups-first", detail.thread.id);
  }, [fresh, detail.thread.id]);
  const tip = tipFor === detail.thread.id ? cards.tip : undefined;
  if (!waits.length && !tip) return null;
  return (
    // no hairline of its own: the message's divider under it would make two
    <section className="mb-4 space-y-3" aria-label={t("followups.title")} data-testid="thread-followups">
      {waits.map((row) => (
        <Line key={row.id} row={row} messages={detail.messages} />
      ))}
      {tip && <FollowupsTip kind={tip.kind} name={tip.personName?.split(/\s+/)[0] || null} />}
    </section>
  );
}
