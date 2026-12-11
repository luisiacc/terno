import { draftingOffered } from "@terno/client/ai-offer";
import type { WriteTone } from "@terno/client/ai-write";
import { nothingTyped, recipientProblem, type DraftFields } from "@terno/client/draft-fields";
import { emailsIn, tokenAt } from "@terno/client/recipients";
import { emptyMessage, sendDraft } from "@terno/client/send-draft";
import { resolveSignature } from "@terno/client/signature-choice";
import { formatBytes } from "@terno/client/format";
import { formatAddressList, signatureImageHash, type Account } from "@terno/core";
import { t } from "@terno/i18n";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, ActionSheetIOS, ActivityIndicator, Alert, AppState, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type HostInstance } from "react-native";
import { useClient } from "../client-context";
import { pickFiles, type PickFrom, type Picked } from "../host/pick-files";
import { nextTask } from "../host/yield";
import { attachToDraft } from "../lib/attach";
import { useBoot } from "../lib/boot";
import { composer, type ComposerOpen } from "../lib/composer";
import { heldSend, sentTo } from "../lib/held-send";
import { markOf, metrics, usePalette } from "../theme";
import { FadeWords } from "./fade-words";
import { Icon } from "./icon";
import { Pill } from "./kit";
import { snack } from "./snack-store";
import { type } from "./type";
import { WriteSheet } from "./write-sheet";

composer.sayWith((closed) => {
  if (closed === "kept") snack.show(t("compose.savedAway"));
  else if (closed === "deleted") snack.show(t("compose.discarded"));
});

/**
 * Plan 377 §4 (design 05): the phone's composer, a page sheet over everything, with its grabber: Close, the title, Send;
 * To, then Cc/Bcc and From folded into one line until tapped, Subject, and the message in plain text with the signature
 * under it and the quote folded. It's saved as it's written (`DraftSession`); pulling it down keeps it. Send checks the
 * recipients, asks before a message with nothing in it, and holds it for the Undo window (the pill, `HeldSendPill`).
 * Plan 380 §5: Write with AI (✦ beside Attach, where the gate offers it) opens its sheet over this one; while it writes,
 * the words come into the body's place and nothing else here can be changed, sent or closed.
 */
export function ComposerHost() {
  // what Back closes first (Android: the Modal hears it, never a BackHandler): Write's sheet, when it's open
  const back = useRef<(() => boolean) | null>(null);
  const open = useSyncExternalStore(composer.subscribe, composer.current);
  const busy = useSyncExternalStore(composer.subscribe, composer.busy);
  const attaching = useSyncExternalStore(composer.subscribe, composer.attaching);
  const writing = useSyncExternalStore(composer.subscribe, composer.writing);
  // the last one stays drawn while its sheet slides away
  const last = useRef<ComposerOpen | null>(null);
  if (open) last.current = open;
  const shown = open ?? last.current;
  return (
    // while it's sent it stays (Astra's step 4 review, 1)
    <Modal
      visible={open !== null}
      presentationStyle="pageSheet"
      animationType="slide"
      allowSwipeDismissal={!busy && !attaching && !writing}
      onRequestClose={() => {
        if (back.current?.()) return;
        if (open) void composer.close(open);
      }}
    >
      {shown && <Composer key={shown.id} open={shown} back={back} />}
    </Modal>
  );
}

const TITLES = { new: "compose.newMessage", reply: "compose.form.replyEmpty", replyAll: "compose.bar.replyAll", forward: "compose.form.forwardEmpty" } as const;
const PLACEHOLDERS = { new: "compose.bodyPlaceholder.new", reply: "compose.bodyPlaceholder.reply", replyAll: "compose.bodyPlaceholder.reply", forward: "compose.bodyPlaceholder.forward" } as const;

