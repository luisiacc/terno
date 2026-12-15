import { invitationKey, invitationLine, pendingKey, type InvitationLine as Line } from "@terno/client/invitations";
import { INVITATION_ANSWERS, type InvitationAnswer, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { answerInvitation, useInvitations, useInvitationsRead } from "../lib/invitations";
import { useShown } from "../lib/use-shown";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { Pill } from "./pill-tabs";
import { type } from "./type";

const ANSWER_LABEL = { accepted: "invitation.accept", tentative: "invitation.maybe", declined: "invitation.decline" } as const;

/**
 * Plan 467: the desktop's invitation line (plan 464, the owner's review) above a message's body on the phone, with the
 * same rules (`invitationLine`): when the event is in your time, and Accept, Maybe and Decline where Terno's email answer
 * is the one that counts. The body says what, where and who. Two rows, a phone being narrow: when, then the answers as
 * the Inbox's soft pills (a radio group), wrapping at large text; one line each for what else it has to say; a hairline
 * under it. The conversation reads its invitations, and so does a message with a calendar part as it unfolds in front
 * (`useInvitationsRead`); this draws what was read. Never drawn in a long press's preview (the reader's `inert`).
 */
export function InvitationLines({ message }: { message: Pick<MessageDetail, "id" | "threadId" | "from" | "attachments" | "isTrash" | "isSpam"> }) {
  const client = useClient();
  useInvitationsRead(client, message.threadId, invitationKey(message), useShown());
  const { byThread, pending } = useInvitations(client);
  const views = byThread.get(message.threadId);
  if (!views) return null;
  return views
    .filter((v) => v.messageId === message.id)
    .map((v) => {
      const picked = pending.get(pendingKey(message.threadId, v)) ?? null;
      const line = invitationLine(v, message, picked);
      return line && <InvitationLine key={v.attachmentId} line={line} busy={picked !== null} onAnswer={(answer) => void answerInvitation(client, message.threadId, v, answer)} />;
    });
}

export function InvitationLine({ line, busy, onAnswer }: { line: Line; busy: boolean; onAnswer: (answer: InvitationAnswer) => void }) {
  const p = usePalette();
  const { when } = line;
  return (
    <View testID="invitation-line" accessibilityLabel={t("invitation.label")} style={[styles.line, { borderBottomColor: p.hair }]}>
      <View style={styles.when}>
        <Icon name="calendar" size={15} color={p.ink3} />
        <Text testID="invitation-when" style={[type.subhead, styles.words, { color: p.inkRead }]}>
          {when?.main}
          {when?.allDay ? <Text style={{ color: p.ink2 }}>{` · ${t("invitation.allDay")}`}</Text> : null}
          {when?.elsewhere ? <Text style={{ color: p.ink2 }}>{` · ${t("invitation.yourTime")}`}</Text> : null}
        </Text>
      </View>
      {line.canAnswer ? (
        // iOS reads no group's name, so each answer says it's yours as its hint (Codex's code review, 4)
        <View accessibilityRole="radiogroup" accessibilityLabel={t("invitation.answer")} style={styles.answers}>
          {INVITATION_ANSWERS.map((a) => (
            // the one shown does nothing again (Pill's own rule); none while an answer is on its way
            <Pill key={a} role="radio" disabled={busy} hint={t("invitation.answer")} tab={{ key: a, label: t(ANSWER_LABEL[a]), count: 0 }} on={line.answer === a} onChoose={() => onAnswer(a)} />
          ))}
        </View>
      ) : line.overtaken ? (
        <Text testID="invitation-note" style={[type.footnote, styles.note, { color: p.ink2 }]}>
          {line.overtaken}
        </Text>
      ) : null}
      {line.notes.map((n) => (
        <Text key={n} testID="invitation-note" style={[type.footnote, styles.note, { color: p.ink2 }]}>
          {n}
        </Text>
      ))}
    </View>
  );
}

/** past the icon: the when's own words, then the answers and notes on the same line */
const INDENT = 15 + 8;

const styles = StyleSheet.create({
  line: { paddingBottom: 6, marginBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  when: { flexDirection: "row", alignItems: "center", gap: 8 },
  words: { flexShrink: 1 },
  // wraps onto further rows at large text rather than clipping (Codex's critique 12); each pill keeps its 44 pt target
  answers: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, paddingLeft: INDENT, marginTop: 2 },
  note: { paddingLeft: INDENT, marginTop: 4 },
});
