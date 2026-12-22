import { schedulingLine, type CheckedTime, type SchedulingAction, type SchedulingRow } from "@terno/client/scheduling";
import type { TimeOption } from "@terno/core";
import { t, type TextKey } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { IconButton } from "@terno/ui/components/icon-button";
import { Spinner } from "@terno/ui/components/spinner";
import { CalendarDays, Pencil, Plus } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useLayoutEffect, useRef, useState } from "react";
import { openEventFromMail } from "~/calendar/from-mail";
import { addTime, focusLanding, removeTime, replyYes, suggestTimes, updateTime, useScheduling, useSchedulingWait } from "~/calendar/mail-scheduling";
import { leaveCopy } from "~/lib/flash";
import { openedByKey } from "~/lib/input-way";
import { AI_ACTIONS, CALENDAR_CARD } from "./ai-card";
import { DrawnTick } from "./drawn-tick";
import { SchedulingCheck } from "./scheduling-check";

const LABEL = { add: "scheduling.add", suggest: "scheduling.suggest", update: "scheduling.update", remove: "scheduling.remove", reply: "scheduling.replyYes", open: "common.open" } as const satisfies Record<SchedulingAction, TextKey>;

/**
 * Plan 511: one line above the message that arranges something, on an invitation's card and in its place: when it is on the
 * reader's clock, how it sits in their calendar, and at most two things to do about it, under the words where they don't
 * fit beside them. Several times are a row each, and one Suggest another time for all. Plan 514: when the time can be read
 * another way, the sender's words are under it, and Add opens the time to check first; any one time can be put right so.
 * Plan 523: a time already in the calendar is opened; the match is a guess, so a quiet plus still adds it, checked first.
 */
