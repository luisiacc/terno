import { INVITATION_ANSWERS, type InvitationAnswer, type InvitationView, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { CalendarDays } from "@terno/ui/icons";
import { useEffect, useState } from "react";
import { eventWhen } from "~/lib/invitation-time";
import { answerInvitation, invitationKey, needInvitations, useInvitations } from "~/lib/invitations";
import { openLink } from "~/lib/open-link";

const ANSWER_LABEL = { accepted: "invitation.accept", tentative: "invitation.maybe", declined: "invitation.decline" } as const;
const URL = /\bhttps?:\/\/[^\s<>"]+/i;

/**
 * Plan 460: above a message's body, what it invites you to (what, when, where, who) and, where an email answer is the
 * one that counts, Accept, Maybe and Decline. An answer can't be taken back, only changed (as Mail and Calendar): a
 * pick sends at once, and picking another later sends that. Nothing here until the message has a calendar part.
 */
export function InvitationCards({ message }: { message: Pick<MessageDetail, "id" | "threadId" | "attachments" | "isTrash" | "isSpam"> }) {
  const key = invitationKey(message);
  // on showing, and when its parts or place change (the key): never on a re-render
  useEffect(() => {
    if (key) needInvitations(message.threadId);
  }, [key, message.threadId]);
  const views = useInvitations((s) => s.byThread.get(message.threadId));
  if (!key || !views) return null;
  const mine = views.filter((v) => v.messageId === message.id);
  return mine.map((v) => <InvitationCard key={v.attachmentId} threadId={message.threadId} view={v} />);
}

function InvitationCard({ threadId, view: v }: { threadId: number; view: InvitationView }) {
  // the pick shows at once; the backend's view takes over when it answers
  const [picked, setPicked] = useState<InvitationAnswer | null>(null);
  const when = eventWhen(v.start, v.end);
  const title = v.title || t("invitation.untitled");
  const organizer = v.organizer ? v.organizer.name || v.organizer.email : null;
  const answer = picked ?? v.answer;
  const notes = [
    v.status !== "open" && t(`invitation.status.${v.status}`),
    v.status === "open" && v.route !== "email" && t(`invitation.route.${v.route}`),
    !v.answer && v.earlierAnswer && t("invitation.earlier"),
    v.delivery && v.delivery !== "sent" && !picked && t(`invitation.delivery.${v.delivery}`),
  ].filter((n): n is string => !!n);
  const pick = (next: InvitationAnswer) => {
    if (next === answer || picked) return;
    setPicked(next);
    void answerInvitation(threadId, v, next).finally(() => setPicked(null));
  };
  const link = v.location ? URL.exec(v.location)?.[0] : undefined;
  return (
    <section data-testid="invitation-card" data-status={v.status} aria-label={t("invitation.label")} className="mb-3 flex gap-3 rounded-[calc(var(--card-radius)+4px)] border border-border px-3.5 py-3 text-sm">
      <CalendarDays aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h4 data-testid="invitation-title" className="font-medium break-words text-foreground">{title}</h4>
        {when && (
          <p data-testid="invitation-when" className="text-foreground tabular">
            {when.main}
            {when.allDay && <span className="text-muted-foreground"> · {t("invitation.allDay")}</span>}
          </p>
        )}
        {when?.other && <p data-testid="invitation-zone" className="text-muted-foreground tabular">{when.other}</p>}
        {v.repeats && <p className="text-muted-foreground">{v.repeats.interval > 1 ? t(`invitation.every.${v.repeats.freq}`, { count: v.repeats.interval }) : t(`invitation.repeats.${v.repeats.freq}`)}</p>}
        {v.location && (
          <p data-testid="invitation-where" className="break-words text-muted-foreground">
            {link ? (
              <Button variant="link-secondary" className="h-auto max-w-full text-left break-all whitespace-normal" onClick={() => openLink(link)}>{v.location}</Button>
            ) : v.location}
          </p>
        )}
        {organizer && v.status !== "organizer" && (
          <p className="break-words text-muted-foreground">
            {t(v.you ? "invitation.invitedBy" : "invitation.organizedBy", { name: organizer })}
            {v.organizer?.name && v.organizer.name !== v.organizer.email && <span> · {v.organizer.email}</span>}
          </p>
        )}
        {v.canAnswer && (
          <ToggleGroup
            aria-label={t("invitation.answer")}
            value={answer ? [answer] : []}
            onValueChange={(next: string[]) => next[0] && pick(next[0] as InvitationAnswer)}
            variant="segmented"
            className="mt-2 self-start"
            data-testid="invitation-answers"
          >
            {INVITATION_ANSWERS.map((a) => (
              <ToggleGroupItem key={a} value={a} data-testid={`invitation-${a}`} className="px-3 text-xs">
                {t(ANSWER_LABEL[a])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        {notes.map((n) => <p key={n} data-testid="invitation-note" className="mt-1 text-muted-foreground">{n}</p>)}
      </div>
    </section>
  );
}
