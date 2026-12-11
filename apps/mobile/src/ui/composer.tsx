import { nothingTyped, recipientProblem, type DraftFields } from "@terno/client/draft-fields";
import { emailsIn, tokenAt } from "@terno/client/recipients";
import { emptyMessage, sendDraft } from "@terno/client/send-draft";
import { resolveSignature } from "@terno/client/signature-choice";
import { formatAddressList, type Account } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { composer, type ComposerOpen } from "../lib/composer";
import { heldSend, sentTo } from "../lib/held-send";
import { markOf, metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { Pill } from "./kit";
import { snack } from "./snack-store";
import { type } from "./type";

composer.sayWith((closed) => {
  if (closed === "kept") snack.show(t("compose.savedAway"));
  else if (closed === "unsaved") snack.error(t("compose.keptAway"));
  else if (closed === "deleted") snack.show(t("compose.discarded"));
});

/**
 * Plan 377 §4 (design 05): the phone's composer, a page sheet over everything, with its grabber: Close, the title, Send;
 * To, then Cc/Bcc and From folded into one line until tapped, Subject, and the message in plain text with the signature
 * under it and the quote folded. It's saved as it's written (`DraftSession`); pulling it down keeps it. Send checks the
 * recipients, asks before a message with nothing in it, and holds it for the Undo window (the pill, `HeldSendPill`).
 */
export function ComposerHost() {
  const open = useSyncExternalStore(composer.subscribe, composer.current);
  // the last one stays drawn while its sheet slides away
  const last = useRef<ComposerOpen | null>(null);
  if (open) last.current = open;
  const shown = open ?? last.current;
  return (
    <Modal visible={open !== null} presentationStyle="pageSheet" animationType="slide" allowSwipeDismissal onRequestClose={() => {
        if (open) void composer.close(open);
      }}>
      {shown && <Composer key={shown.id} open={shown} />}
    </Modal>
  );
}

const TITLES = { new: "compose.newMessage", reply: "compose.form.replyEmpty", replyAll: "compose.bar.replyAll", forward: "compose.form.forwardEmpty" } as const;
const PLACEHOLDERS = { new: "compose.bodyPlaceholder.new", reply: "compose.bodyPlaceholder.reply", replyAll: "compose.bodyPlaceholder.reply", forward: "compose.bodyPlaceholder.forward" } as const;

function Composer({ open }: { open: ComposerOpen }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const session = open.session;
  const accounts = boot?.accounts ?? [];
  const [f, setF] = useState<DraftFields>(session.fields);
  const status = useSyncExternalStore((l) => session.subscribe(l), () => session.status);
  const [folded, setFolded] = useState(!f.ccText && !f.bccText);
  const [quoteShown, setQuoteShown] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [focus, setFocus] = useState<"to" | "cc" | "bcc" | null>(null);

  const edit = (patch: Partial<DraftFields>) => {
    setF((x) => ({ ...x, ...patch }));
    session.edit(patch);
    setProblem(null);
  };
  const account = accounts.find((a) => a.id === f.accountId);
  const signature = resolveSignature(f, accounts, boot?.signatures ?? null);

  const cancel = () => {
    if (nothingTyped(f)) return void composer.close(open);
    choose([{ label: t("compose.discard"), destructive: true, run: () => void composer.discard(open) }, { label: t("compose.collapse"), run: () => void composer.close(open) }]);
  };

  const send = async (confirmed = false) => {
    if (sending) return;
    const wrong = recipientProblem(f);
    if (wrong) return setProblem(wrong.message);
    if (!confirmed && emptyMessage(f)) {
      Alert.alert(t("compose.emptySend.question"), undefined, [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("common.send"), onPress: () => void send(true) },
      ]);
      return;
    }
    setSending(true);
    const settings = boot?.settings;
    const out = await sendDraft(client, session, { holdSeconds: settings?.undoSend ? settings.undoSendSeconds : null, signature: signature?.text ?? "" });
    if (out.kind === "held") {
      heldSend.show({ draftId: out.draftId, goesAt: out.goesAt, windowMs: out.windowMs, ...sentTo(f) });
      composer.sent(open);
    } else if (out.kind === "sent") composer.sent(open);
    else {
      setSending(false);
      setProblem(out.message);
    }
  };

  const pickFrom = () => {
    if (accounts.length < 2) return;
    choose(accounts.map((a) => ({ label: a.email, run: () => edit({ accountId: a.id }) })));
  };

  return (
    <View style={[styles.sheet, { backgroundColor: p.bg }]}>
      <View style={styles.bar}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("common.close")} hitSlop={6} onPress={cancel} style={[styles.round, { backgroundColor: p.fill }]}>
          <Icon name="close" size={17} color={p.ink} />
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={[type.headline, styles.title, { color: p.ink }]}>
          {t(TITLES[f.mode])}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("common.send")} accessibilityState={{ busy: sending, disabled: sending }} hitSlop={6} onPress={() => void send()} style={[styles.round, { backgroundColor: p.accent }]}>
          {sending ? <ActivityIndicator color={p.onAccent} /> : <Icon name="send" size={18} color={p.onAccent} />}
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.page}>
        {problem ? <Text accessibilityRole="alert" style={[type.subhead, styles.problem, { color: p.danger }]}>{problem}</Text> : null}
        {status === "gone" ? (
          <View style={styles.gone}>
            <Text style={[type.subhead, { color: p.ink2 }]}>{t("compose.recovery.missing")}</Text>
            <Pill label={t("compose.recovery.copy")} onPress={() => void session.saveAsNew()} />
          </View>
        ) : null}
        <RecipientField label={t("compose.to")} value={f.toText} accountId={f.accountId} autoFocus={f.mode === "new" || f.mode === "forward"} onChange={(toText) => edit({ toText })} onFocus={() => setFocus("to")} focused={focus === "to"} />
        {folded ? (
          <Pressable accessibilityRole="button" onPress={() => setFolded(false)} style={[styles.field, { borderBottomColor: p.hair }]}>
            <Text numberOfLines={1} style={[type.body, { color: p.ink2 }]}>
              {t("mobile.compose.ccBccFrom")} <Text style={{ color: p.inkRead }}>{account?.email ?? ""}</Text>
            </Text>
          </Pressable>
        ) : (
          <>
            <RecipientField label={t("compose.cc")} value={f.ccText} accountId={f.accountId} onChange={(ccText) => edit({ ccText })} onFocus={() => setFocus("cc")} focused={focus === "cc"} />
            <RecipientField label={t("compose.bcc")} value={f.bccText} accountId={f.accountId} onChange={(bccText) => edit({ bccText })} onFocus={() => setFocus("bcc")} focused={focus === "bcc"} />
            <Pressable accessibilityRole="button" accessibilityLabel={`${t("compose.from")}: ${account?.email ?? ""}`} disabled={accounts.length < 2} onPress={pickFrom} style={[styles.field, { borderBottomColor: p.hair }]}>
              <Text style={[type.body, { color: p.ink2 }]}>{t("compose.from")}:</Text>
              {account ? <AccountMark account={account} /> : null}
              <Text numberOfLines={1} style={[type.body, styles.grow, { color: p.ink }]}>
                {account?.email ?? ""}
              </Text>
              {accounts.length > 1 ? <Icon name="down" size={13} color={p.ink2} /> : null}
            </Pressable>
          </>
        )}
        <View style={[styles.field, { borderBottomColor: p.hair }]}>
          <Text style={[type.body, { color: p.ink2 }]}>{t("compose.subject")}:</Text>
          <TextInput
            accessibilityLabel={t("compose.subject")}
            value={f.subject}
            onChangeText={(subject) => edit({ subject, subjectEdited: true })}
            onFocus={() => setFocus(null)}
            style={[type.body, styles.grow, styles.input, { color: p.ink }]}
            returnKeyType="next"
          />
        </View>
        <TextInput
          accessibilityLabel={t("compose.body")}
          value={f.bodyText}
          onChangeText={(bodyText) => edit({ bodyText })}
          onFocus={() => setFocus(null)}
          placeholder={t(PLACEHOLDERS[f.mode])}
          placeholderTextColor={p.ink3}
          multiline
          scrollEnabled={false}
          autoFocus={f.mode === "reply" || f.mode === "replyAll"}
          textAlignVertical="top"
          style={[styles.body, { color: p.ink }]}
        />
        {signature?.text.trim() ? <Text style={[styles.signature, { color: p.ink2 }]}>{signature.text.trim()}</Text> : null}
        {f.quotedText && f.includeQuote ? (
          <View style={styles.quote}>
            <View style={styles.pills}>
              <Pill label={t(quoteShown ? "compose.quote.hide" : "compose.quote.show")} expanded={quoteShown} onPress={() => setQuoteShown((s) => !s)} />
              {quoteShown ? <Pill label={t("compose.quote.remove")} onPress={() => edit({ includeQuote: false })} /> : null}
            </View>
            {quoteShown ? (
              <Text selectable style={[styles.quoted, { color: p.ink2 }]}>
                {f.quotedText}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

/** an account's mark: its diamond, in its color (accounts are diamonds, categories dots) */
function AccountMark({ account }: { account: Account }) {
  const p = usePalette();
  return <View style={[styles.diamond, { backgroundColor: markOf(p, account.color) }]} />;
}

/**
 * A recipient field: the addresses as typed, with people suggested for the one at the caret (`compose.suggestRecipients`,
 * the latest question's answer only); a suggestion takes the typed one's place.
 */
function RecipientField({ label, value, accountId, autoFocus, onChange, onFocus, focused }: { label: string; value: string; accountId: number; autoFocus?: boolean; onChange: (text: string) => void; onFocus: () => void; focused: boolean }) {
  const p = usePalette();
  const client = useClient();
  const [caret, setCaret] = useState(value.length);
  const [items, setItems] = useState<{ name: string; email: string }[]>([]);
  const token = tokenAt(value, caret);
  const query = focused ? token.query : "";
  useEffect(() => {
    if (!query) return setItems([]);
    let live = true;
    client
      .call("compose.suggestRecipients", { query, exclude: emailsIn(value), accountId, limit: 6 })
      .then((r) => live && setItems(r.items))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [query, accountId]);
  const pick = (person: { name: string; email: string }) => {
    const next = `${value.slice(0, token.start)}${token.start > 0 ? " " : ""}${formatAddressList([person])}, ${value.slice(token.end).replace(/^\s*[,;]?\s*/, "")}`;
    onChange(next);
    setCaret(next.length);
    setItems([]);
  };
  return (
    <>
      <View style={[styles.field, { borderBottomColor: p.hair }]}>
        <Text style={[type.body, { color: p.ink2 }]}>{label}:</Text>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChange}
          onSelectionChange={(e) => setCaret(e.nativeEvent.selection.end)}
          onFocus={onFocus}
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          style={[type.body, styles.grow, styles.input, { color: p.ink }]}
        />
      </View>
      {items.length > 0 ? (
        <View accessibilityLabel={t("compose.suggest.list")} style={{ borderBottomColor: p.hair, borderBottomWidth: StyleSheet.hairlineWidth }}>
          {items.map((person) => (
            <Pressable key={person.email} accessibilityRole="button" onPress={() => pick(person)} style={({ pressed }) => [styles.suggestion, pressed && { backgroundColor: p.fill }]}>
              {person.name ? <Text numberOfLines={1} style={[type.body, { color: p.ink }]}>{person.name}</Text> : null}
              <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
                {person.email}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </>
  );
}

/** The system's own choice: iOS's action sheet, Android's dialog */
function choose(options: { label: string; destructive?: boolean; run: () => void }[]): void {
  if (Platform.OS === "ios") {
    const labels = [...options.map((o) => o.label), t("common.cancel")];
    const destructive = options.findIndex((o) => o.destructive);
    ActionSheetIOS.showActionSheetWithOptions({ options: labels, cancelButtonIndex: options.length, ...(destructive >= 0 ? { destructiveButtonIndex: destructive } : {}) }, (i) => options[i]?.run());
    return;
  }
  Alert.alert("", undefined, [...options.map((o) => ({ text: o.label, style: o.destructive ? ("destructive" as const) : ("default" as const), onPress: o.run })), { text: t("common.cancel"), style: "cancel" }]);
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, textAlign: "center" },
  page: { paddingBottom: 40 },
  problem: { marginHorizontal: metrics.gutter, marginVertical: 8 },
  gone: { marginHorizontal: metrics.gutter, marginVertical: 8, gap: 8, alignItems: "flex-start" },
  field: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginLeft: metrics.gutter, paddingRight: metrics.gutter, borderBottomWidth: StyleSheet.hairlineWidth },
  grow: { flex: 1 },
  input: { paddingVertical: 10 },
  diamond: { width: 8, height: 8, transform: [{ rotate: "45deg" }], borderRadius: 1.5 },
  suggestion: { paddingHorizontal: metrics.gutter, paddingVertical: 8 },
  body: { fontSize: 17, lineHeight: 25, letterSpacing: -0.41, paddingHorizontal: metrics.gutter, paddingTop: 12, minHeight: 160 },
  signature: { fontSize: 15, lineHeight: 21, paddingHorizontal: metrics.gutter, marginTop: 14 },
  quote: { paddingHorizontal: metrics.gutter, marginTop: 16, gap: 10 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quoted: { fontSize: 15, lineHeight: 21 },
});
