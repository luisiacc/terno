import { invitationKey, invitationLine, pendingKey, type InvitationLine } from "@terno/client/invitations";
import { INVITATION_ANSWERS, type InvitationAnswer, type InvitationView, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { CalendarDays, Check, Settings2 } from "@terno/ui/icons";
import { useEffect, useId, useState } from "react";
import { useCalendarOfferHoldsTip } from "~/calendar/calendar-offer";
import { answerInvitation, useInvitations, useInvitationsRead } from "~/lib/invitations";
import { offerTip, tipShown, usePendingTip } from "~/lib/tips";
import { useApp } from "~/state/app";
import { CALENDAR_CARD } from "./ai-card";
import { Tip } from "./tip";
import { TipPicture, TipRow } from "./tip-picture";

const ANSWER_LABEL = { accepted: "invitation.accept", tentative: "invitation.maybe", declined: "invitation.decline" } as const;

type Shown = Pick<MessageDetail, "id" | "threadId" | "from" | "attachments" | "isTrash" | "isSpam">;

/**
 * Plans 464 and 467 (the owner's review): one line above a message's body, only where Terno's email answer is the one
 * that counts: when the event is in the reader's time, and Accept, Maybe and Decline. The body already says what, where
 * and who, so the line doesn't repeat it; what shows is `invitationLine`'s, shared with the phone. The conversation reads
 * its invitations, and so does a message with a calendar part as it unfolds (`useInvitationsRead`); this draws what was read. An answer can't be taken back, only changed (as Mail
 * and Calendar): a pick sends at once, and picking another later sends that.
 */
export function InvitationCards({ message }: { message: Shown }) {
  useInvitationsRead(message.threadId, invitationKey(message));
  const views = useInvitations((s) => s.byThread.get(message.threadId));
  const pending = useInvitations((s) => s.pending);
  if (!views) return null;
  return views
    .filter((v) => v.messageId === message.id)
    .map((v) => {
      const picked = pending.get(pendingKey(message.threadId, v)) ?? null;
      const line = invitationLine(v, message, picked);
      return line && <InvitationCard key={v.attachmentId} threadId={message.threadId} view={v} line={line} busy={picked !== null} />;
    });
}

function InvitationCard({ threadId, view: v, line, busy }: { threadId: number; view: InvitationView; line: InvitationLine; busy: boolean }) {
  const { when, answer } = line;
  const anchor = useId();
  // the same answer again sends nothing, nor another while one is on its way (the engine refuses it too)
  const pick = (next: InvitationAnswer) => {
    if (next !== answer && !busy) void answerInvitation(threadId, v, next);
  };
  return (
    <section data-invitation={anchor} data-testid="invitation-card" data-status={v.status} aria-label={t("invitation.label")} className={CALENDAR_CARD}>
      <div className="flex min-h-7 flex-wrap items-center gap-y-2">
        <p data-testid="invitation-when" className="mr-auto flex min-w-0 items-center gap-2 text-foreground tabular">
          <CalendarDays aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            {when?.main}
            {when?.allDay && <span className="text-muted-foreground"> · {t("invitation.allDay")}</span>}
            {when?.elsewhere && <span className="text-muted-foreground"> · {t("invitation.yourTime")}</span>}
          </span>
        </p>
        {line.canAnswer ? (
          <ToggleGroup
            aria-label={t("invitation.answer")}
            value={answer ? [answer] : []}
            onValueChange={(next: string[]) => next[0] && pick(next[0] as InvitationAnswer)}
            variant="segmented"
            className="ml-6"
            data-testid="invitation-answers"
          >
            {INVITATION_ANSWERS.map((a) => (
              <ToggleGroupItem key={a} value={a} data-testid={`invitation-${a}`} className="px-3 text-xs">
                {t(ANSWER_LABEL[a])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : (
          line.overtaken && <p data-testid="invitation-note" className="pl-6 text-muted-foreground">{line.overtaken}</p>
        )}
      </div>
      {v.route === "email" && line.canAnswer && <CalendarTip attachment={v.attachmentId} anchor={anchor} />}
      {line.notes.map((n) => <p key={n} data-testid="invitation-note" className="mt-1 pl-6 text-muted-foreground">{n}</p>)}
    </section>
  );
}

function CalendarTip({ attachment, anchor }: { attachment: number; anchor: string }) {
  const [offered, setOffered] = useState(false);
  const selector = `[data-invitation="${anchor}"]`;
  const off = useApp((s) => s.settings != null && !s.settings.calendarEnabled && s.settings.tips);
  // plan 542: the sidebar's card says the same
  const held = useCalendarOfferHoldsTip();
  const target = usePendingTip("calendar-invitation");
  useEffect(() => {
    if (!off || held || tipShown("calendar-invitation")) return;
    // The reader can mount a folded or offscreen message before its line is visible.
    const line = document.querySelector(selector);
    if (!line) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry || entry.intersectionRatio < 1 || line.closest("[inert]")) return;
      observer.disconnect();
      setOffered(true);
      offerTip("calendar-invitation", attachment);
    }, { threshold: 1 });
    observer.observe(line);
    return () => observer.disconnect();
  }, [off, held, attachment, selector]);
  if (!offered || held || target !== attachment) return null;
  return (
    <Tip
      id="calendar-invitation"
      anchor={selector}
      ended={!off}
      reveal={false}
      side="bottom"
      title={t("calendar.tip.title")}
      body={t("calendar.tip.body")}
      picture={
        <TipPicture>
          <TipRow icon={<Settings2 />} label={t("common.settings")} />
          <TipRow className="ml-4" icon={<CalendarDays />} label={t("settings.tab.calendar")} active />
          <TipRow className="ml-8" icon={<Check />} label={t("settings.calendar.use")} />
        </TipPicture>
      }
    />
  );
}
