// Plan 531: the foot of the event card. What its guests know, and the buttons that tell them or add the event. Pressed,
// Send lifts away with its note, and how it went is said in the same place: a line like the card's others, icon and words.
import type { CalendarInviteState } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Spinner } from "@terno/ui/components/spinner";
import { cn } from "@terno/ui/lib/utils";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DrawnTick } from "~/components/drawn-tick";
import { useComing, useThereAtFirst } from "./coming";
import { sendInvites, useEventForm } from "./state";

const MOVE = "transition-[opacity,translate,scale,filter,visibility] duration-fast ease-motion";
// the one coming in waits for the other to be going
const COMING = "delay-(--motion-after-fast)";
const GONE = "invisible opacity-0 blur-[2px]";
const ALERTS: readonly (CalendarInviteState | null)[] = ["failed", "uncertain", "partial"];

export function CardFoot({ shown, fresh, state, from, guests, sendable, untitled, blocked, keep }: {
  shown: boolean; fresh: boolean; state: CalendarInviteState | null; from: string; guests: number; sendable: boolean; untitled: boolean; blocked: boolean; keep: () => void;
}) {
  const { sending, told, incompleteGuest } = useEventForm();
  // what the foot said as Send was pressed: it leaves as it was, and keeps the foot's height so the card never moves
  const [asked, setAsked] = useState<{ note: string | null; send: string; fresh: boolean; update: boolean; keyed: boolean } | null>(null);
  const saying = useRef<HTMLDivElement>(null);
  // until the event changes again or a message fails (every guest taken off and told: no state is left)
  const away = !!asked && (!!sending || (!!told && (state === null || state === "sending" || state === "sent")));
  // over for good: the event as it was again doesn't bring it back
  if (asked && !away) setAsked(null);
  useLayoutEffect(() => {
    if (away && asked?.keyed) saying.current?.focus({ preventScroll: true });
  }, [away, asked]);
  const open = shown && !!(fresh || state || sendable || away);
  const there = useThereAtFirst(open);
  if (!open) return null;

  const done = away && !sending && state !== "sending";
  const now = {
    note: state && (state === "sent" ? t("calendar.invites.state.sent", { from }) : t(`calendar.invites.state.${state}`)),
    send: t(state === "changed" ? "calendar.invites.sendUpdate" : state === "unsent" ? "calendar.invites.send" : "calendar.invites.sendAgain"),
    fresh,
  };
  const { note, send, fresh: adding } = away ? asked : now;
  const words = () => !guests ? t("calendar.invites.told.removed") : t(asked?.update ? "calendar.invites.told.update" : "calendar.invites.told.invite", { count: guests });
  return (
    // a key's Send is answered at once (plan 460)
    <Foot there={there} className={cn("grid max-h-[30dvh] shrink-0 items-center overflow-auto border-t border-hairline px-4 py-2 *:col-start-1 *:row-start-1", asked?.keyed && "**:transition-none!")}>
      <div inert={away} className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {untitled && !away ? <p className="mr-auto min-w-0 flex-1 basis-32 wrap-anywhere text-xs text-destructive" role="alert" data-testid="calendar-title-needed">{t("calendar.invites.titleNeeded")}</p>
          : note && <p className={cn("mr-auto min-w-0 flex-1 basis-32 wrap-anywhere text-xs text-muted-foreground", MOVE, away && [GONE, "-translate-y-1.5"])}
            {...(!away && { "data-testid": "calendar-invites", "data-state": state, role: ALERTS.includes(state) ? "alert" : "status" })}>{note}</p>}
        <span className={cn("flex flex-wrap justify-end gap-2 empty:hidden", MOVE, away && [GONE, "scale-95"])}>
          {(sendable || away) && <Button size="sm" disabled={!away && (blocked || incompleteGuest)}
            // Keep the chip field expanded until click. Send saves it, a cancelled press leaves it focused.
            data-testid="calendar-send-invites" onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              setAsked({ ...now, update: state === "changed", keyed: e.detail === 0 });
              void sendInvites();
            }}>{send}</Button>}
          {adding && <Button size="sm" variant={sendable || away ? "outline" : "default"} disabled={!away && blocked}
            data-testid="calendar-keep" onMouseDown={(e) => e.preventDefault()} onClick={keep}>{t("calendar.addEvent")}</Button>}
        </span>
      </div>
      {away && <div ref={saying} tabIndex={-1} role="status" data-testid="calendar-invites" data-state={done ? "sent" : "sending"}
        className={cn("flex min-w-0 items-center gap-2.5 text-sm outline-none starting:translate-y-1.5 starting:opacity-0 starting:blur-[2px]", MOVE, COMING)}>
        <span className="grid size-4 shrink-0 place-items-center *:col-start-1 *:row-start-1">
          <Spinner aria-hidden className={cn("size-3.5 text-muted-foreground", MOVE, done && [GONE, "scale-75 **:[animation-play-state:paused]"])} />
          {done && <DrawnTick className="size-4 text-success-ink" />}
        </span>
        <span className="grid min-w-0 flex-1 *:col-start-1 *:row-start-1">
          <span className={cn("text-muted-foreground", MOVE, done && [GONE, "-translate-y-1.5"])}>{t("calendar.invites.state.sending")}</span>
          {done && <span className={cn("wrap-anywhere starting:translate-y-1.5 starting:opacity-0 starting:blur-[2px]", MOVE, COMING)}>{words()}</span>}
        </span>
      </div>}
    </Foot>
  );
}

const Foot = ({ there, className, children }: { there: boolean; className: string; children: ReactNode }) =>
  <div data-testid="calendar-card-foot" className={cn(className, useComing(there))}>{children}</div>;
