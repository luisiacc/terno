import { invitationKey, invitationLine, pendingKey, type InvitationLine } from "@terno/client/invitations";
import { INVITATION_ANSWERS, type InvitationAnswer, type InvitationView, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { CalendarDays } from "@terno/ui/icons";
import { answerInvitation, useInvitations, useInvitationsRead } from "~/lib/invitations";

const ANSWER_LABEL = { accepted: "invitation.accept", tentative: "invitation.maybe", declined: "invitation.decline" } as const;

type Shown = Pick<MessageDetail, "id" | "threadId" | "from" | "attachments" | "isTrash" | "isSpam">;

/**
 * Plans 464 and 466 (the owner's review): one line above a message's body, only where Terno's email answer is the one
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
  // the same answer again sends nothing, nor another while one is on its way (the engine refuses it too)
  const pick = (next: InvitationAnswer) => {
    if (next !== answer && !busy) void answerInvitation(threadId, v, next);
  };
  return (
    <section data-testid="invitation-card" data-status={v.status} aria-label={t("invitation.label")} className="mb-3 border-b border-border pb-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p data-testid="invitation-when" className="flex min-w-0 items-center gap-2 text-foreground tabular">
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
          line.overtaken && <p data-testid="invitation-note" className="text-muted-foreground">{line.overtaken}</p>
        )}
      </div>
      {line.notes.map((n) => <p key={n} data-testid="invitation-note" className="mt-1 pl-6 text-muted-foreground">{n}</p>)}
    </section>
  );
}
