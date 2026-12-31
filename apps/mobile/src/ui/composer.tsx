import { sameDraftSender, senders } from "@terno/client/compose-fields";
import { removeDraftAttachment } from "@terno/client/forward-attachments";
import { draftingOffered } from "@terno/client/ai-offer";
import { oneButton } from "@terno/client/one-button";
import { nothingTyped, recipientProblem, type DraftFields } from "@terno/client/draft-fields";
import { changeFrom, emptyMessage, sendDraft } from "@terno/client/send-draft";
import { askedSend, canWaitForReply, sendsAt, type Later } from "@terno/client/send-later";
import { reminderWhen } from "@terno/client/when";
import { chooseSignature, picturesIn, resolveSignature } from "@terno/client/signature-choice";
import { rememberSignature } from "@terno/client/signature-list";
import { insertSnippet, type SnippetInserted } from "@terno/client/snippet-fill";
import { formatBytes } from "@terno/client/format";
import { derive, serialize, type FieldState } from "@terno/client/recipient-field";
import { sameSender, BODY_GLANCE_MAX, readBody, signatureImageHash, type Snippet } from "@terno/core";
import { localeTag, t } from "@terno/i18n";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, ActionSheetIOS, ActivityIndicator, Alert, AppState, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type HostInstance, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { useClient } from "../client-context";
import { ternoSpeech } from "../../modules/terno-speech";
import { pickFiles, type PickFrom, type Picked } from "../host/pick-files";
import { nextTask } from "../host/yield";
import { attachToDraft } from "../lib/attach";
import { DictationSession, activePhase, dictationNames, spaced } from "@terno/client/dictation";
import { useSendSound } from "../lib/use-send-sound";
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
import { metrics, usePalette } from "../theme";
import { ComposerBody } from "./composer-body";
import { ComposerEnvelope } from "./composer-envelope";
import { ComposerHead } from "./composer-head";
import { ComposerTools, type ToolsMode } from "./composer-tools";
import { Icon } from "./icon";
import { KEYBOARD_BAR_HEIGHT, KeyboardBar } from "./keyboard-bar";
import { Pill, ripple } from "./kit";
import { menuSheet, type MenuEntry } from "./menu-store";
import type { RecipientFieldHandle } from "./recipient-field";
import { SignatureImage } from "./signature-image";
import { snack } from "./snack-store";
import { type } from "./type";
import { useReduceMotion } from "./reduce-motion";
import { SendLaterSheet } from "./send-later";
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
 * Plan 462 ("One button"): To and the account on one line (Cc, Bcc, From and a reply's Subject behind it), Send later a
 * clock beside Send, the quote a "…", and the tools on a bar riding the keyboard, with one AI button (where the gate
 * offers it) that reads the body and drafts, writes, fills or improves; while it writes, the words come into the body's
 * place at a reading pace and nothing else here can be changed, sent or closed.
 */
export function ComposerHost() {
  // what Back closes first (Android: the Modal hears it, never a BackHandler): Send later's sheet, when it's open
  const back = useRef<(() => boolean) | null>(null);
  const open = useSyncExternalStore(composer.subscribe, composer.current);
  const busy = useSyncExternalStore(composer.subscribe, composer.busy);
  const attaching = useSyncExternalStore(composer.subscribe, composer.attaching);
  const writing = useSyncExternalStore(composer.subscribe, composer.writing);
  // Send later's sheet open inside: a swipe would take the composer away under it (iOS ends the outer sheet before anyone
  // hears), so the sheet holds it; Back and Cancel close it first (plan 399 §8, Astra's UI review, 8)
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
/** plan 462: where the AI button is there, the body says it takes a note too */
const AI_PLACEHOLDERS = { new: "mobile.compose.placeholder.newAi", reply: "mobile.compose.placeholder.replyAi", replyAll: "mobile.compose.placeholder.replyAi", forward: "compose.bodyPlaceholder.forward" } as const;

function Composer({ open, back, onInner }: { open: ComposerOpen; back: { current: (() => boolean) | null }; onInner: (shown: boolean) => void }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const sound = useSendSound();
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
  const writing = ai.phase === "writing" || ai.phase === "reading";
  const held = sending || adding > 0 || picking || writing;
  const offered = draftingOffered({ devAi: boot?.devAi ?? null, settings: boot?.settings ?? null, accounts }, f.accountId);
  // a note typed for it asks at Send from here on, whatever becomes of the AI
  useEffect(() => {
    if (offered) write.offered();
  }, [offered, write]);
  // plan 505: AI hidden while this was open (on another device): what runs ends, and nothing of it waits here
  const noAi = boot?.settings.hideAi === true;
  useEffect(() => {
    if (!noAi) return;
    write.stop();
    write.dismiss();
    write.dropSuggestion();
  }, [noAi, write]);
  // plan 449 §3 (Codex 10): Send later's sheet, the composer's own
  const [later, setLater] = useState(false);
  const laterShown = later && !held;
  const sheetShown = laterShown;
  const aiButton = useRef<HostInstance>(null);
  const sendButton = useRef<HostInstance>(null);
  const laterButton = useRef<HostInstance>(null);
  /** the sheet went by the user's hand: the screen reader goes back to what opened it (the clock, or a held Send) */
  const refocus = useRef<"send" | "clock" | null>(null);
  const opener = useRef<"send" | "clock">("clock");
  const closeLater = useCallback(() => {
    refocus.current = opener.current;
    setLater(false);
  }, []);
  useEffect(() => {
    back.current = laterShown ? () => (closeLater(), true) : null;
    onInner(sheetShown);
    return () => {
      back.current = null;
      onInner(false);
    };
  }, [back, laterShown, sheetShown, closeLater, onInner]);
  useEffect(() => {
    if (sheetShown || !refocus.current) return;
    const to = refocus.current === "send" ? sendButton.current : laterButton.current;
    refocus.current = null;
    if (to) AccessibilityInfo.sendAccessibilityEvent(to, "focus");
  }, [sheetShown]);
  // plan 462 (Codex 12): said once when the words are in, never each frame as they come
  const wasWriting = useRef(false);
  useEffect(() => {
    const writingNow = ai.phase === "writing";
    if (wasWriting.current && !writingNow && ai.phase === "idle") {
      const words = (ai.suggestion ?? (write.untouched ? session.fields.bodyText : "")).trim();
      if (words) AccessibilityInfo.announceForAccessibility(t("aiDraft.live.ready", { count: words.split(/\s+/).length }));
    }
    wasWriting.current = writingNow;
  }, [ai, write, session]);
  /** a reply opens with the caret in the body; once the AI has written, the body drawn again doesn't take the keyboard back */
  const [aiWrote, setAiWrote] = useState(false);
  useEffect(() => {
    if (writing) setAiWrote(true);
  }, [writing]);
  /** the page follows the words as they're written, unless the user scrolled away */
  const follow = useRef(true);
  useEffect(() => {
    if (writing) follow.current = true;
  }, [writing]);
  /** ✕ on the refinements: hidden for the text it was closed on */
  const [refineClosedOn, setRefineClosedOn] = useState<string | null>(null);
  // a new run offers its refinements again, even if it wrote the same words
  useEffect(() => {
    if (writing) setRefineClosedOn(null);
  }, [writing]);
  // plan 382 §5: snippets go in at the caret from the bar on the keyboard, with an Undo there (the snack is under this sheet)
  const lists = useWriting();
  const snippets = useWatched(lists.snippetCells.list);
  /** the body as this screen last set it: a change from elsewhere (the AI) moves the caret to its end */
  const f0 = useRef(f.bodyText);
  const selection = useRef({ start: f.bodyText.length, end: f.bodyText.length });
  // the AI changed the draft (its words, an Undo): what's on screen follows, and the caret is at the end of the new
  // words, where a phrase dictated next goes (not where it was in the words they replaced)
  useEffect(
    () =>
      write.subscribe(() => {
        const next = session.fields;
        const end = next.bodyText.length;
        if (next.bodyText !== f0.current) selection.current = { start: end, end };
        f0.current = next.bodyText;
        setF(next);
      }),
    [write, session],
  );
  const bodyRef = useRef<TextInputInstance>(null);
  const [inserted, setInserted] = useState<{ name: string; undo: SnippetInserted["undo"] } | null>(null);
  // the list the snippets tool opens, read once this composer is
  useEffect(() => {
    lists.snippets.load();
  }, [lists]);
  // the body gives way to the AI's words (no blur comes from a field that's gone), and what it wrote isn't a snippet's to take out
  useEffect(() => {
    if (!writing) return;
    setInserted(null);
  }, [writing]);
  // a snippet's Undo is there for a moment, then the tools come back
  useEffect(() => {
    if (!inserted) return;
    const timer = setTimeout(() => setInserted(null), SNIPPET_UNDO_MS);
    return () => clearTimeout(timer);
  }, [inserted]);

  const edit = (patch: Partial<DraftFields>) => {
    // while it writes nothing here changes: the words are being written for the draft as it was
    if (write.writing || !session.edit(patch)) return;
    // Improve's suggestion was for the words as they were: a snippet or a phrase changes them too (Codex's code review, 6)
    if (patch.bodyText !== undefined) write.dropSuggestion();
    f0.current = session.fields.bodyText;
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
  const editBody = (bodyText: string) => {
    edit({ bodyText, ...(f.bodyHtml ? { bodyHtml: "" } : {}) });
  };
  // plan 462 §3: dictation on the device. A finished phrase goes in at the caret as one edit, the first in place of what
  // was selected as listening began (Codex's code review, 7); the phrase still being heard is ghost text there, never in
  // the draft
  const heard = useRef<(text: string) => void>(() => {});
  heard.current = (text: string) => {
    const body = session.fields.bodyText;
    const at = Math.min(selection.current.start, body.length);
    const to = Math.min(Math.max(selection.current.end, at), body.length);
    const words = spaced(body.slice(0, at) + body.slice(to), at, text);
    editBody(body.slice(0, at) + words + body.slice(to));
    const caret = at + words.length;
    selection.current = { start: caret, end: caret };
  };
  const [dictation] = useState(() => new DictationSession(ternoSpeech, { locale: () => localeTag(), commit: (text) => heard.current(text) }));
  const dictated = useSyncExternalStore(useCallback((l: () => void) => dictation.subscribe(l), [dictation]), () => dictation.state);
  const phase = activePhase(dictated.phase);
  const listening = phase !== null;
  // whichever way the composer closes, what was heard goes in before the draft is stored (Codex's code review, 3)
  useEffect(() => composer.beforeClose(open, () => dictation.flush()), [open, dictation]);
  const [micOffered, setMicOffered] = useState(false);
  useEffect(() => {
    let live = true;
    void DictationSession.offered(ternoSpeech, localeTag()).then((yes) => live && setMicOffered(yes));
    return () => {
      live = false;
      dictation.end();
    };
  }, [dictation]);
  // what went wrong, said by the Send bar; the caret comes back to the body when it's done
  useEffect(() => {
    if (dictated.phase === "denied") setProblem(t("mobile.compose.dictate.denied"));
    else if (dictated.phase === "unavailable") setProblem(t("mobile.compose.dictate.unavailable"));
    else if (dictated.phase === "failed") setProblem(t("mobile.compose.dictate.failed"));
  }, [dictated.phase]);
  const wasListening = useRef(false);
  useEffect(() => {
    if (wasListening.current && !listening) {
      const caret = selection.current.start;
      requestAnimationFrame(() => {
        bodyRef.current?.focus();
        bodyRef.current?.setSelection(caret, caret);
      });
    }
    wasListening.current = listening;
  }, [listening]);
  const dictate = () => {
    if (held) return;
    setProblem(null);
    Keyboard.dismiss();
    void dictation.start(dictationNames(session.fields.toText));
  };
  // the last words are stored before the app goes to the background (review, 3)
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      // what was heard stays (§3): it goes in before the draft is stored
      dictation.leave(state, Platform.OS);
      void session.flush();
    });
    return () => sub.remove();
  }, [session, dictation]);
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
    const use = (id: string | null) => () => {
      edit(chooseSignature(session.fields, id, accounts, signatures));
      // plan 504: a From with none of its own keeps it (once the draft took it: `edit` refuses while the AI writes)
      if (id && session.fields.signature?.id === id) rememberSignature(client, session.fields, id);
    };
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

  /** the one AI button (plan 462 §2) */
  const pressAi = () => {
    if (held) return;
    dictation.flush();
    if (!write.press(now)) return;
    Keyboard.dismiss();
    setProblem(null);
  };
  const undoWrite = () => {
    // a phrase still being heard goes in first: the Undo is exact over the words as they then are (Codex's round 2, 4)
    dictation.flush();
    const undone = write.undo();
    if (!undone) return;
    // typed over since: those words are one Undo away (the desktop's edited Undo, plan 161); the snack says it to the reader
    // typed over since: "Bring back" stays under the body until the draft moves on (Codex 6: the snack is under this sheet)
    AccessibilityInfo.announceForAccessibility(t(undone.edited ? "aiDraft.undone" : "mobile.write.restored"));
  };

  const cancel = () => {
    if (held) return;
    dictation.flush();
    if (nothingTyped(session.fields)) return void composer.close(open);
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

  /**
   * `later` (plan 449, Codex 1): Send later's choice, taken as it was picked through every question on the way. `asked`:
   * the questions already answered (a message with nothing in it; plan 462 Codex 1, a note for AI that would go as the
   * email).
   */
  const sendWaits = useRef(false);
  const send = async (asked: { empty?: boolean; note?: boolean } = {}, later?: Later) => {
    if (held || !sameDraftSender(f, session.fields)) return;
    // every word heard is in before it goes: the recognizer's last final, or the ghost (Codex's code review, 4)
    if (dictation.active) {
      // one Send waits; it goes on only if this composer is still the one open (a pull down meanwhile stores the draft
      // instead: Codex's round 2, 1)
      if (sendWaits.current) return;
      sendWaits.current = true;
      await dictation.settle();
      sendWaits.current = false;
      if (composer.current()?.session !== session) return;
      return send(asked, later);
    }
    const d = commitRecipients();
    const bad = recipientProblem(d);
    if (bad) {
      // the entry it names may be in Cc or Bcc: shown, where it can be fixed (Neon's review, 11)
      if (bad.field !== "to") setFolded(false);
      haptic.warning();
      setProblem(null);
      return setWrong(bad);
    }
    // a body known as a note asks even once AI is off or hidden (plan 505), with nothing left to write from it
    if (!asked.note && write.isNote(d.bodyText)) {
      Alert.alert(t("aiDraft.note.question"), undefined, [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("aiDraft.note.sendAnyway"), onPress: () => void send({ ...asked, note: true }, later) },
        ...(offered ? [{ text: t("mobile.compose.ai.writeIt"), style: "default" as const, onPress: pressAi }] : []),
      ]);
      return;
    }
    if (!asked.empty && emptyMessage(d)) {
      Alert.alert(t("compose.emptySend.question"), undefined, [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("common.send"), onPress: () => void send({ ...asked, empty: true }, later) },
      ]);
      return;
    }
    setSending(true);
    composer.setBusy(open, true);
    const settings = boot?.settings;
    const out = await sendDraft(client, session, { holdSeconds: settings?.undoSend ? settings.undoSendSeconds : null, signature, ...(later && { later }) });
    sound(out.kind);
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
  const fromLocked = adding > 0 || picking;
  // in a space, its accounts (and the draft's own): Astra's review, 7
  const froms = senders(fromChoices(accounts, open.within, f.accountId).filter((a) => !files.length || a.id === f.accountId));
  const currentFrom = froms.find((a) => a.id === f.accountId && sameSender(a.sendAs, f.sendAs));
  const canChooseFrom = froms.length > 1 || Boolean(f.sendAs && froms.length);
  const pickFrom = () => {
    if (!canChooseFrom) return;
    if (fromLocked) return setProblem(t("mobile.compose.fromFiles", { email: account?.email ?? "" }));
    pick(t("compose.from"), froms.map((a) => ({ key: a.value, label: a.label, checked: a === currentFrom, onPress: () => void switchFrom(a.id, a.sendAs) })));
  };
  /** a signature's pictures a send undone left go first, under the account they were made for (Astra's code review of §5, 1) */
  const switchFrom = async (accountId: number, sendAs: string | null) => {
    if (write.writing) return;
    const changed = await changeFrom(session, accountId, sendAs);
    setF(session.fields);
    setProblem(changed ? null : t("mobile.compose.fromUnsaved"));
  };

  /** Assets added manually during this composer session so removing them never pollutes `forwardExcluded` (plan 545). */
  const manualAssets = useRef(new Set<string>());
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
      const beforeIds = new Set((session.fields.attachments ?? []).map((a) => a.assetId));
      const result = await attachToDraft({ rpc: client, session, accounts, signature, open: still, yieldTo: nextTask }, picked.files);
      for (const a of session.fields.attachments ?? []) if (!beforeIds.has(a.assetId)) manualAssets.current.add(a.assetId);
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

  const openLater = (from: "send" | "clock") => {
    if (held) return;
    opener.current = from;
    // the sheet sits at the page's foot: the keyboard would cover its times (Codex review 5)
    Keyboard.dismiss();
    haptic.held();
    setLater(true);
  };
  // the sheet goes, then the send it chose (Send's own checks and questions, the time with them)
  const pickLater = (chosen: Later) => {
    setLater(false);
    void send({}, chosen);
  };
  const sendNow = () => {
    setLater(false);
    void send();
  };

  // what the bar shows (plan 462): Stop while the AI works; the ways to change what it just wrote; a snippet's Undo; the tools
  const gapsLeft = ai.last === "fill" && readBody(f.bodyText, { limit: BODY_GLANCE_MAX }).gaps.length > 0;
  const mode: ToolsMode = writing
    ? { kind: "busy", reading: ai.phase === "reading" }
    : listening
      ? { kind: "listening", phase, subscribe: dictation.subscribeLevel }
      : inserted
      ? { kind: "snippet", name: inserted.name }
      : ai.phase === "idle" && ai.suggestion === null && write.untouched && refineClosedOn !== f.bodyText && ai.last === "write" && offered
        ? { kind: "refine" }
        : ai.phase === "idle" && write.untouched && refineClosedOn !== f.bodyText && ai.last === "fill"
          ? { kind: "filled", again: gapsLeft && offered }
          : { kind: "tools", button: offered ? oneButton(f) : null };

  return (
    <View style={[styles.sheet, { backgroundColor: p.bg }]}>
      {/* under Send later's sheet, nothing here is read out or reached (it's modal) */}
      <View style={styles.grow} accessibilityElementsHidden={sheetShown} importantForAccessibility={sheetShown ? "no-hide-descendants" : "auto"}>
        <ComposerHead
          title={t(TITLES[f.mode])}
          held={held}
          sending={sending}
          sendLabel={exactAt !== null ? t("sendLater.asked", { when: reminderWhen(exactAt) }) : undefined}
          sendRef={sendButton}
          laterRef={laterButton}
          onClose={cancel}
          onSend={() => void send({}, askedLater())}
          onLater={() => openLater(sendButton.current && Keyboard.isVisible() ? "send" : "clock")}
        />
        {/* by Send, never at the top of a long draft scrolled away (plan 400, Astra's review 15) */}
        {problem ? (
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[type.subhead, styles.problem, { color: p.danger }]}>
            {problem}
          </Text>
        ) : exactAt !== null ? (
          // plan 448: the time Ask's sentence named is what Send does, said by it (the desktop's Send says it on itself)
          <Text style={[type.footnote, styles.tip, { color: p.ink2 }]}>{t("mobile.compose.sendsAt", { when: reminderWhen(exactAt) })}</Text>
        ) : null}
        {/* the keyboard follows the finger down on iOS (plan 400, Astra's review 16) */}
        <ScrollView
          ref={page}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
          automaticallyAdjustKeyboardInsets
          onScrollBeginDrag={() => void (follow.current = false)}
          onContentSizeChange={() => {
            if (writing && follow.current) page.current?.scrollToEnd({ animated: false });
          }}
          contentContainerStyle={styles.page}
        >
          {status === "gone" ? (
            <View style={styles.gone}>
              <Text style={[type.subhead, { color: p.ink2 }]}>{t("compose.recovery.missing")}</Text>
              <Pill label={t("compose.recovery.copy")} onPress={() => void session.saveAsNew()} />
            </View>
          ) : null}
          <ComposerEnvelope
            f={f}
            account={account}
            folded={folded}
            onFold={setFolded}
            editable={!sending && !writing}
            wrong={wrong}
            refs={{ to: toRef, cc: ccRef, bcc: bccRef }}
            fromLabel={currentFrom?.label}
            canPickFrom={canChooseFrom && !fromLocked}
            onPickFrom={pickFrom}
            onEdit={edit}
            liveState={liveState}
            onSubjectDone={() => bodyRef.current?.focus()}
          />
          <ComposerBody
            bodyRef={bodyRef}
            text={f.bodyText}
            placeholder={t((offered ? AI_PLACEHOLDERS : PLACEHOLDERS)[f.mode])}
            editable={!sending && !writing}
            autoFocus={!aiWrote && (f.mode === "reply" || f.mode === "replyAll")}
            write={write}
            ai={ai}
            now={now}
            files={files.length}
            ghost={listening ? { at: Math.min(selection.current.start, f.bodyText.length), to: Math.min(Math.max(selection.current.end, selection.current.start), f.bodyText.length), text: dictated.ghost } : null}
            undoHere={ai.canUndo && ai.phase === "idle" && mode.kind !== "refine" && mode.kind !== "filled"}
            onAi={(run) => {
              // the AI never writes over a phrase still being heard
              dictation.flush();
              if (!held) run();
            }}
            onChange={editBody}
            onSelection={(sel) => void (selection.current = sel)}
            onBlur={() => void session.flush()}
            onUndo={undoWrite}
            onAttach={attach}
          />
          {files.length > 0 || open.missing.length > 0 || adding > 0 ? (
            <View style={styles.files}>
              {files.map((a) => (
                <View key={a.assetId} style={[styles.file, { backgroundColor: p.fill }]}>
                  <Icon name="attachment" size={15} color={p.ink2} />
                  <Text numberOfLines={1} style={[type.subhead, styles.grow, { color: p.ink }]}>
                    {a.filename} <Text style={{ color: p.ink2 }}>{formatBytes(a.size)}</Text>
                  </Text>
                  <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("mobile.compose.removeFile", { name: a.filename })} disabled={held} hitSlop={8} onPress={() => edit(removeDraftAttachment(f, a.assetId, { manualAssetIds: manualAssets.current }))}>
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
              {quoteShown ? (
                <>
                  <View style={styles.pills}>
                    <Pill label={t("compose.quote.hide")} expanded onPress={() => setQuoteShown(false)} />
                    <Pill label={t("compose.quote.remove")} onPress={() => edit({ includeQuote: false })} />
                  </View>
                  <Text selectable style={[styles.quoted, { color: p.ink2 }]}>
                    {f.quotedText}
                  </Text>
                </>
              ) : (
                // plan 462 §1: the quote is a "…", as Mail's
                <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("compose.quote.show")} accessibilityState={{ expanded: false }} hitSlop={8} onPress={() => setQuoteShown(true)} style={[styles.more, { backgroundColor: p.fill }]}>
                  <Icon name="ellipsis" size={15} color={p.ink2} />
                </Pressable>
              )}
            </View>
          ) : null}
        </ScrollView>
        <KeyboardBar>
          <ComposerTools
            mode={mode}
            disabled={held}
            aiRef={aiButton}
            acts={{
              attach,
              photos: () => void attachFrom("photos"),
              snippets: pickSnippet,
              mic: micOffered && !held ? dictate : null,
              press: pressAi,
              stop: () => write.stop(),
              undo: undoWrite,
              refine: (tone) => void write.refine(tone, now),
              fillAgain: () => void write.fillAgain(now),
              close: () => setRefineClosedOn(f.bodyText),
              undoSnippet,
              stopListening: () => dictation.stop(),
            }}
          />
        </KeyboardBar>
      </View>
      {laterShown ? <SendLaterSheet reply={canWaitForReply(f)} asked={open.asked} onLater={pickLater} onNow={sendNow} onClose={closeLater} /> : null}
    </View>
  );
}