function Composer({ open, back }: { open: ComposerOpen; back: { current: (() => boolean) | null } }) {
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
  const [problem, setProblem] = useState<string | null>(open.problem);
  const [focus, setFocus] = useState<"to" | "cc" | "bcc" | null>(null);
  /** how many files are being added: Send, Close and From wait for them (plan 379 §8) */
  const [adding, setAdding] = useState(0);
  /** a picker is open, or its copies are being made */
  const [picking, setPicking] = useState(false);
  const write = open.write;
  // read every frame while it writes: subscribed once per session, not per render
  const ai = useSyncExternalStore(useCallback((l: () => void) => write.subscribe(l), [write]), () => write.state);
  const writing = ai.phase === "writing";
  const held = sending || adding > 0 || picking || writing;
  // Write's sheet, and what's typed in it (kept while this composer is open, and until it has written)
  const [sheet, setSheet] = useState(false);
  const [said, setSaid] = useState("");
  const [tone, setTone] = useState<WriteTone | null>(null);
  const offered = draftingOffered({ devAi: boot?.devAi ?? null, settings: boot?.settings ?? null, accounts }, f.accountId);
  const sheetShown = sheet && !held && offered;
  const writeButton = useRef<HostInstance>(null);
  /** the sheet went by the user's hand: the screen reader goes back to Write */
  const refocus = useRef(false);
  const closeSheet = useCallback(() => {
    refocus.current = true;
    setSheet(false);
  }, []);
  // the gate closed under it (Pro ended, the account's AI turned off): it goes
  useEffect(() => {
    if (!offered) setSheet(false);
  }, [offered]);
  useEffect(() => {
    back.current = sheetShown ? () => (closeSheet(), true) : null;
    return () => void (back.current = null);
  }, [back, sheetShown, closeSheet]);
  useEffect(() => {
    if (sheetShown || !refocus.current) return;
    refocus.current = false;
    if (writeButton.current) AccessibilityInfo.sendAccessibilityEvent(writeButton.current, "focus");
  }, [sheetShown]);
  // the AI changed the draft (its words, an Undo): what's on screen follows
  useEffect(() => write.subscribe(() => setF(session.fields)), [write, session]);

  const edit = (patch: Partial<DraftFields>) => {
    // while it writes nothing here changes: the words are being written for the draft as it was
    if (write.writing || !session.edit(patch)) return;
    setF(session.fields);
    setProblem(null);
  };
  // the phone writes plain text: a rich draft's HTML would keep the old words beside the new (review, 9)
  const editBody = (bodyText: string) => edit({ bodyText, ...(f.bodyHtml ? { bodyHtml: "" } : {}) });
  // the last words are stored before the app goes to the background (review, 3)
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") void session.flush();
    });
    return () => sub.remove();
  }, [session]);
  const files = (f.attachments ?? []).filter((a) => signatureImageHash(a.contentId ?? "") === null);
  const account = accounts.find((a) => a.id === f.accountId);
  const signature = resolveSignature(f, accounts, boot?.signatures ?? null);
  // each submission, Try Again too, as the draft is now: its gate and its account's signature
  const now = { offered, signature: signature?.text ?? null };

  const startWrite = () => {
    // what was said stays through a Stop or a failure, for the next opening; it goes once it has written
    if (!write.write({ said, tone, written: () => setSaid("") }, now)) return;
    setSheet(false);
    setProblem(null);
  };
  const undoWrite = () => {
    const undone = write.undo();
    if (!undone) return;
    // typed over since: those words are one Undo away (the desktop's edited Undo, plan 161); the snack says it to the reader
    if (undone.edited) snack.show(t("aiDraft.undone"), async () => void write.bringBack());
    else AccessibilityInfo.announceForAccessibility(t("mobile.write.restored"));
  };

  const cancel = () => {
    if (held) return;
    if (nothingTyped(f)) return void composer.close(open);
    choose([{ label: t("compose.discard"), destructive: true, run: () => void composer.discard(open) }, { label: t("compose.collapse"), run: () => void composer.close(open) }]);
  };

  const send = async (confirmed = false) => {
    if (held) return;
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
    composer.setBusy(open, true);
    const settings = boot?.settings;
    const out = await sendDraft(client, session, { holdSeconds: settings?.undoSend ? settings.undoSendSeconds : null, signature: signature?.text ?? "" });
    if (out.kind === "held") {
      heldSend.show({ draftId: out.draftId, goesAt: out.goesAt, windowMs: out.windowMs, ...sentTo(f) });
      composer.sent(open);
    } else if (out.kind === "sent") composer.sent(open);
    else {
      setSending(false);
      composer.setBusy(open, false);
      setProblem(out.message);
    }
  };

  // files belong to the account they came to: another From can't carry them (the desktop's rule; review, 10)
  const fromLocked = files.length > 0 || adding > 0 || picking;
  const pickFrom = () => {
    if (accounts.length < 2) return;
    if (fromLocked) return setProblem(t("mobile.compose.fromFiles", { email: account?.email ?? "" }));
    choose(accounts.map((a) => ({ label: a.email, run: () => edit({ accountId: a.id }) })));
  };

  /**
   * The composer is held from the moment a picker opens: iOS's closes before its copies are made, and a Send in that gap
   * went without them (Astra's review of step 4). It's let go once they're in, or nothing came, whatever happened.
   */
  const attachFrom = async (from: PickFrom) => {
    if (held || composer.attaching()) return;
    const still = () => composer.current()?.session === session;
    composer.setAttaching(open, true);
    setPicking(true);
    let picked: Picked = { files: [] };
    try {
      try {
        picked = await pickFiles(from);
      } catch (error) {
        return setProblem(t("mobile.compose.pickFailed", { error: error instanceof Error ? error.message : String(error) }));
      }
      if (picked.denied) {
        Alert.alert(t("mobile.compose.cameraDenied"), undefined, [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("mobile.compose.openSettings"), onPress: () => void Linking.openSettings() },
        ]);
        return;
      }
      if (!picked.files.length || !still()) return;
      setAdding(picked.files.length);
      const result = await attachToDraft({ rpc: client, session, accounts, signature: signature?.text ?? "", open: still, yieldTo: nextTask }, picked.files);
      if (still()) {
        setF(session.fields);
        setProblem(result.problem);
      } else if (result.problem) snack.error(result.problem);
    } finally {
      for (const x of picked.files) x.release();
      setPicking(false);
      setAdding(0);
      composer.setAttaching(open, false);
    }
  };
  const attach = () =>
    choose([
      { label: t("mobile.compose.photoLibrary"), run: () => void attachFrom("photos") },
      { label: t("mobile.compose.takePhoto"), run: () => void attachFrom("camera") },
      { label: t("mobile.compose.chooseFile"), run: () => void attachFrom("files") },
    ]);

  return (
    <View style={[styles.sheet, { backgroundColor: p.bg }]}>
      {/* under Write's sheet, nothing here is read out or reached (it's modal) */}
      <View style={styles.grow} accessibilityElementsHidden={sheetShown} importantForAccessibility={sheetShown ? "no-hide-descendants" : "auto"}>
        <View style={styles.bar}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("common.close")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={cancel} style={[styles.round, { backgroundColor: p.fill }, held && styles.dim]}>
            <Icon name="close" size={17} color={p.ink} />
          </Pressable>
          {/* centred on the sheet, as iOS's own bars, whatever sits on each side (clear of Write's pair when it's there) */}
          <View pointerEvents="none" style={[styles.titleBox, offered && styles.titleBoxWide]}>
            <Text accessibilityRole="header" numberOfLines={1} style={[type.headline, styles.title, { color: p.ink }]}>
              {t(TITLES[f.mode])}
            </Text>
          </View>
          <View style={styles.grow} />
          {offered ? (
            // Write and Attach share one capsule, as the design's paired glass buttons: the title keeps its room
            <View style={[styles.pair, { backgroundColor: p.fill }, held && styles.dim]}>
              <Pressable ref={writeButton} accessibilityRole="button" accessibilityLabel={t("aiDraft.button")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={() => setSheet(true)} style={styles.half}>
                <Icon name="write" size={18} color={p.ink} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.compose.attach")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={attach} style={styles.half}>
                <Icon name="attachment" size={18} color={p.ink} />
              </Pressable>
            </View>
          ) : (
            <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.compose.attach")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={attach} style={[styles.round, { backgroundColor: p.fill }, held && styles.dim]}>
              <Icon name="attachment" size={18} color={p.ink} />
            </Pressable>
          )}
          <Pressable accessibilityRole="button" accessibilityLabel={t("common.send")} accessibilityState={{ busy: sending, disabled: held }} disabled={held} hitSlop={6} onPress={() => void send()} style={[styles.round, { backgroundColor: p.accent }, held && !sending && styles.dim]}>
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
          <RecipientField editable={!sending && !writing} label={t("compose.to")} value={f.toText} accountId={f.accountId} autoFocus={f.mode === "new" || f.mode === "forward"} onChange={(toText) => edit({ toText })} onFocus={() => setFocus("to")} focused={focus === "to"} />
          {folded ? (
            <Pressable accessibilityRole="button" onPress={() => setFolded(false)} style={[styles.field, { borderBottomColor: p.hair }]}>
              <Text numberOfLines={1} style={[type.body, { color: p.ink2 }]}>
                {t("mobile.compose.ccBccFrom")} <Text style={{ color: p.inkRead }}>{account?.email ?? ""}</Text>
              </Text>
            </Pressable>
          ) : (
            <>
              <RecipientField editable={!sending && !writing} label={t("compose.cc")} value={f.ccText} accountId={f.accountId} onChange={(ccText) => edit({ ccText })} onFocus={() => setFocus("cc")} focused={focus === "cc"} />
              <RecipientField editable={!sending && !writing} label={t("compose.bcc")} value={f.bccText} accountId={f.accountId} onChange={(bccText) => edit({ bccText })} onFocus={() => setFocus("bcc")} focused={focus === "bcc"} />
              <Pressable accessibilityRole="button" accessibilityLabel={`${t("compose.from")}: ${account?.email ?? ""}`} disabled={accounts.length < 2 || writing} onPress={pickFrom} style={[styles.field, { borderBottomColor: p.hair }]}>
                <Text style={[type.body, { color: p.ink2 }]}>{t("compose.from")}:</Text>
                {account ? <AccountMark account={account} /> : null}
                <Text numberOfLines={1} style={[type.body, styles.grow, { color: p.ink }]}>
                  {account?.email ?? ""}
                </Text>
                {accounts.length > 1 && !fromLocked ? <Icon name="down" size={13} color={p.ink2} /> : null}
              </Pressable>
            </>
          )}
          <View style={[styles.field, { borderBottomColor: p.hair }]}>
            <Text style={[type.body, { color: p.ink2 }]}>{t("compose.subject")}:</Text>
            <TextInput
              accessibilityLabel={t("compose.subject")}
              value={f.subject}
              onChangeText={(subject) => edit({ subject, subjectEdited: true })}
              editable={!sending && !writing}
              onFocus={() => setFocus(null)}
              style={[type.body, styles.grow, styles.input, { color: p.ink }]}
              returnKeyType="next"
            />
          </View>
          {writing ? (
            // the AI's words as they come, in the body's place: nothing can be typed here until it's done or stopped
            <View accessibilityLiveRegion="polite" style={styles.streaming}>
              {ai.text ? <FadeWords text={ai.text} color={p.ink} style={styles.streamText} /> : <Text style={[styles.streamText, { color: p.ink2 }]}>{t("mobile.write.writing")}</Text>}
              <View style={styles.pills}>
                <Pill label={t("replies.stop")} onPress={() => write.stop()} />
              </View>
            </View>
          ) : (
          <TextInput
            accessibilityLabel={t("compose.body")}
            value={f.bodyText}
            onChangeText={editBody}
            onBlur={() => void session.flush()}
            editable={!sending}
            onFocus={() => setFocus(null)}
            placeholder={t(PLACEHOLDERS[f.mode])}
            placeholderTextColor={p.ink3}
            multiline
            scrollEnabled={false}
            autoFocus={f.mode === "reply" || f.mode === "replyAll"}
            textAlignVertical="top"
            style={[styles.body, { color: p.ink }]}
          />
          )}
          {ai.phase === "failed" || ai.phase === "waitingBody" ? (
            <View style={[styles.aiNote, { backgroundColor: p.aiCard }]}>
              <Text accessibilityRole="alert" style={[type.subhead, { color: p.ink2 }]}>
                {ai.problem}
              </Text>
              <View style={styles.pills}>
                {offered ? <Pill label={t("aiDraft.tryAgain")} onPress={() => void write.retry(now)} /> : null}
                <Pill label={t("replies.dismiss")} onPress={() => write.dismiss()} />
              </View>
            </View>
          ) : ai.canUndo && !writing ? (
            <View style={styles.undo}>
              {/* stopped at the model's length: the words are kept, and it says so */}
              {ai.cutOff ? <Text style={[type.subhead, { color: p.ink2 }]}>{t("aiDraft.check.cutOff")}</Text> : null}
              <Pill icon="undo" label={t("mobile.write.undo")} onPress={undoWrite} />
            </View>
          ) : null}
          {files.length > 0 || open.missing.length > 0 || adding > 0 ? (
            <View style={styles.files}>
              {files.map((a) => (
                <View key={a.assetId} style={[styles.file, { backgroundColor: p.fill }]}>
                  <Icon name="attachment" size={15} color={p.ink2} />
                  <Text numberOfLines={1} style={[type.subhead, styles.grow, { color: p.ink }]}>
                    {a.filename} <Text style={{ color: p.ink2 }}>{formatBytes(a.size)}</Text>
                  </Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.compose.removeFile", { name: a.filename })} disabled={held} hitSlop={8} onPress={() => edit({ attachments: (f.attachments ?? []).filter((x) => x.assetId !== a.assetId) })}>
                    <Icon name="close" size={14} color={p.ink2} />
                  </Pressable>
                </View>
              ))}
              {adding > 0 ? (
                <View accessibilityLiveRegion="polite" style={[styles.file, { backgroundColor: p.fill }]}>
                  <ActivityIndicator />
                  <Text style={[type.subhead, styles.grow, { color: p.ink2 }]}>{t("mobile.compose.adding", { count: adding })}</Text>
                </View>
              ) : null}
              {open.missing.length > 0 ? <Text style={[type.footnote, { color: p.ink2 }]}>{t("mobile.compose.filesMissing", { count: open.missing.length, names: open.missing.join(", ") })}</Text> : null}
            </View>
          ) : null}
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
      {sheetShown ? <WriteSheet reply={f.mode === "reply" || f.mode === "replyAll"} words={f.bodyText.trim().length > 0} said={said} tone={tone} onSaid={setSaid} onTone={setTone} onWrite={startWrite} onClose={closeSheet} /> : null}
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
function RecipientField({ label, value, accountId, autoFocus, editable, onChange, onFocus, focused }: { label: string; value: string; accountId: number; autoFocus?: boolean; editable: boolean; onChange: (text: string) => void; onFocus: () => void; focused: boolean }) {
  const p = usePalette();
  const client = useClient();
  const [caret, setCaret] = useState(value.length);
  // the people found, with the question they answer: shown and taken only while it's still the one at the caret (review, 14)
  const [found, setFound] = useState<{ ask: string; items: { name: string; email: string }[] } | null>(null);
  const token = tokenAt(value, caret);
  const query = focused ? token.query : "";
  const ask = `${accountId} ${token.start} ${token.end} ${query}`;
  useEffect(() => {
    if (!query) return setFound(null);
    let live = true;
    client
      .call("compose.suggestRecipients", { query, exclude: emailsIn(value), accountId, limit: 6 })
      .then((r) => live && setFound({ ask, items: r.items }))
      .catch(() => live && setFound(null));
    return () => {
      live = false;
    };
  }, [ask]);
  // none while it can't be changed (sent, or the AI writing for these people)
  const items = editable && found?.ask === ask ? found.items : [];
  const pick = (person: { name: string; email: string }) => {
    if (!editable || found?.ask !== ask) return;
    const next = `${value.slice(0, token.start)}${token.start > 0 ? " " : ""}${formatAddressList([person])}, ${value.slice(token.end).replace(/^\s*[,;]?\s*/, "")}`;
    onChange(next);
    setCaret(next.length);
    setFound(null);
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
          editable={editable}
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
  // Android's dialog shows three buttons at most: with three choices, Cancel is the tap outside or Back (Astra's review of step 4)
  const buttons = options.map((o) => ({ text: o.label, style: o.destructive ? ("destructive" as const) : ("default" as const), onPress: o.run }));
  Alert.alert("", undefined, options.length < 3 ? [...buttons, { text: t("common.cancel"), style: "cancel" }] : buttons, { cancelable: true });
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  // on the buttons' line, clear of Close on the left and Attach and Send on the right (two 40 pt buttons, their gap, the margin)
  titleBox: { position: "absolute", left: 112, right: 112, top: 14, height: 40, justifyContent: "center" },
  // Write's pair (76) beside Send: the margin, the pair, the gap, Send, and the same breath
  titleBoxWide: { left: 148, right: 148 },
  pair: { flexDirection: "row", height: 40, borderRadius: 20, overflow: "hidden" },
  half: { width: 38, height: 40, alignItems: "center", justifyContent: "center" },
  title: { textAlign: "center" },
  page: { paddingBottom: 40 },
  problem: { marginHorizontal: metrics.gutter, marginVertical: 8 },
  gone: { marginHorizontal: metrics.gutter, marginVertical: 8, gap: 8, alignItems: "flex-start" },
  field: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginLeft: metrics.gutter, paddingRight: metrics.gutter, borderBottomWidth: StyleSheet.hairlineWidth },
  grow: { flex: 1 },
  input: { paddingVertical: 10 },
  diamond: { width: 8, height: 8, transform: [{ rotate: "45deg" }], borderRadius: 1.5 },
  suggestion: { paddingHorizontal: metrics.gutter, paddingVertical: 8 },
  body: { fontSize: 17, lineHeight: 25, letterSpacing: -0.41, paddingHorizontal: metrics.gutter, paddingTop: 12, minHeight: 160 },
  streaming: { paddingHorizontal: metrics.gutter, paddingTop: 12, minHeight: 160, gap: 12 },
  streamText: { fontSize: 17, lineHeight: 25, letterSpacing: -0.41 },
  aiNote: { marginHorizontal: metrics.gutter - 8, marginTop: 12, paddingHorizontal: 8, paddingVertical: 10, borderRadius: 16, gap: 10 },
  undo: { paddingHorizontal: metrics.gutter, marginTop: 10, gap: 8, alignItems: "flex-start" },
  signature: { fontSize: 15, lineHeight: 21, paddingHorizontal: metrics.gutter, marginTop: 14 },
  quote: { paddingHorizontal: metrics.gutter, marginTop: 16, gap: 10 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quoted: { fontSize: 15, lineHeight: 21 },
  files: { paddingHorizontal: metrics.gutter, marginTop: 14, gap: 8 },
  file: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14 },
  dim: { opacity: 0.4 },
});
