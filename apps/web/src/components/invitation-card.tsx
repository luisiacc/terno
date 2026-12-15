import { INVITATION_ANSWERS, type InvitationAnswer, type InvitationView, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { CalendarDays } from "@terno/ui/icons";
import { useEffect, useState } from "react";
import { eventWhen } from "~/lib/invitation-time";
import { answerInvitation, invitationKey, needInvitations, useInvitations } from "~/lib/invitations";

const ANSWER_LABEL = { accepted: "invitation.accept", tentative: "invitation.maybe", declined: "invitation.decline" } as const;

/**
 * Plan 464 (the owner's review): one line above a message's body, only where Terno's email answer is the one that
 * counts: when the event is in the reader's time, and Accept, Maybe and Decline. The body already says what, where and
 * who (Google's and iCloud's invitations carry it all), so the line doesn't repeat it. Gmail and Outlook get no line:
 * their calendars already hold the invitation. An answer can't be taken back, only changed (as Mail and Calendar): a
 * pick sends at once, and picking another later sends that.
 */
export function InvitationCards({ message }: { message: Pick<MessageDetail, "id" | "threadId" | "from" | "attachments" | "isTrash" | "isSpam"> }) {
  const key = invitationKey(message);
  // on showing, and when its parts or place change (the key): never on a re-render
  useEffect(() => {
    if (key) needInvitations(message.threadId);
  }, [key, message.threadId]);
  const views = useInvitations((s) => s.byThread.get(message.threadId));
  if (!key || !views) return null;
  const mine = views.filter((v) => v.messageId === message.id && shown(v));
  return mine.map((v) => <InvitationCard key={v.attachmentId} threadId={message.threadId} sender={message.from.email} view={v} />);
}

/**
 * To a guest where email is the answer: answerable, overtaken since this email (which the body can't know), or with an
 * answer that didn't surely go (never lost to a later state). Every other state its email says itself.
 */
const shown = (v: InvitationView) =>
  v.route === "email" && v.you !== null && (v.status === "open" || v.status === "updated" || v.status === "wasCancelled" || v.delivery === "failed" || v.delivery === "uncertain");

const OVERTAKEN = { updated: "invitation.status.updated", wasCancelled: "invitation.status.wasCancelled" } as const;

function InvitationCard({ threadId, sender, view: v }: { threadId: number; sender: string; view: InvitationView }) {
  // the pick shows at once; the backend's view takes over when it answers
  const [picked, setPicked] = useState<InvitationAnswer | null>(null);
  const when = eventWhen(v.start, v.end);
  const answer = picked ?? v.answer;
  const org = v.organizer;
  const notes = [
    // the answer goes to the organizer, who isn't always who sent the email (an assistant, a shared calendar): say so first
    v.canAnswer && org && org.email.toLowerCase() !== sender.toLowerCase() && t("invitation.answerTo", { who: org.name ? `${org.name} (${org.email})` : org.email }),
    !v.answer && v.earlierAnswer && t("invitation.earlier"),
    // with no answers left to pick, a failure says what happened without asking to pick again
    v.delivery && v.delivery !== "sent" && !picked && t(v.canAnswer || v.delivery === "sending" ? `invitation.delivery.${v.delivery}` : `invitation.delivery.${v.delivery}Closed`),
  ].filter((n): n is string => !!n);
  const overtaken = v.status === "updated" || v.status === "wasCancelled" ? t(OVERTAKEN[v.status]) : null;
  const pick = (next: InvitationAnswer) => {
    if (next === answer || picked) return;
    setPicked(next);
    void answerInvitation(threadId, v, next).finally(() => setPicked(null));
  };
  return (
    <section data-testid="invitation-card" data-status={v.status} aria-label={t("invitation.label")} className="mb-3 border-b border-border pb-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p data-testid="invitation-when" className="flex min-w-0 items-center gap-2 text-foreground tabular">
          <CalendarDays aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            {when?.main}
            {when?.allDay && <span className="text-muted-foreground"> · {t("invitation.allDay")}</span>}
            {when?.other && <span className="text-muted-foreground"> · {t("invitation.yourTime")}</span>}
          </span>
        </p>
        {v.canAnswer ? (
          <ToggleGroup
            aria-label={t("invitation.answer")}
            value={answer ? [answer] : []}
            onValueChange={(next: string[]) => next[0] && pick(next[0] as InvitationAnswer)}
            variant="segmented"
            className="ml-auto"
            data-testid="invitation-answers"
          >
            {INVITATION_ANSWERS.map((a) => (
              <ToggleGroupItem key={a} value={a} data-testid={`invitation-${a}`} className="px-3 text-xs">
                {t(ANSWER_LABEL[a])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : (
          overtaken && <p data-testid="invitation-note" className="text-muted-foreground">{overtaken}</p>
        )}
      </div>
      {notes.map((n) => <p key={n} data-testid="invitation-note" className="mt-1 pl-6 text-muted-foreground">{n}</p>)}
    </section>
  );
}