/** a snippet's Undo stays on the bar this long */
const SNIPPET_UNDO_MS = 6000;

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

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  page: { paddingBottom: 40 + KEYBOARD_BAR_HEIGHT },
  signatureChoice: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", minHeight: 44, paddingHorizontal: metrics.gutter, marginTop: 6 },
  problem: { marginHorizontal: metrics.gutter, marginVertical: 8 },
  tip: { marginHorizontal: metrics.gutter, marginTop: 2, marginBottom: 6, textAlign: "right" },
  gone: { marginHorizontal: metrics.gutter, marginVertical: 8, gap: 8, alignItems: "flex-start" },
  grow: { flex: 1 },
  signature: { ...type.subhead, lineHeight: type.subhead.lineHeight! + 1, paddingHorizontal: metrics.gutter, marginTop: 14 },
  signaturePictures: { paddingHorizontal: metrics.gutter, marginTop: 8, gap: 6, alignItems: "flex-start" },
  quote: { paddingHorizontal: metrics.gutter, marginTop: 16, gap: 10, alignItems: "flex-start" },
  more: { width: 40, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quoted: { ...type.subhead, lineHeight: type.subhead.lineHeight! + 1 },
  files: { paddingHorizontal: metrics.gutter, marginTop: 14, gap: 8 },
  file: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14 },
  dim: { opacity: 0.4 },
});
