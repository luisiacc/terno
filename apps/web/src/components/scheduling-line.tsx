import { schedulingLine, type SchedulingAction } from "@terno/client/scheduling";
import { t, type TextKey } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CalendarDays } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useLayoutEffect, useRef } from "react";
import { openEventFromMail } from "~/calendar/from-mail";
import { addTime, removeTime, replyYes, suggestTimes, updateTime, useScheduling } from "~/calendar/mail-scheduling";

const LABEL = { add: "scheduling.add", suggest: "scheduling.suggest", update: "scheduling.update", remove: "scheduling.remove", reply: "actions.reply", open: "common.open" } as const satisfies Record<SchedulingAction, TextKey>;

/**
 * Plan 511: one line above the message that arranges something, where an invitation's line sits and with its look: when it
 * is on the reader's clock, how it sits in their calendar, and at most two things to do about it. Several times are a row
 * each, and one Suggest another time for all.
 */
export function SchedulingLine({ threadId }: { threadId: number }) {
  const shown = useScheduling((s) => s.byThread.get(threadId));
  const busy = useScheduling((s) => s.busy.has(threadId));
  const line = shown && schedulingLine(shown);
  // the pressed button goes as what it did shows: focus moves to what can be done next, never out of the page's order
  const section = useRef<HTMLElement>(null);
  const pressed = useRef(false);
  const says = line ? line.kind + line.actions.join() + line.rows.length : "";
  useLayoutEffect(() => {
    if (pressed.current && document.activeElement === document.body) section.current?.querySelector("button")?.focus();
    pressed.current = false;
  }, [says]);
  if (!shown || !line) return null;
  const { view } = shown;
  const several = line.rows.length > 1;
  const first = line.rows[0]!.option;
  const run = (action: SchedulingAction) => {
    if (action === "add") return addTime(threadId, first);
    if (action === "suggest") return suggestTimes(view, first);
    if (action === "update") return updateTime(threadId, first);
    if (action === "remove") return removeTime(threadId);
    if (action === "reply") return replyYes(view, view.options[0] ?? first);
    return view.event ? openEventFromMail(view.event) : undefined;
  };
  const buttons = line.actions.map((action, i) => (
    <Button key={action} size="sm" variant={i === 0 && !several ? "secondary" : "ghost"} disabled={busy} focusableWhenDisabled data-testid={`scheduling-${action}`} onClick={() => void run(action)}>
      {t(LABEL[action])}
    </Button>
  ));
  return (
    <section ref={section} onClickCapture={() => (pressed.current = true)} aria-label={t("scheduling.label")} data-testid="scheduling-line" data-kind={line.kind} className="mb-3 flex flex-col gap-1 border-b border-border pb-2.5 text-sm">
      {line.rows.map((row, i) => (
        <div key={row.option.startMs} className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-testid="scheduling-row">
          <p className="flex min-w-0 items-center gap-2 tabular">
            <CalendarDays aria-hidden className={cn("size-4 shrink-0 text-muted-foreground", i > 0 && "invisible")} />
            <span className="min-w-0 wrap-anywhere">
              {line.lead && <span className="font-medium">{line.lead} · </span>}
              {row.when}
              {row.elsewhere && <span className="text-muted-foreground"> · {t("invitation.yourTime")}</span>}
              {line.note && <span className="text-muted-foreground"> · {line.note}</span>}
              {row.status && <span data-testid="scheduling-status" className={row.inTheWay ? undefined : "text-muted-foreground"}> · {row.status}</span>}
            </span>
          </p>
          {several && line.each && !row.option.window ? (
            <Button size="sm" variant={row.inTheWay ? "ghost" : "secondary"} className="ml-auto" disabled={busy} focusableWhenDisabled aria-label={t(line.each === "add" ? "scheduling.addTime" : "scheduling.updateTo", { when: row.when })} data-testid={`scheduling-${line.each}`} onClick={() => void (line.each === "add" ? addTime : updateTime)(threadId, row.option)}>
              {t(LABEL[line.each])}
            </Button>
          ) : (
            !several && <div className={cn("ml-auto flex flex-wrap items-center gap-1", buttons.length > 1 && "-mr-2.5")}>{buttons}</div>
          )}
        </div>
      ))}
      {several && buttons.length > 0 && <div className="flex justify-end">{buttons}</div>}
    </section>
  );
}
