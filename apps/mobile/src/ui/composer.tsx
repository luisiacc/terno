import { draftingOffered } from "@terno/client/ai-offer";
import type { WriteTone } from "@terno/client/ai-write";
import { nothingTyped, recipientProblem, type DraftFields } from "@terno/client/draft-fields";
import { changeFrom, emptyMessage, sendDraft } from "@terno/client/send-draft";
import { askedSend, canWaitForReply, sendsAt, type Later } from "@terno/client/send-later";
import { reminderWhen } from "@terno/client/when";
import { chooseSignature, picturesIn, resolveSignature } from "@terno/client/signature-choice";
import { insertSnippet, type SnippetInserted } from "@terno/client/snippet-fill";
import { formatBytes } from "@terno/client/format";
import { derive, serialize, type FieldState } from "@terno/client/recipient-field";
import { signatureImageHash, type Account, type Snippet } from "@terno/core";
import { t } from "@terno/i18n";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, ActionSheetIOS, ActivityIndicator, Alert, AppState, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type HostInstance, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { useClient } from "../client-context";
import { pickFiles, type PickFrom, type Picked } from "../host/pick-files";
import { nextTask } from "../host/yield";
import { attachToDraft } from "../lib/attach";
import { useBoot } from "../lib/boot";
import { fromChoices } from "../lib/compose-open";
import { composer, type ComposerOpen } from "../lib/composer";
import { haptic } from "../lib/haptics";
import { heldSend, sentTo } from "../lib/held-send";
import { takeBackScheduled, takeBackText } from "../lib/scheduled";
import { sendLaterRecord } from "../host/send-later-record";
import { commitFields, type RecipientName } from "../lib/recipient-entry";
import { sentSignature } from "../lib/sent-signature";
import { useSignaturePictures } from "../lib/signature-pictures";
import { useWatched, useWriting } from "../lib/use-writing";
import { markOf, metrics, usePalette } from "../theme";
import { FadeWords } from "./fade-words";
import { Icon } from "./icon";
import { KEYBOARD_BAR_HEIGHT, KeyboardBar } from "./keyboard-bar";
import { Pill, ripple } from "./kit";
import { menuSheet, type MenuEntry } from "./menu-store";
import { composerTools, titleInset } from "./composer-bar";
import { RecipientField, type RecipientFieldHandle } from "./recipient-field";
import { SignatureImage } from "./signature-image";
import { snack } from "./snack-store";
import { type } from "./type";
import { useReduceMotion } from "./reduce-motion";
import { WriteSheet } from "./write-sheet";
import { SendButton, SendLaterSheet } from "./send-later";
import { ModalPage } from "./modal-page";

composer.sayWith((closed) => {
  if (closed === "kept") snack.show(t("compose.savedAway"));
  else if (closed === "deleted") snack.show(t("compose.discarded"));
});

