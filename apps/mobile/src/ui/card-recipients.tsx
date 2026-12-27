import type { Account, Address } from "@terno/core";
import { t } from "@terno/i18n";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { useCopied } from "../lib/copy";
import { markOf, metrics, usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";
import { type } from "./type";

/** people shown before "N more" (a list's hundred Cc never pushes the card's entries off the sheet) */
export const RECIPIENTS_SHOWN = 5;
/** how many more each "N more" shows: the card is one header of the sheet's list, never virtualized (Codex's critique, 3) */
export const RECIPIENTS_STEP = 20;

type Shown = Pick<Account, "email" | "displayName" | "color">;
/** who a message went to: what the card draws of it */
export type Delivered = { to: readonly Address[]; cc: readonly Address[]; account: Shown | null };

/**
 * What the card says of a message: its To and Cc, and the account it came to where that tells something: with more than one
 * account, or when nobody's in To or Cc (Bcc'd, "undisclosed recipients": Codex's critique, 5).
 */
export function deliveredOf(message: { accountId: number; to: readonly Address[]; cc: readonly Address[] }, accounts: readonly (Shown & { id: number })[]): Delivered {
  const { to, cc } = message;
  const says = accounts.length > 1 || (to.length === 0 && cc.length === 0);
  const found = says ? accounts.find((a) => a.id === message.accountId) : undefined;
  return { to, cc, account: found ? { email: found.email, displayName: found.displayName, color: found.color } : null };
}

const named = (a: { name?: string | null; email: string }) => !!a.name?.trim() && a.name.trim() !== a.email;

/** the rows, To then Cc, each knowing its list (`role`), its label shown on the list's first; past `shown`, "N more" */
export function recipientRows(d: Pick<Delivered, "to" | "cc">, shown: number) {
  const total = d.to.length + d.cc.length;
  // only what's shown is made into rows (Codex's code review, 5)
  const to = d.to.slice(0, shown);
  const cc = d.cc.slice(0, Math.max(0, shown - to.length));
  const rows = [...to.map((a, i) => ({ role: t("reader.to"), first: i === 0, a })), ...cc.map((a, i) => ({ role: t("reader.cc"), first: i === 0, a }))];
  return { rows, more: total - rows.length };
}

/**
 * Plan 577: in a sender's card, who the message went to, under who sent it: the account it came to first (its diamond in
 * the label column, where `deliveredOf` says it), then To and Cc, a person a row (their name, their address after it: a
 * phone has no hover, so the card is where addresses show). An empty list has no row. VoiceOver reads a row whole, its
 * list with it (Codex's critique, 7); a long press on one copies its address (`Person`).
 */
export function CardRecipients({ to, cc, account }: Delivered) {
  const p = usePalette();
  const [shown, setShown] = useState(RECIPIENTS_SHOWN);
  const { rows, more } = recipientRows({ to, cc }, shown);
  if (rows.length === 0 && !account) return null;
  const accountName = account ? account.displayName.trim() || account.email : "";
  const step = Math.min(more, RECIPIENTS_STEP);
  return (
    <View style={styles.block}>
      {account && (
        <View accessible accessibilityLabel={t("mobile.card.receivedIn", { account: accountName === account.email ? accountName : `${accountName}, ${account.email}` })}>
          <Line label={<View style={[styles.diamond, { backgroundColor: markOf(p, account.color) }]} />}>
            <View style={styles.person}>
              <Text numberOfLines={1} style={[type.subhead, accountName !== account.email ? styles.name : styles.email, { color: p.ink }]}>
                {accountName}
              </Text>
              {accountName !== account.email ? (
                <Text numberOfLines={1} ellipsizeMode="middle" style={[type.subhead, styles.email, { color: p.ink2 }]}>
                  {account.email}
                </Text>
              ) : null}
            </View>
          </Line>
        </View>
      )}
      {rows.map(({ role, first, a }, i) => (
        <Person key={i} role={role} first={first} a={a} />
      ))}
      {more > 0 && (
        <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("mobile.card.showMorePeople", { count: step })} onPress={() => setShown((n) => n + RECIPIENTS_STEP)} style={({ pressed }) => [styles.more, showsPressed(pressed) && { backgroundColor: p.fill }]}>
          <Line label={null}>
            <Text style={[type.subhead, { color: p.ink2 }]}>{t("mobile.card.morePeople", { count: more })}</Text>
          </Line>
        </Pressable>
      )}
    </View>
  );
}

/**
 * A person a message went to: their name and their address on one line, the name never taking more than about half of it
 * so the address always shows (Codex's code review, 2), shortened in the middle where it must. A long press (or VoiceOver's
 * action) copies the address through the clipboard helper, kept on this phone, "Copied" in its place; never the system's
 * text selection, which would copy the name too and reach other devices (Codex's code review, 1).
 */
function Person({ role, first, a }: { role: string; first: boolean; a: Address }) {
  const p = usePalette();
  const { said, copy } = useCopied();
  const name = named(a) ? a.name!.trim() : null;
  return (
    <Pressable
      accessibilityLabel={[role, name, a.email].filter(Boolean).join(" ")}
      accessibilityActions={[{ name: "copy", label: t("people.copyAddress") }]}
      onAccessibilityAction={(e: AccessibilityActionEvent) => e.nativeEvent.actionName === "copy" && copy(a.email)}
      onLongPress={() => copy(a.email)}
    >
      <Line label={<Text style={[type.footnote, { color: p.ink2 }]}>{first ? role : ""}</Text>}>
        <View style={styles.person}>
          {name && !said ? (
            <Text numberOfLines={1} style={[type.subhead, styles.name, { color: p.ink }]}>
              {name}
            </Text>
          ) : null}
          <Text numberOfLines={1} ellipsizeMode="middle" style={[type.subhead, styles.email, { color: name && !said ? p.ink2 : p.ink }]}>
            {said ?? a.email}
          </Text>
        </View>
      </Line>
    </Pressable>
  );
}

/** a row: the label column (To:, Cc:, the account's diamond), then what it says */
function Line({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.line}>
      <View style={styles.label}>{label}</View>
      <View style={styles.words}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingBottom: 6 },
  line: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: metrics.gutter, paddingVertical: 2 },
  // the card's face is 44 pt: the words start where its name does (its 12 pt gap), so the column reads as one
  label: { width: 44, minHeight: 20, alignItems: "flex-start", justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  person: { flexDirection: "row", gap: 5, minWidth: 0 },
  name: { flexShrink: 1, maxWidth: "50%" },
  email: { flexShrink: 1 },
  more: { minHeight: 44, justifyContent: "center" },
  diamond: { width: 8, height: 8, marginStart: 2, transform: [{ rotate: "45deg" }], borderRadius: 1.5 },
});