export function SchedulingLine({ threadId }: { threadId: number }) {
  const shown = useScheduling((s) => s.byThread.get(threadId));
  const pressing = useScheduling((s) => s.busy.has(threadId));
  // plan 515: a newer message is being read, and what shows may be an older one's: it takes no press until it's read
  const reading = useScheduling((s) => s.reading.get(threadId));
  const busy = pressing || reading !== undefined;
  const line = shown && schedulingLine(shown);
  // plan 538: put in the calendar here, the line's words give way to it and a tick is drawn; by a key it's there at once
  const [added, setAdded] = useState<{ keyed: boolean } | null>(null);
  const saved = line?.kind === "saved" ? added : null;
  const coming = saved && !saved.keyed && "transition-opacity duration-fast delay-(--motion-after-fast) ease-motion starting:opacity-0";
  // what a press or its Undo did shows: focus that fell out of the page goes to what can be done next, or the conversation
  const section = useRef<HTMLElement>(null);
  const says = line ? line.kind + line.actions.join() + line.rows.length : "";
  useLayoutEffect(() => {
    // while it's on its way, what's next isn't there yet
    if (busy || !focusLanding.wanted(threadId)) return;
    const next = section.current?.querySelector<HTMLElement>("button:not([inert] button)");
    if (next) next.focus();
    else focusLanding.park(threadId);
  }, [says, busy, threadId]);
  useLayoutEffect(() => added ? useScheduling.subscribe((s, was) => {
    const [now, then] = [s, was].map((at) => at.byThread.get(threadId)?.view.kind);
    if (now === then) return;
    if (then === "saved") setAdded(null);
    // heard before React draws: a copy of what the line said fades where it was
    else if (now === "saved" && !added.keyed) for (const row of section.current?.querySelectorAll<HTMLElement>("[data-testid=scheduling-row]") ?? []) leaveCopy(row, { inFlow: true });
  }) : undefined, [added, threadId]);
  if (!shown || !line) return null;
  const { view } = shown;
  const several = line.rows.length > 1;
  const first = line.rows[0]!.option;
  const press = (run: () => unknown) => () => {
    focusLanding.want(threadId);
    void run();
  };
  const change = (action: "add" | "update", option: TimeOption, seen = view) => async (checked?: CheckedTime) => {
    setAdded({ keyed: openedByKey() });
    await (action === "add" ? addTime : updateTime)(threadId, seen, option, checked);
    // it couldn't be, or its calendar is still to be picked: one saved later isn't this press's
    if (useScheduling.getState().byThread.get(threadId)?.view.kind !== "saved") setAdded(null);
  };
  const run = (action: SchedulingAction) => {
    if (action === "add" || action === "update") return change(action, first)();
    if (action === "suggest") return suggestTimes(view, first);
    if (action === "remove") return removeTime(threadId, view);
    if (action === "reply") return replyYes(view, view.options[0] ?? first);
    return line.opens ? openEventFromMail(line.opens) : undefined;
  };
  /** Add or Update, from a button that opens the time to check first */
  const checked = (action: "add" | "update", option: TimeOption, button: React.ReactElement) => (
    <SchedulingCheck view={view} option={option} label={t(LABEL[action])} waiting={busy} trigger={button} onDone={(c, seen) => press(() => change(action, option, seen)(c))()} />
  );
  const button = (action: SchedulingAction) => {
    const plain = (
      <Button key={action} size="sm" variant="outline" className="text-foreground" disabled={busy} focusableWhenDisabled data-testid={`scheduling-${action}`} onClick={line.quote && (action === "add" || action === "update") ? undefined : press(() => run(action))}>
        {t(LABEL[action])}
      </Button>
    );
    return line.quote && (action === "add" || action === "update") ? <span key={action} className="contents">{checked(action, first, plain)}</span> : plain;
  };
  /** what's there already is opened; adding it anyway is on purpose, so its time is checked first */
  const again = ({ option, when }: SchedulingRow) =>
    checked("add", option, <IconButton label={several ? t("scheduling.addNewAt", { when }) : t("scheduling.addNew")} size="icon-sm" disabled={busy} focusableWhenDisabled data-testid="scheduling-add-new"><Plus aria-hidden /></IconButton>);
  const buttons = line.actions.map(button);
  if (!several && line.rows[0]!.opens) buttons.push(<span key="again" className="contents">{again(line.rows[0]!)}</span>);
  // one time to add or move, read for sure: it can still be put right first
  const fixable = !several && !line.quote && line.actions.find((a): a is "add" | "update" => a === "add" || a === "update");
  if (fixable) buttons.push(<span key="change" className="contents">{checked(fixable, first, <IconButton label={t("scheduling.change")} size="icon-sm" disabled={busy} focusableWhenDisabled data-testid="scheduling-change"><Pencil aria-hidden /></IconButton>)}</span>);
  return (
    <section ref={section} aria-label={t("scheduling.label")} aria-busy={reading !== undefined || undefined} data-testid="scheduling-line" data-kind={line.kind} className={cn(CALENDAR_CARD, "relative flex flex-col gap-1.5")}>
      {line.rows.map((row, i) => (
        // several times share their columns: a long one wraps its words, never its button
        <div key={row.option.startMs} className={several ? "grid min-h-7 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3" : "flex min-h-7 flex-wrap items-center gap-y-2"} data-testid="scheduling-row">
          <p className="mr-auto flex min-w-0 items-center gap-2 tabular">
            {saved ? <DrawnTick className={cn("size-4 shrink-0 text-success-ink", saved.keyed && "transition-none! **:transition-none!")} /> : <CalendarDays aria-hidden className={cn("size-4 shrink-0 text-muted-foreground", i > 0 && "invisible")} />}
            <span key={saved ? "saved" : "time"} className={cn("min-w-0 wrap-anywhere", coming)}>
              {line.lead && <span className="font-medium">{line.lead} · </span>}
              {row.when}
              {row.elsewhere && <span className="text-muted-foreground"> · {row.elsewhere}</span>}
              {line.note && <span className="text-muted-foreground"> · {line.note}</span>}
              {row.status && <span data-testid="scheduling-status" className={row.inTheWay ? undefined : "text-muted-foreground"}> · {row.status}</span>}
            </span>
          </p>
          {several && row.opens ? (
            <div className={cn(AI_ACTIONS, "justify-end")}>
              <Button size="sm" variant="outline" className="text-foreground" disabled={busy} focusableWhenDisabled aria-label={t("scheduling.openAt", { when: row.when })} data-testid="scheduling-open" onClick={press(() => openEventFromMail(row.opens!))}>
                {t("common.open")}
              </Button>
              {again(row)}
            </div>
          ) : several && line.each && !row.option.window ? (
            line.quote ? (
              checked(line.each, row.option, <Button size="sm" variant="outline" className="text-foreground" disabled={busy} focusableWhenDisabled aria-label={t(line.each === "add" ? "scheduling.addTime" : "scheduling.updateTo", { when: row.when })} data-testid={`scheduling-${line.each}`}>{t(LABEL[line.each])}</Button>)
            ) : (
              <Button size="sm" variant="outline" className="text-foreground" disabled={busy} focusableWhenDisabled aria-label={t(line.each === "add" ? "scheduling.addTime" : "scheduling.updateTo", { when: row.when })} data-testid={`scheduling-${line.each}`} onClick={press(() => change(line.each!, row.option)())}>
                {t(LABEL[line.each])}
              </Button>
            )
          ) : (
            !several && <div key={saved ? "saved" : "time"} className={cn(AI_ACTIONS, "pl-6", coming)}>{buttons}</div>
          )}
        </div>
      ))}
      {/* a newer message is being read: it says so where the words to check go, and those may be the older message's (plan 515) */}
      {reading === "ai" ? (
        <p data-testid="scheduling-reading" aria-hidden className="pl-6 text-sm text-muted-foreground">{t("scheduling.readingReply")}</p>
      ) : (
        line.quote && <p data-testid="scheduling-quote" className="pl-6 text-sm text-muted-foreground wrap-anywhere">“{line.quote}”</p>
      )}
      {several && buttons.length > 0 && <div className={cn(AI_ACTIONS, "pl-6")}>{buttons}</div>}
    </section>
  );
}

/**
 * Plan 523: an email its AI is still reading, with no line yet: said in the message's header, before its date. Four in ten of
 * these reads find nothing, so it takes no height: nothing under it moves as it comes and goes. Where there's no room for its
 * words they wrap out of its one line, and the spinner is left; in a narrow reader the address beside it (`data-scheduling-wait`)
 * goes first. For the eyes alone: `SchedulingStatus` says it.
 */
export function SchedulingWait() {
  return (
    <span aria-hidden data-scheduling-wait data-testid="scheduling-wait" className="ml-auto flex h-4 min-w-3.5 shrink-[9999] flex-wrap items-center justify-end gap-x-1.5 overflow-hidden text-xs/4 text-muted-foreground">
      <Spinner aria-hidden className="size-3.5" />
      <span className="self-baseline whitespace-nowrap">{t("scheduling.checking")}</span>
    </span>
  );
}

/** Said to a screen reader from one region that stays, outside the busy line and every message (plan 515; plan 523, Astra's critique). */
export function SchedulingStatus({ threadId }: { threadId: number }) {
  const wait = useSchedulingWait(threadId);
  return <p role="status" data-testid="scheduling-said" className="sr-only">{wait === null ? "" : t(wait === "reply" ? "scheduling.readingReply" : "scheduling.checking")}</p>;
}
