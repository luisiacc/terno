import { senderEmail } from "@terno/core";
import type { DraftFields } from "@terno/client/draft-fields";
import type { FieldState } from "@terno/client/recipient-field";
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import type { RefObject } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { RecipientName } from "../lib/recipient-entry";
import { markOf, metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple } from "./kit";
import { RecipientField, type RecipientFieldHandle } from "./recipient-field";
import { type } from "./type";

/**
 * Plan 462 §1: who it's to and from, on one line. To with its chips, and the account it goes from at the line's end
 * (its diamond and address, ⌄); tapping that unfolds Cc, Bcc, From and, for a reply, Subject under To. A new message
 * and a forward show Subject always (it's theirs to write). Send unfolds what it found wrong, as before.
 */
export function ComposerEnvelope({ f, account, fromLabel, folded, onFold, editable, wrong, refs, canPickFrom, onPickFrom, onEdit, liveState, onSubjectDone }: {
  f: DraftFields;
  account: Account | undefined;
  fromLabel?: string;
  folded: boolean;
  onFold: (folded: boolean) => void;
  editable: boolean;
  wrong: { field: RecipientName; message: string } | null;
  refs: Record<RecipientName, RefObject<RecipientFieldHandle | null>>;
  /** more than one account to send from, and nothing tying the draft to this one */
  canPickFrom: boolean;
  onPickFrom: () => void;
  onEdit: (patch: Partial<DraftFields>) => void;
  liveState: (name: RecipientName) => (s: FieldState | null) => void;
  onSubjectDone: () => void;
}) {
  const p = usePalette();
  const subjectFolds = f.mode === "reply" || f.mode === "replyAll";
  const from = fromLabel ?? senderEmail(f.sendAs ?? account?.email ?? "");
  const subject = (
    <View style={[styles.field, { borderBottomColor: p.hair }]}>
      <Text style={[type.body, { color: p.ink2 }]}>{t("compose.subject")}:</Text>
      <TextInput
        accessibilityLabel={t("compose.subject")}
        value={f.subject}
        onChangeText={(subject) => onEdit({ subject, subjectEdited: true })}
        editable={editable}
        style={[type.body, styles.grow, styles.input, { color: p.ink }]}
        returnKeyType="next"
        // Next goes on to the message, the keyboard staying up (plan 400, Astra's review 16)
        submitBehavior="submit"
        onSubmitEditing={onSubjectDone}
      />
    </View>
  );
  return (
    <>
      <RecipientField
        editable={editable}
        label={t("compose.to")}
        value={f.toText}
        others={[f.ccText, f.bccText]}
        accountId={f.accountId}
        autoFocus={f.mode === "new" || f.mode === "forward"}
        ref={refs.to}
        problem={wrong?.field === "to" ? wrong.message : null}
        onChange={(toText) => onEdit({ toText })}
        onState={liveState("to")}
        trailing={
          <Pressable
            {...ripple(p)}
            accessibilityRole="button"
            accessibilityLabel={t("mobile.compose.moreFields", { email: from })}
            accessibilityState={{ expanded: !folded }}
            hitSlop={6}
            onPress={() => onFold(!folded)}
            style={styles.account}
          >
            {account ? <AccountMark account={account} /> : null}
            <Text numberOfLines={1} ellipsizeMode="middle" style={[type.subhead, styles.email, { color: p.ink2 }]}>
              {from}
            </Text>
            <Icon name={folded ? "down" : "up"} size={11} color={p.ink2} />
          </Pressable>
        }
      />
      {folded ? null : (
        <>
          <RecipientField editable={editable} label={t("compose.cc")} value={f.ccText} others={[f.toText, f.bccText]} accountId={f.accountId} ref={refs.cc} problem={wrong?.field === "cc" ? wrong.message : null} onChange={(ccText) => onEdit({ ccText })} onState={liveState("cc")} />
          <RecipientField editable={editable} label={t("compose.bcc")} value={f.bccText} others={[f.toText, f.ccText]} accountId={f.accountId} ref={refs.bcc} problem={wrong?.field === "bcc" ? wrong.message : null} onChange={(bccText) => onEdit({ bccText })} onState={liveState("bcc")} />
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={`${t("compose.from")}: ${from}`} disabled={!canPickFrom || !editable} onPress={onPickFrom} style={[styles.field, { borderBottomColor: p.hair }]}>
            <Text style={[type.body, { color: p.ink2 }]}>{t("compose.from")}:</Text>
            {account ? <AccountMark account={account} /> : null}
            <Text numberOfLines={1} style={[type.body, styles.grow, { color: p.ink }]}>
              {from}
            </Text>
            {canPickFrom ? <Icon name="down" size={13} color={p.ink2} /> : null}
          </Pressable>
          {subjectFolds ? subject : null}
        </>
      )}
      {subjectFolds ? null : subject}
    </>
  );
}

/** an account's mark: its diamond, in its color (accounts are diamonds, categories dots) */
export function AccountMark({ account }: { account: Account }) {
  const p = usePalette();
  return <View style={[styles.diamond, { backgroundColor: markOf(p, account.color) }]} />;
}

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginLeft: metrics.gutter, paddingRight: metrics.gutter, borderBottomWidth: StyleSheet.hairlineWidth },
  grow: { flex: 1 },
  input: { paddingVertical: 10 },
  // on the To line's first row, whatever the chips wrap to; narrow enough to leave a name its room (the address shortens
  // in the middle, its full form in the label and under Cc, Bcc, From)
  account: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, maxWidth: 150, flexShrink: 1 },
  email: { flexShrink: 1 },
  diamond: { width: 8, height: 8, transform: [{ rotate: "45deg" }], borderRadius: 1.5 },
});