/**
 * Plan 397 §4 (design 05): the phone's composer, a page sheet over everything, with its grabber: Close, the title, Send;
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
  // Write's sheet open inside: a swipe would take the composer away under it (iOS ends the outer sheet before anyone
  // hears), so the sheet holds it; Back and Cancel close Write first (plan 399 §8, Astra's UI review, 8)
  const [inner, setInner] = useState(false);
  const reduced = useReduceMotion();
  // the last one stays drawn while its sheet slides away
  const last = useRef<ComposerOpen | null>(null);
  if (open) last.current = open;
  const shown = open ?? last.current;
  return (
    // while it's sent it stays (Astra's step 4 review, 1)
    <Modal
      visible={open !== null}
      presentationStyle="pageSheet"
      animationType={reduced ? "none" : "slide"}
      allowSwipeDismissal={!busy && !attaching && !writing && !inner}
      onRequestClose={() => {
        if (back.current?.()) return;
        if (open) void composer.close(open);
      }}
    >
      <ModalPage>{shown && <Composer key={shown.id} open={shown} back={back} onInner={setInner} />}</ModalPage>
    </Modal>
  );
}

const TITLES = { new: "compose.newMessage", reply: "compose.form.replyEmpty", replyAll: "compose.bar.replyAll", forward: "compose.form.forwardEmpty" } as const;
const PLACEHOLDERS = { new: "compose.bodyPlaceholder.new", reply: "compose.bodyPlaceholder.reply", replyAll: "compose.bodyPlaceholder.reply", forward: "compose.bodyPlaceholder.forward" } as const;

function Composer({ open, back, onInner }: { open: ComposerOpen; back: { current: (() => boolean) | null }; onInner: (shown: boolean) => void }) {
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
  /** what went wrong that isn't a recipient's (a send, a file, the account): said by the Send bar, whatever is scrolled */
  const [problem, setProblem] = useState<string | null>(open.problem);
  /** what Send found in a recipient field: said under that field, a new one each Send (plan 400, Astra's review 15) */
  const [wrong, setWrong] = useState<{ field: RecipientName; message: string } | null>(null);
  const page = useRef<ScrollViewInstance>(null);
  const toRef = useRef<RecipientFieldHandle>(null);
  const ccRef = useRef<RecipientFieldHandle>(null);
  const bccRef = useRef<RecipientFieldHandle>(null);
  const reduced = useReduceMotion();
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
  const writeShown = sheet && !held && offered;
  // plan 449 §3 (Codex 10): Send later's sheet, the composer's own as Write's is; one of the two at a time
  const [later, setLater] = useState(false);
  const laterShown = later && !held && !writeShown;
  const sheetShown = writeShown || laterShown;
  const writeButton = useRef<HostInstance>(null);
  const sendButton = useRef<HostInstance>(null);
  /** the sheet went by the user's hand: the screen reader goes back to what opened it (Write, or Send) */
  const refocus = useRef<"write" | "send" | null>(null);
  const closeSheet = useCallback(() => {
    refocus.current = "write";
    setSheet(false);
  }, []);
  const closeLater = useCallback(() => {
    refocus.current = "send";
    setLater(false);
  }, []);
  // plan 449 §3: "Hold Send to send it later", once on this phone, in the first composer that opens
  const [tip] = useState(() => !sendLaterRecord.tipShown());
  useEffect(() => {
    if (tip) sendLaterRecord.markTipShown();
  }, [tip]);
  // the gate closed under it (Pro ended, the account's AI turned off): it goes
  useEffect(() => {
    if (!offered) setSheet(false);
  }, [offered]);
  useEffect(() => {
    back.current = writeShown ? () => (closeSheet(), true) : laterShown ? () => (closeLater(), true) : null;
    onInner(sheetShown);
    return () => {
      back.current = null;
      onInner(false);
    };
  }, [back, writeShown, laterShown, sheetShown, closeSheet, closeLater, onInner]);
  useEffect(() => {
    if (sheetShown || !refocus.current) return;
    const to = refocus.current === "send" ? sendButton.current : writeButton.current;
    refocus.current = null;
    if (to) AccessibilityInfo.sendAccessibilityEvent(to, "focus");
  }, [sheetShown]);
  // the AI changed the draft (its words, an Undo): what's on screen follows
  useEffect(() => write.subscribe(() => setF(session.fields)), [write, session]);
  // plan 382 §5: snippets go in at the caret from the bar on the keyboard, with an Undo there (the snack is under this sheet)
  const lists = useWriting();
  const snippets = useWatched(lists.snippetCells.list);
  const [bodyFocused, setBodyFocused] = useState(false);
  const selection = useRef({ start: f.bodyText.length, end: f.bodyText.length });
  const bodyRef = useRef<TextInputInstance>(null);
  const [inserted, setInserted] = useState<{ name: string; undo: SnippetInserted["undo"] } | null>(null);
  useEffect(() => {
    if (bodyFocused) lists.snippets.load();
  }, [bodyFocused, lists]);
  // the body gives way to the AI's words (no blur comes from a field that's gone), and what it wrote isn't a snippet's to take out
  useEffect(() => {
    if (!writing) return;
    setBodyFocused(false);
    setInserted(null);
  }, [writing]);

  const edit = (patch: Partial<DraftFields>) => {
    // while it writes nothing here changes: the words are being written for the draft as it was
    if (write.writing || !session.edit(patch)) return;
    setF(session.fields);
    setProblem(null);
    setWrong(null);
  };
  // after the layout that unfolded it: the page goes back to the recipients at its top and the caret into the field; VoiceOver
  // says why once a Send (Android's live region on the line reads it)
  useEffect(() => {
    if (!wrong) return;
    const frame = requestAnimationFrame(() => {
      page.current?.scrollTo({ y: 0, animated: !reduced });
      ({ to: toRef, cc: ccRef, bcc: bccRef })[wrong.field].current?.focus();
      if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(wrong.message);
    });
    return () => cancelAnimationFrame(frame);
  }, [wrong]);
  // the Send bar's line is heard where it's shown, Android's by its live region
  useEffect(() => {
    if (problem && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(problem);
  }, [problem]);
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
  const signatures = boot?.signatures ?? null;
  // as it goes: read through the editor's schema, as the desktop sends it (Astra's code review of §5, 2)
  const signature = sentSignature(resolveSignature(f, accounts, signatures));
  const signatureName = signature ? signatures?.find((s) => s.id === signature.id)?.name || t("signatures.untitled") : t("compose.signature.none");
  // plan 385 §5: its pictures show under its text, as they'll go (a signature that is only a logo too; a logo shown twice,
  // twice: Astra's code review, 7), read while this is open
  const signaturePictures = picturesIn(signature?.html ?? "");
  const pictureImages = useSignaturePictures(signaturePictures.map((x) => x.hash));
  const { width: screenWidth } = useWindowDimensions();
  // each submission, Try Again too, as the draft is now: its gate and its account's signature
  const now = { offered, signature: signature?.text ?? null };

  /** Plan 382 §4: this draft's signature, another, or none (its pictures go with the one they belong to); `edit` refuses while the AI writes */
  const pickSignature = () => {
    const use = (id: string | null) => () => edit(chooseSignature(session.fields, id, accounts, signatures));
    pick(t("compose.signature"), [
      { key: "none", label: t("compose.signature.none"), checked: !signature, onPress: use(null) },
      ...(signatures ?? []).map((s): MenuEntry => ({ key: s.id, label: s.name || t("signatures.untitled"), checked: signature?.id === s.id, onPress: use(s.id) })),
    ]);
  };
  /** A snippet in place of the selection: its recipients and subject only where empty; its Undo beside the button */
  const putSnippet = (s: Snippet) => {
    // the sheet may have been open when the AI began: nothing goes in while it writes
    if (write.writing || sending) return;
    const name = s.name || t("snippets.untitled");
    const out = insertSnippet(session.fields, s, selection.current, account);
    edit(out.patch);
    // Cc or Bcc it filled are shown: nobody is added out of sight (Astra's review, 5)
    if (out.filledCopies) setFolded(false);
    selection.current = { start: out.caret, end: out.caret };
    requestAnimationFrame(() => bodyRef.current?.setSelection(out.caret, out.caret));
    setInserted({ name, undo: out.undo });
    AccessibilityInfo.announceForAccessibility(t("snippets.inserted", { name }));
  };
  const undoSnippet = () => {
    if (write.writing) return;
    const back = inserted?.undo(session.fields);
    setInserted(null);
    if (back) edit(back);
  };
  const pickSnippet = () => {
    if (!snippets?.length) return setProblem(t("mobile.snippets.empty"));
    pick(t("settings.tab.snippets"), snippets.map((s): MenuEntry => ({ key: s.id, label: s.name || t("snippets.untitled"), subtitle: s.bodyText.split("\n").find((l) => l.trim())?.trim().slice(0, 80) ?? "", onPress: () => putSnippet(s) })));
  };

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

  /** each recipient field's chips and what's typed in it, as the field last told them */
  const live = useRef<Partial<Record<RecipientName, FieldState>>>({});
  const liveState = (name: RecipientName) => (s: FieldState | null) => void (s ? (live.current[name] = s) : delete live.current[name]);
  /**
   * What's still typed in any field, committed before Send by the fields' one rule (Astra's review 3: an address in Bcc
   * typed again in To would have gone in both); the draft as it then is.
   */
  const commitRecipients = (): DraftFields => {
    // a field not shown, or not caught up with the draft, is the draft's text: all of it chips
    const stateOf = (name: RecipientName, text: string) => {
      const s = live.current[name];
      return s && serialize(s) === text ? s : derive(text, false);
    };
    const r = commitFields({ to: stateOf("to", f.toText), cc: stateOf("cc", f.ccText), bcc: stateOf("bcc", f.bccText) });
    const patch = { toText: serialize(r.fields.to), ccText: serialize(r.fields.cc), bccText: serialize(r.fields.bcc) };
    if (patch.toText !== f.toText || patch.ccText !== f.ccText || patch.bccText !== f.bccText) edit(patch);
    for (const a of r.already) AccessibilityInfo.announceForAccessibility(t("compose.recipients.already", { name: a.name || a.email }));
    return session.fields;
  };

  /** `later` (plan 449, Codex 1): Send later's choice, taken as it was picked through every question on the way */
  const send = async (confirmed = false, later?: Later) => {
    if (held) return;
    const d = commitRecipients();
    const bad = recipientProblem(d);
    if (bad) {
      // the entry it names may be in Cc or Bcc: shown, where it can be fixed (Neon's review, 11)
      if (bad.field !== "to") setFolded(false);
      haptic.warning();
      setProblem(null);
      return setWrong(bad);
    }
    if (!confirmed && emptyMessage(d)) {
      Alert.alert(t("compose.emptySend.question"), undefined, [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("common.send"), onPress: () => void send(true, later) },
      ]);
      return;
    }
    setSending(true);
    composer.setBusy(open, true);
    const settings = boot?.settings;
    const out = await sendDraft(client, session, { holdSeconds: settings?.undoSend ? settings.undoSendSeconds : null, signature, ...(later && { later }) });
    // held for Undo is an act taken (a tap); sent at once is the outcome itself (plan 399 §5)
    if (out.kind === "held") {
      haptic.act();
      heldSend.show({ draftId: out.draftId, goesAt: out.goesAt, windowMs: out.windowMs, ...sentTo(d) });
      composer.sent(open);
    } else if (out.kind === "sent") {
      haptic.success();
      composer.sent(open);
    } else if (out.kind === "scheduled") {
      haptic.act();
      composer.sent(open);
      const draftId = out.draftId;
      // its Undo reopens the draft only if no composer has opened since it was offered, and none is open then (Codex review 4)
      const offered = composer.generation();
      snack.show(t(out.unlessReply ? "sendLater.scheduledUnlessReply" : "sendLater.scheduled", { when: reminderWhen(out.at) }), async () => {
        const r = await takeBackScheduled(client, draftId, (draft) => (composer.generation() === offered ? composer.open(client, { kind: "draft", draft }, accounts, open.within, { idle: true }) : Promise.resolve(false)));
        const said = takeBackText(r);
        if (said?.error) snack.error(said.text);
        else if (said) snack.show(said.text);
      });
    } else {
      haptic.error();
      setSending(false);
      composer.setBusy(open, false);
      setProblem(out.message);
    }
  };

  // files belong to the account they came to: another From can't carry them (the desktop's rule; review, 10)
  const fromLocked = files.length > 0 || adding > 0 || picking;
  // in a space, its accounts (and the draft's own): Astra's review, 7
  const froms = fromChoices(accounts, open.within, f.accountId);
  const pickFrom = () => {
    if (froms.length < 2) return;
    if (fromLocked) return setProblem(t("mobile.compose.fromFiles", { email: account?.email ?? "" }));
    choose(froms.map((a) => ({ label: a.email, run: () => void switchFrom(a.id) })));
  };
  /** a signature's pictures a send undone left go first, under the account they were made for (Astra's code review of §5, 1) */
  const switchFrom = async (accountId: number) => {
    if (write.writing) return;
    const changed = await changeFrom(session, accountId);
    setF(session.fields);
    setProblem(changed ? null : t("mobile.compose.fromUnsaved"));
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
      const result = await attachToDraft({ rpc: client, session, accounts, signature, open: still, yieldTo: nextTask }, picked.files);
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
  const attachChoices = [
    { label: t("mobile.compose.photoLibrary"), run: () => void attachFrom("photos") },
    { label: t("mobile.compose.takePhoto"), run: () => void attachFrom("camera") },
    { label: t("mobile.compose.chooseFile"), run: () => void attachFrom("files") },
  ];
  const attach = () => choose(attachChoices);
  // a narrow phone's More: Write, then Attach's choices in one menu (plan 400, Astra's review 16)
  const tools = composerTools(screenWidth, offered);
  const more = () => pick(undefined, [{ key: "write", label: t("aiDraft.button"), onPress: () => setSheet(true) }, ...attachChoices.map((c): MenuEntry => ({ key: c.label, label: c.label, onPress: c.run }))]);

  /**
   * Plan 448: the time Ask's sentence named exactly, while it's ahead, is what Send schedules (a guess is only offered in
   * Send later). Send takes the time it shows, with Don't send if they reply when that's on (Codex's code review, 1); the
   * page draws again as it goes by, and one tapped just as it went is refused, never sent at once under the label (7)
   */
  const exactAt = sendsAt(open.asked, Date.now());
  const [, expired] = useState(0);
  useEffect(() => {
    if (exactAt === null) return;
    const timer = setTimeout(() => expired((n) => n + 1), Math.max(0, exactAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [exactAt]);
  const unlessReply = useSyncExternalStore(sendLaterRecord.subscribe, sendLaterRecord.unlessReply);
  const askedLater = (): Later | undefined => askedSend(exactAt, { reply: canWaitForReply(f), unlessReply });

  const openLater = () => {
    if (held) return;
    // the sheet sits at the page's foot: the keyboard would cover its times (Codex review 5)
    Keyboard.dismiss();
    haptic.held();
    setLater(true);
  };
  // the sheet goes, then the send it chose (Send's own checks and questions, the time with them)
  const pickLater = (chosen: Later) => {
    setLater(false);
    void send(false, chosen);
  };
  const sendNow = () => {
    setLater(false);
    void send();
  };

  return (
    <View style={[styles.sheet, { backgroundColor: p.bg }]}>
      {/* under Write's sheet, nothing here is read out or reached (it's modal) */}
      <View style={styles.grow} accessibilityElementsHidden={sheetShown} importantForAccessibility={sheetShown ? "no-hide-descendants" : "auto"}>
        <View style={styles.bar}>
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("common.close")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={cancel} style={[styles.round, { backgroundColor: p.fill }, held && styles.dim]}>
            <Icon name="close" size={17} color={p.ink} />
          </Pressable>
          {/* centred on the sheet, as iOS's own bars, whatever sits on each side (clear of Write's pair when it's there) */}
          <View pointerEvents="none" style={[styles.titleBox, { left: titleInset(tools), right: titleInset(tools) }]}>
            <Text accessibilityRole="header" numberOfLines={1} style={[type.headline, styles.title, { color: p.ink }]}>
              {t(TITLES[f.mode])}
            </Text>
          </View>
          <View style={styles.grow} />
          {tools === "more" ? (
            <Pressable {...ripple(p)} ref={writeButton} accessibilityRole="button" accessibilityLabel={t("threadMenu.more")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={more} style={[styles.round, { backgroundColor: p.fill }, held && styles.dim]}>
              <Icon name="ellipsis" size={18} color={p.ink} />
            </Pressable>
          ) : tools === "pair" ? (
            // Write and Attach share one capsule, as the design's paired glass buttons: the title keeps its room
            <View style={[styles.pair, { backgroundColor: p.fill }, held && styles.dim]}>
              <Pressable {...ripple(p)} ref={writeButton} accessibilityRole="button" accessibilityLabel={t("aiDraft.button")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={() => setSheet(true)} style={styles.half}>
                <Icon name="write" size={18} color={p.ink} />
              </Pressable>
              <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("mobile.compose.attach")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={attach} style={styles.half}>
                <Icon name="attachment" size={18} color={p.ink} />
              </Pressable>
            </View>
          ) : (
            <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("mobile.compose.attach")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={attach} style={[styles.round, { backgroundColor: p.fill }, held && styles.dim]}>
              <Icon name="attachment" size={18} color={p.ink} />
            </Pressable>
          )}
          <SendButton ref={sendButton} sending={sending} held={held} label={exactAt !== null ? t("sendLater.asked", { when: reminderWhen(exactAt) }) : undefined} onSend={() => void send(false, askedLater())} onLater={openLater} />
        </View>
        {/* by Send, never at the top of a long draft scrolled away (plan 400, Astra's review 15) */}
        {problem ? (
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[type.subhead, styles.problem, { color: p.danger }]}>
            {problem}
          </Text>
        ) : exactAt !== null ? (
          // plan 448: the time Ask's sentence named is what Send does, said by it (the desktop's Send says it on itself)
          <Text style={[type.footnote, styles.tip, { color: p.ink2 }]}>{t("mobile.compose.sendsAt", { when: reminderWhen(exactAt) })}</Text>
        ) : tip ? (
          <Text style={[type.footnote, styles.tip, { color: p.ink2 }]}>{t("mobile.sendLater.tip")}</Text>
        ) : null}
        {/* the keyboard follows the finger down on iOS (plan 400, Astra's review 16) */}
        <ScrollView ref={page} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"} automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.page, bodyFocused && styles.pageOverBar]}>
          {status === "gone" ? (
            <View style={styles.gone}>
              <Text style={[type.subhead, { color: p.ink2 }]}>{t("compose.recovery.missing")}</Text>
              <Pill label={t("compose.recovery.copy")} onPress={() => void session.saveAsNew()} />
            </View>
          ) : null}
          <RecipientField editable={!sending && !writing} label={t("compose.to")} value={f.toText} others={[f.ccText, f.bccText]} accountId={f.accountId} autoFocus={f.mode === "new" || f.mode === "forward"} ref={toRef} problem={wrong?.field === "to" ? wrong.message : null} onChange={(toText) => edit({ toText })} onState={liveState("to")} />
          {folded ? (
            <Pressable {...ripple(p)} accessibilityRole="button" onPress={() => setFolded(false)} style={[styles.field, { borderBottomColor: p.hair }]}>
              <Text numberOfLines={1} style={[type.body, { color: p.ink2 }]}>
                {t("mobile.compose.ccBccFrom")} <Text style={{ color: p.inkRead }}>{account?.email ?? ""}</Text>
              </Text>
            </Pressable>
          ) : (
            <>
              <RecipientField editable={!sending && !writing} label={t("compose.cc")} value={f.ccText} others={[f.toText, f.bccText]} accountId={f.accountId} ref={ccRef} problem={wrong?.field === "cc" ? wrong.message : null} onChange={(ccText) => edit({ ccText })} onState={liveState("cc")} />
              <RecipientField editable={!sending && !writing} label={t("compose.bcc")} value={f.bccText} others={[f.toText, f.ccText]} accountId={f.accountId} ref={bccRef} problem={wrong?.field === "bcc" ? wrong.message : null} onChange={(bccText) => edit({ bccText })} onState={liveState("bcc")} />
              <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={`${t("compose.from")}: ${account?.email ?? ""}`} disabled={froms.length < 2 || writing} onPress={pickFrom} style={[styles.field, { borderBottomColor: p.hair }]}>
                <Text style={[type.body, { color: p.ink2 }]}>{t("compose.from")}:</Text>
                {account ? <AccountMark account={account} /> : null}
                <Text numberOfLines={1} style={[type.body, styles.grow, { color: p.ink }]}>
                  {account?.email ?? ""}
                </Text>
                {froms.length > 1 && !fromLocked ? <Icon name="down" size={13} color={p.ink2} /> : null}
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
              style={[type.body, styles.grow, styles.input, { color: p.ink }]}
              returnKeyType="next"
              // Next goes on to the message, the keyboard staying up (plan 400, Astra's review 16)
              submitBehavior="submit"
              onSubmitEditing={() => bodyRef.current?.focus()}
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
            ref={bodyRef}
            accessibilityLabel={t("compose.body")}
            value={f.bodyText}
            onChangeText={editBody}
            onSelectionChange={(e) => void (selection.current = e.nativeEvent.selection)}
            onFocus={() => setBodyFocused(true)}
            onBlur={() => {
              setBodyFocused(false);
              void session.flush();
            }}
            editable={!sending}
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
                  <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("mobile.compose.removeFile", { name: a.filename })} disabled={held} hitSlop={8} onPress={() => edit({ attachments: (f.attachments ?? []).filter((x) => x.assetId !== a.assetId) })}>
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
          {signatures?.length ? (
            <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={`${t("compose.signature")}: ${signatureName}`} accessibilityState={{ disabled: held }} disabled={held} onPress={pickSignature} style={[styles.signatureChoice, held && styles.dim]}>
              <Text style={[type.footnote, { color: p.ink2 }]}>
                {t("compose.signature")}: {signatureName}
              </Text>
              <Icon name="down" size={11} color={p.ink2} />
            </Pressable>
          ) : null}
          {signature?.text.trim() ? <Text style={[styles.signature, { color: p.ink2 }]}>{signature.text.trim()}</Text> : null}
          {signaturePictures.length ? (
            <View style={styles.signaturePictures}>
              {signaturePictures.map((x, i) => (
                <SignatureImage key={`${x.hash}-${i}`} uri={pictureImages.uri(x.hash)} width={x.width} max={screenWidth - 2 * metrics.gutter} />
              ))}
            </View>
          ) : null}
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
        {bodyFocused && !writing ? (
          <KeyboardBar>
            <Pill icon="snippet" label={t("settings.tab.snippets")} disabled={held} onPress={pickSnippet} />
            {inserted ? <Pill icon="undo" label={t("mobile.compose.snippetUndo", { name: inserted.name })} disabled={held} onPress={undoSnippet} /> : null}
          </KeyboardBar>
        ) : null}
      </View>
      {laterShown ? <SendLaterSheet reply={canWaitForReply(f)} asked={open.asked} onLater={pickLater} onNow={sendNow} onClose={closeLater} /> : null}
      {writeShown ? <WriteSheet reply={f.mode === "reply" || f.mode === "replyAll"} words={f.bodyText.trim().length > 0} said={said} tone={tone} onSaid={setSaid} onTone={setTone} onWrite={startWrite} onClose={closeSheet} /> : null}
    </View>
  );
}

/** an account's mark: its diamond, in its color (accounts are diamonds, categories dots) */
function AccountMark({ account }: { account: Account }) {
  const p = usePalette();
  return <View style={[styles.diamond, { backgroundColor: markOf(p, account.color) }]} />;
}

/**
 * Plan 382: one of a list that may be long (snippets, signatures): iOS's action sheet, which scrolls; Android's menu
 * sheet (its dialog shows three buttons at most). The one in use is marked where the platform can.
 */
function pick(title: string | undefined, entries: MenuEntry[]): void {
  if (Platform.OS !== "ios") return void menuSheet.open(entries, title);
  const labels = [...entries.map((e) => (e.checked ? `✓ ${e.label}` : e.label)), t("common.cancel")];
  ActionSheetIOS.showActionSheetWithOptions({ ...(title ? { title } : {}), options: labels, cancelButtonIndex: entries.length }, (i) => entries[i]?.onPress?.());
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

/** what's written, a little airier than reading's body: 25 on iOS (as before), 27 on Android */
const WRITING_LINE = type.body.lineHeight! + 3;

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  // on the buttons' line, clear of Close on one side and the tools and Send on the other (its insets: `titleInset`)
  titleBox: { position: "absolute", top: 14, height: 40, justifyContent: "center" },
  pair: { flexDirection: "row", height: 40, borderRadius: 20, overflow: "hidden" },
  half: { width: 38, height: 40, alignItems: "center", justifyContent: "center" },
  title: { textAlign: "center" },
  page: { paddingBottom: 40 },
  pageOverBar: { paddingBottom: 40 + KEYBOARD_BAR_HEIGHT },
  signatureChoice: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", minHeight: 44, paddingHorizontal: metrics.gutter, marginTop: 6 },
  problem: { marginHorizontal: metrics.gutter, marginVertical: 8 },
  tip: { marginHorizontal: metrics.gutter, marginTop: 2, marginBottom: 6, textAlign: "right" },
  gone: { marginHorizontal: metrics.gutter, marginVertical: 8, gap: 8, alignItems: "flex-start" },
  field: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginLeft: metrics.gutter, paddingRight: metrics.gutter, borderBottomWidth: StyleSheet.hairlineWidth },
  grow: { flex: 1 },
  input: { paddingVertical: 10 },
  diamond: { width: 8, height: 8, transform: [{ rotate: "45deg" }], borderRadius: 1.5 },
  body: { ...type.body, lineHeight: WRITING_LINE, paddingHorizontal: metrics.gutter, paddingTop: 12, minHeight: 160 },
  streaming: { paddingHorizontal: metrics.gutter, paddingTop: 12, minHeight: 160, gap: 12 },
  streamText: { ...type.body, lineHeight: WRITING_LINE },
  aiNote: { marginHorizontal: metrics.gutter - 8, marginTop: 12, paddingHorizontal: 8, paddingVertical: 10, borderRadius: 16, gap: 10 },
  undo: { paddingHorizontal: metrics.gutter, marginTop: 10, gap: 8, alignItems: "flex-start" },
  signature: { ...type.subhead, lineHeight: type.subhead.lineHeight! + 1, paddingHorizontal: metrics.gutter, marginTop: 14 },
  signaturePictures: { paddingHorizontal: metrics.gutter, marginTop: 8, gap: 6, alignItems: "flex-start" },
  quote: { paddingHorizontal: metrics.gutter, marginTop: 16, gap: 10 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quoted: { ...type.subhead, lineHeight: type.subhead.lineHeight! + 1 },
  files: { paddingHorizontal: metrics.gutter, marginTop: 14, gap: 8 },
  file: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14 },
  dim: { opacity: 0.4 },
});
