import { senderEmail, isNativeRef } from "@terno/core";
import { AiProgress } from "./composer/ai-draft";
import { AttachButton, DraftAttachments } from "./attachments";
import { useComposerDrop } from "./composer-drop";
import { accountLabels } from "~/lib/account-labels";
import { hideFocusRing } from "~/lib/focus-ring";
import { windowAccountList } from "~/state/space-scope";
import { senders } from "~/lib/compose-fields";
import { sameSender, signatureImageHash } from "@terno/core";
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { IconButton } from "@terno/ui/components/icon-button";
import { cn } from "@terno/ui/lib/utils";
import { READ_MEASURE } from "~/lib/pane-lines";
import { ChevronUp, Forward, PenLine, Pin, PinOff, Reply, ReplyAll, Trash2 } from "@terno/ui/icons";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Later } from "~/lib/send-later";
import { CcOthers, useReplyAllAdds } from "./composer/cc-others";
import { BeforeSend } from "./composer/before-send";
import { SentFileOfferRow } from "./composer/sent-file-offer";
import { useSentFileOffer } from "~/lib/sent-file-offer";
import { closesEmpty, collapseInlineDraft, composeFocusPending, finishComposeFocus, openCompose, removeQuotedText, reopenInlineDraft, sendDraft, useDraftsReturning } from "~/lib/compose";
import { attachmentUploading } from "~/lib/attachments";
import { authored, copyDraft, discardDraft, discardIfEmpty, draftEditsHeld, draftSenderLocked, editDraft, editDraftRecipients, restoreDiscarded, retryDraft, useDrafts, type BodyCheckpoint, type DraftFields, type LocalDraft } from "~/lib/drafts";
import { RecipientInput, recipientSummary } from "./recipient-input";
import { restoreRemoved } from "~/lib/recipient-field";
import { warmAutocomplete } from "~/lib/autocomplete";
import { richT } from "~/lib/i18n";
import { keepInView } from "~/lib/reader-scroll";
import { cancelEmptySend, clearSendProblem, useSendProblem } from "~/lib/send-problem";
import { registerUndo, snack } from "~/lib/snack";
import { getSelectionWriteRevision, setApp, useApp } from "~/state/app";
import { isMac } from "~/lib/select";
import { Expand } from "./expand";
import { isSendLaterKey, openSendLater, SendButton, SendOrAsk } from "./send-button";
import { controllerFor, popupOpen } from "./composer/controller";
import { DraftCommandsHost } from "~/lib/draft-commands";
import { ComposerFormatBar, FormatToggle, LinkButton } from "./composer/controls";
import { DraftSignature, SignatureMenu } from "./composer/draft-signature";
import { SnippetsTip } from "./snippets-tip";
import { RichBody } from "./composer/rich";
import { QuoteToggle } from "./mail-body";
import { focusPinned, usePinned } from "~/lib/pinned-draft-state";
import { pinDraft, unpinDraft } from "~/lib/pinned-draft";
import { useDraftRecovery } from "~/lib/draft-recovery-ui";
import { AiDraftButton, AiRowSlot } from "./composer/ai-slot";
import { aiDraftHooks, useAiDraftUi } from "~/lib/ai-draft-state";
import { useReplies } from "~/lib/replies";

export { focusSoon } from "~/lib/compose-focus-move";
import { focusSelector, focusSoon, focusMoveGeneration, type InlineFocusMove } from "~/lib/compose-focus-move";

/** "mod+shift+c" as `aria-keyshortcuts` writes it. */
const shortcutAria = (keys: string) => keys.split("+").map((k) => (k === "mod" ? (isMac ? "Meta" : "Control") : k === "shift" ? "Shift" : k.toUpperCase())).join("+");

/** A row the user opened with its button can be taken away again (plan 186): `label` names its × */
type RowRemove = { label: string; testId: string; disabled?: boolean; onRemove: () => void };

/** A borderless field row: a real label, the control, hairline below. */
function Row({ label, htmlFor, children, hidden, note, remove, subject }: { label: string; subject?: boolean; htmlFor?: string; children: React.ReactNode; hidden?: boolean; note?: React.ReactNode; remove?: RowRemove }) {
  if (hidden) return null;
  // no focus line under the row (the owner: "remove it"): the caret says where you are
  return (
    <div className="hairline-b group/row relative">
      <div className="flex min-h-[38px] items-center gap-2.5 px-3.5 py-0.5" data-recipient-row>
        {/* on the first line when the chips wrap */}
        <label htmlFor={htmlFor} className={subject ? "sr-only" : "w-9 shrink-0 self-start text-xs leading-[38px] text-muted-foreground"}>
          {label}
        </label>
        {children}
        {remove && (
          <Tooltip>
            <TooltipTrigger
              render={
                // light: there on the row's hover or while you're in it, on the first line's centre, on the far right beside a short From; its glyph ends where the To row's Bcc does
                <CloseButton label={remove.label} data-testid={remove.testId} disabled={remove.disabled} onClick={remove.onRemove} className="-mr-0.5 mt-[9px] ml-auto self-start opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-reveal:opacity-100" />
              }
            />
            <TooltipContent>{remove.label}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {note}
    </div>
  );
}

/** Send's message under the field value (px-3.5 + w-9 + gap-2.5); it goes with the form. Keyed by each refusal, so a second Send says it again. */
function FieldProblem({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} role="alert" data-testid="compose-field-problem" className="-mt-1.5 pr-3.5 pb-2 pl-15 text-xs text-destructive-ink animate-in fade-in-0 duration-fast">
      {message}
    </p>
  );
}

/**
 * The card a draft is written in: a conversation's, and a new message's (plan 130). Its edge is the border token; in
 * dark a device pixel of it vanished against the pane (plan 158), so there it's a whole point.
 */
/** Plan 160: a composer's card: its ring a whole pixel in both modes, ring and dividers in draft-edge (a half-pixel hairline left the white form on the white reader) */
export const DRAFT_SURFACE = "rounded-xl bg-(--draft-bg) [box-shadow:0_0_0_1px_var(--draft-ring),var(--draft-shadow)] [--hairline-color:var(--draft-ring)]";

const input = "h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-placeholder";

/** The draft's fields, shared by the inline reply and the new message in the reader. */
/** `threadAccountId`: a reply's conversation's account: From stays out of the way while the reply goes from it (plan 158) */
export function DraftFieldsForm({ d, accounts: every, showSubject, threadAccountId }: { d: LocalDraft; accounts: Account[]; showSubject: boolean; threadAccountId?: number }) {
  // plan 326: From offers the window's accounts (a space's), and always the one the draft is from (kept as it was)
  const shown = useApp(windowAccountList);
  const accounts = shown === every || shown.some((a) => a.id === d.accountId) ? shown : [...shown, ...every.filter((a) => a.id === d.accountId)];
  const id = useId();
  const cancelReveal = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelReveal.current?.(), []);
  // Send's message goes with the form it was about
  useEffect(() => () => clearSendProblem(d.key), [d.key]);
  const problem = useSendProblem((s) => (s.problem?.key === d.key ? s.problem : null));
  // an address that can't be one says so as soon as it's a chip, in words, until it's fixed; Send's own message for a field is the same words or "add a recipient"
  const [badChips, setBadChips] = useState<Partial<Record<"to" | "cc" | "bcc", string | null>>>({});
  const noteBadChip = (field: "to" | "cc" | "bcc") => (entry: string | null) => setBadChips((was) => (was[field] ?? null) === entry ? was : { ...was, [field]: entry });
  const fieldProblem = (field: "to" | "cc" | "bcc") => {
    const bad = badChips[field] ?? null;
    return bad !== null ? t("compose.invalidRecipient", { entry: bad }) : problem?.field === field ? problem.message : null;
  };
  const problemNote = (field: "to" | "cc" | "bcc") => { const message = fieldProblem(field); return message !== null ? <FieldProblem key={problem?.field === field ? problem.seq : 0} id={`${id}-${field}-problem`} message={message} /> : undefined; };
  const problemId = (field: "to" | "cc" | "bcc") => fieldProblem(field) !== null ? `${id}-${field}-problem` : undefined;
  // a row shows when it was disclosed, when it has something in it, or when the mode needs it (a forward's
  // subject): a conversion that fills Cc in while the draft is open shows it, never sends to a hidden field
  const [ccOpen, setCc] = useState(false);
  const [bccOpen, setBcc] = useState(false);
  const [subjectOpen, setSubject] = useState(false);
  const [fromOpen, setFromOpen] = useState(false);
  const cc = ccOpen || d.ccText !== "";
  const bcc = bccOpen || d.bccText !== "";
  const subject = subjectOpen || showSubject || d.subjectEdited;
  const update = (patch: Partial<DraftFields>) => editDraft(d.key, patch);
  /** a recipient field's change: the addresses the user put in are theirs now, no longer Terno's (Codex review 9) */
  const canEditRecipients = () => {
    const current = useDrafts.getState().drafts[d.key];
    return !!current && current.id === d.id && current.generation === d.generation && !current.sending && !draftEditsHeld();
  };
  const recipients = (field: "to" | "cc" | "bcc", text: string, authored: readonly string[]): boolean => {
    if (!canEditRecipients()) return false;
    clearSendProblem(d.key);
    const before = useDrafts.getState().drafts[d.key]!;
    const expectedAuto = authored.length ? before.auto[field].filter((email) => !authored.includes(email.toLowerCase())) : before.auto[field];
    const sameOwner = (current: LocalDraft | undefined) => !!current && current.key === before.key && current.id === before.id && current.generation === before.generation && current.accountId === before.accountId && current.mode === before.mode && current.threadId === before.threadId && current.inReplyToMessageId === before.inReplyToMessageId && current.forwardOfMessageId === before.forwardOfMessageId && current.uiState === before.uiState && current.recovery === before.recovery;
    const matches = (current: LocalDraft, value: string, auto: readonly string[]) => current[`${field}Text`] === value && current.auto[field].length === auto.length && current.auto[field].every((entry, i) => entry === auto[i]);
    let changed = false, transitions = 0;
    const stop = useDrafts.subscribe((state, previous) => {
      const a = previous.drafts[d.key], b = state.drafts[d.key];
      if (!sameOwner(a) || !sameOwner(b)) { changed = true; return; }
      if (!matches(a!, b![`${field}Text`], b!.auto[field])) {
        transitions++;
        if (transitions !== 1 || !matches(a!, before[`${field}Text`], before.auto[field]) || !matches(b!, text, expectedAuto)) changed = true;
      }
    });
    try {
      const accepted = editDraftRecipients(d.key, field, text, authored);
      const current = useDrafts.getState().drafts[d.key];
      return accepted && !changed && sameOwner(current) && matches(current!, text, expectedAuto);
    } finally { stop(); }
  };
  /** `keys`: it has a shortcut, so it's off the Tab path: To goes straight on to Subject and the text (plan 158). `name`: when the words alone don't say what it opens */
  const toggle = (open: boolean, set: (v: boolean) => void, label: React.ReactNode, field: string, testId: string, o: { tip: string; name?: string; keys?: string; className?: string }) =>
    !open && (
      <Tooltip key={field}>
        <TooltipTrigger
          render={
      <button
        type="button"
        aria-expanded="false"
        aria-controls={`${id}-${field}`}
        aria-label={o.name}
        aria-keyshortcuts={o.keys ? shortcutAria(o.keys) : undefined}
        tabIndex={o.keys ? -1 : undefined}
        data-testid={testId}
        onClick={(event) => {
          cancelReveal.current?.();
          const root = event.currentTarget.closest<HTMLElement>("[data-draft-key]");
          if (!root || !canEditRecipients()) return;
          const generation = focusMoveGeneration();
          let raf = 0;
          const cancel = () => {
            cancelAnimationFrame(raf);
            document.removeEventListener("focusin", cancel, true);
            document.removeEventListener("pointerdown", cancel, true);
            document.removeEventListener("keydown", key, true);
            offDrafts();
            if (cancelReveal.current === cancel) cancelReveal.current = null;
          };
          const key = (event: KeyboardEvent) => { if (event.key === "Tab") cancel(); };
          const offDrafts = useDrafts.subscribe((state, previous) => {
            if (state.held || previous.held || !canEditRecipients()) cancel();
          });
          cancelReveal.current = cancel;
          document.addEventListener("focusin", cancel, true);
          document.addEventListener("pointerdown", cancel, true);
          document.addEventListener("keydown", key, true);
          set(true);
          raf = requestAnimationFrame(() => {
            cancel();
            if (!root.isConnected || root.closest("[inert]") || generation !== focusMoveGeneration() || !canEditRecipients()) return;
            root.querySelector<HTMLElement>(`[data-testid="compose-${field}"]`)?.focus();
          });
        }}
        className={cn("h-7 rounded-sm px-1.5 text-xs text-muted-foreground transition-opacity duration-fast outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", o.className)}
      >
        {label}
      </button>
          }
        />
        <TooltipContent className="flex items-center gap-2">
          {o.tip}
          {o.keys && <Shortcut keys={o.keys} />}
        </TooltipContent>
      </Tooltip>
    );
  const options = senders(accounts);
  const current = options.find((a) => a.id === d.accountId && sameSender(a.sendAs, d.sendAs));
  const severalFrom = options.length > 1 || !current;
  // with several accounts the one sending always shows, in a word, in the To row: a reply from the wrong address is a costly, invisible error
  const sender = accounts.find((a) => a.id === d.accountId);
  const fixedFrom = d.followup && !d.sendAs && !sender?.sendAs?.length && !sender?.nativeSenders?.length;
  const fromRow = !fixedFrom && severalFrom && (fromOpen || !!d.sendAs || threadAccountId === undefined || d.accountId !== threadAccountId);
  const accountLocked = draftSenderLocked(d);
  const offered = accountLocked ? options.filter((a) => a.id === d.accountId) : options;
  const locked = accountLocked && (!offered.length || (offered.length === 1 && !!current));
  const email = current?.label ?? senderEmail(d.sendAs ?? sender?.email ?? "");
  const changeSender = (value: string) => {
    const next = offered.find((a) => a.value === value);
    if (!next || next === current) return;
    const files = d.attachments?.filter((a) => signatureImageHash(a.contentId ?? "") === null);
    update({ accountId: next.id, sendAs: next.sendAs, ...(files && files.length !== d.attachments?.length && { attachments: files }) });
  };
  // An address used as a display name must never suggest a different sending mailbox.
  const name = sender && accountLabels(accounts).get(sender.id)?.text;
  const senderName = !d.sendAs && !sender?.sendAs?.length && !sender?.nativeSenders?.length && name && !name.includes("@") ? name : email;
  const senderTip = t("compose.fromTip", { email });
  /** The × took its row and itself away: the caret goes back to the text, where it was */
  const backToText = () => controllerFor(d.key)?.focus("keep");
  /** Cc's or Bcc's ×: the field empties and goes; what was in it comes back with Undo, before anything typed there since */
  const removeRecipients = (field: "cc" | "bcc", close: (v: boolean) => void) => () => {
    const before = useDrafts.getState().drafts[d.key]?.[`${field}Text`] ?? "";
    if (!canEditRecipients() || (before !== "" && !recipients(field, "", []))) return;
    close(false);
    setBadChips((was) => (was[field] ? { ...was, [field]: null } : was));
    backToText();
    if (!before.trim()) return;
    const was = useDrafts.getState().drafts[d.key]!;
    const undo = registerUndo(() => {
      const now = useDrafts.getState().drafts[d.key];
      // still the draft it came out of (a first save may give it its id), or there's nowhere for it to go back to
      if (!now || now.mode !== was.mode || now.accountId !== was.accountId || now.threadId !== was.threadId || now.inReplyToMessageId !== was.inReplyToMessageId || now.forwardOfMessageId !== was.forwardOfMessageId || (was.id !== null && now.id !== was.id)) return;
      // a send or a hold is only for now: the undo stays ready, with a retry
      if (now.sending || draftEditsHeld() || !editDraftRecipients(d.key, field, restoreRemoved(before, now[`${field}Text`]), [])) throw new Error(t("compose.cantChangeNow"));
    });
    snack(t(field === "cc" ? "compose.ccRemoved" : "compose.bccRemoved"), { action: { label: t("common.undo"), name: t(field === "cc" ? "compose.undoRemoveCc" : "compose.undoRemoveBcc"), undo } });
  };
  // only where taking it away hides it: a subject that's been changed or that the mode needs, and another account than the conversation's, stay in sight
  const subjectRemovable = subjectOpen && !showSubject && !d.subjectEdited;
  const fromRemovable = !d.sendAs && fromOpen && threadAccountId !== undefined && d.accountId === threadAccountId;
  const senderProblem = d.sendAs && !current ? id + "-sender" : undefined;
  return (
    <div data-draft-key={d.key}>
      {fromRow && (
        <Row label={t("compose.from")} note={senderProblem && <FieldProblem id={senderProblem} message={t(isNativeRef(d.sendAs) ? "smtpSender.gone" : "errors.gmail.sendAs")} />} remove={fromRemovable ? { label: t("compose.hideFrom"), testId: "compose-hide-from", disabled: d.sending, onRemove: () => (setFromOpen(false), backToText()) } : undefined}>
          {/* Only a choice may change From. Base UI can propose the initial value when an item disappears. */}
          <Select disabled={d.sending || locked} value={current?.value ?? ""} onValueChange={(v, details) => { if (v !== null && details.reason === "item-press") changeSender(v); }} items={offered.map((a) => ({ value: a.value, label: a.fullLabel }))}>
            <SelectTrigger id={`${id}-from`} size="sm" aria-label={t("compose.from")} aria-invalid={senderProblem ? true : undefined} aria-describedby={senderProblem} className="-ml-2.5 h-7 min-w-0 border-0 bg-transparent bg-none shadow-none focus-visible:underline focus-visible:ring-0 [text-shadow:none] dark:bg-transparent dark:hover:bg-muted" data-testid="compose-from" title={locked && sender ? `${email} · ${t("attachments.senderLocked")}` : email}>
              {/* a long address truncates in a narrow pane: the corner's Pin stays in the row */}
              <SelectValue className={cn("block! min-w-0 truncate", senderProblem && "text-foreground")}>
                {senderName}
                {sender && senderName !== email && <span className={locked ? undefined : "sr-only"}> · <span>{email}</span></span>}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {offered.map((a) => (
                <SelectItem key={a.value} value={a.value}>
                  {a.fullLabel}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      )}
      <Row label={t("compose.to")} htmlFor={`${id}-to`} note={problemNote("to")}>
        <RecipientInput id={`${id}-to`} testId="compose-to" label={t("compose.to")} readOnly={d.sending} canEdit={canEditRecipients} className={input} value={d.toText} onChange={(v, a) => recipients("to", v, a)} placeholder={t("compose.toPlaceholder")} accountId={d.accountId} others={[d.ccText, d.bccText]} describedBy={problemId("to")} onInvalid={noteBadChip("to")} />
        <span className="relative mt-[5px] flex max-w-[65%] min-w-0 shrink-0 items-center justify-end gap-0.5 self-start">
          {/* Subject comes up with the row, over what's beside it: at rest it takes no room, so a chip doesn't wrap for it */}
          {toggle(subject, setSubject, t("compose.subject"), "subject", "compose-show-subject", { tip: t("compose.addSubject"), className: "absolute right-full mr-0.5 bg-(--draft-bg) opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-reveal:opacity-100" })}
          {toggle(cc, setCc, t("compose.cc"), "cc", "compose-show-cc", { tip: t("compose.addCc"), name: t("compose.addCc"), keys: "mod+shift+c" })}
          {toggle(bcc, setBcc, t("compose.bcc"), "bcc", "compose-show-bcc", { tip: t("compose.addBcc"), name: t("compose.addBcc"), keys: "mod+shift+b" })}
          {fixedFrom && sender ? (
            <span className="ml-1 max-w-40 truncate text-xs text-muted-foreground" title={sender.email} data-testid="compose-from-label">{t("compose.fromLabel", { name: senderName })}</span>
          ) : severalFrom && toggle(fromRow, setFromOpen, <span className="block truncate" data-testid="compose-from-label">{t("compose.fromLabel", { name: senderName })}</span>, "from", "compose-show-from", { tip: senderTip, name: senderName === email ? senderTip : t("compose.fromName", { name: senderName, email }), className: "ml-1 max-w-40 min-w-0" })}
        </span>
      </Row>
      <Row label={t("compose.cc")} htmlFor={`${id}-cc`} hidden={!cc} note={problemNote("cc")} remove={{ label: t("compose.removeCc"), testId: "compose-remove-cc", disabled: d.sending, onRemove: removeRecipients("cc", setCc) }}>
        <RecipientInput id={`${id}-cc`} testId="compose-cc" label={t("compose.cc")} readOnly={d.sending} canEdit={canEditRecipients} className={input} value={d.ccText} onChange={(v, a) => (setCc(true), recipients("cc", v, a))} accountId={d.accountId} others={[d.toText, d.bccText]} describedBy={problemId("cc")} onInvalid={noteBadChip("cc")} />
      </Row>
      <Row label={t("compose.bcc")} htmlFor={`${id}-bcc`} hidden={!bcc} note={problemNote("bcc")} remove={{ label: t("compose.removeBcc"), testId: "compose-remove-bcc", disabled: d.sending, onRemove: removeRecipients("bcc", setBcc) }}>
        <RecipientInput id={`${id}-bcc`} testId="compose-bcc" label={t("compose.bcc")} readOnly={d.sending} canEdit={canEditRecipients} className={input} value={d.bccText} onChange={(v, a) => (setBcc(true), recipients("bcc", v, a))} accountId={d.accountId} others={[d.toText, d.ccText]} describedBy={problemId("bcc")} onInvalid={noteBadChip("bcc")} />
      </Row>
      <Row subject label={t("compose.subject")} htmlFor={`${id}-subject`} hidden={!subject} remove={subjectRemovable ? { label: t("compose.hideSubject"), testId: "compose-hide-subject", disabled: d.sending, onRemove: () => (setSubject(false), backToText()) } : undefined}>
        <input id={`${id}-subject`} data-testid="compose-subject" placeholder={t("compose.subject")} className={cn(input, "text-base")} value={d.subject} onChange={(e) => update({ subject: e.target.value, subjectEdited: true })} />
      </Row>
    </div>
  );
}

const SAVING_SHOWN_AFTER_MS = 1000;

/** True once `on` has held for `ms` (a timer only while it's on). */
function useLasting(on: boolean, ms: number): boolean {
  const [lasted, setLasted] = useState(false);
  useEffect(() => {
    setLasted(false);
    if (!on) return;
    const timer = setTimeout(() => setLasted(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && lasted;
}

/** What the draft's save state says, for screen readers too: "saved" only for an acknowledged revision. */
export function SaveState({ d }: { d: LocalDraft }) {
  const held = useDrafts((s) => s.held);
  const action = useRef<HTMLButtonElement | null>(null);
  const actionRef = useCallback((node: HTMLButtonElement | null) => {
    if (!node && action.current === document.activeElement) {
      controllerFor(d.key)?.focus("keep");
    }
    action.current = node;
  }, [d.key]);
  const recovery = d.recovery;
  const message = recovery?.state === "refused" ? recovery.reason ?? "invalid" : recovery?.state;
  // said aloud only when it has happened: "Saving…" at every pause in typing would talk over the writing
  const pending = !held && !message && authored(d) && (d.status === "dirty" || d.status === "saving");
  // plan 158: a save lands within a second of a pause, and "Saving…" flashed at each one read as stuck. Through that
  // second a draft saved before keeps "Saved" (a first save shows nothing yet); "Saving…" is for a save that takes longer
  const slow = useLasting(pending, SAVING_SHOWN_AFTER_MS);
  const settled = pending && !slow && d.id !== null;
  // plan 188: what's shown and what's said, apart. "Saved" is said only after a save slow enough to show "Saving…" (at
  // every pause it would talk over the writing); what needs doing (a restart, a recovery) is always said
  const [slowSeen, setSlowSeen] = useState(false);
  useEffect(() => { if (slow) setSlowSeen(true); }, [slow]);
  useEffect(() => { if (d.status === "dirty") setSlowSeen(false); }, [d.status]);
  const notice = held ? t("compose.status.restart") : message ? t(`compose.recovery.${message}`) : null;
  const detail = recovery?.state === "unknown" && recovery.reason ? ` ${t(`compose.recovery.${recovery.reason}`)}` : "";
  return (
    <>
    {/* (outside the status's own box, so what it shows reads as before) */}
    <span aria-live="polite" aria-atomic="true" className="sr-only" data-testid="draft-status-said">
      {notice ? `${notice}${detail}` : d.status === "saved" && slowSeen ? t("compose.status.saved") : null}
    </span>
    <span className="inline-flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground" data-testid="draft-status" data-status={d.status}>
      {(slow || settled) && <span aria-hidden>{t(slow ? "compose.status.saving" : "compose.status.saved")}</span>}
      <span aria-hidden>
        {notice ?? (d.status === "saved" ? t("compose.status.saved") : null)}
        {detail}
      </span>
      {recovery && (
        <Button
          ref={actionRef}
          variant="link-secondary"
          data-testid="draft-save-copy"
          className="text-xs"
          aria-busy={recovery.state === "copying"}
          aria-disabled={recovery.state === "copying"}
          onClick={() => { if (recovery.state !== "copying") void copyDraft(d.key); }}
        >
          {t(recovery.state === "unknown" ? "compose.recovery.another" : "compose.recovery.copy")}
        </Button>
      )}
      {/* plan 188: a save that failed is said at once (the work is at stake), its Retry the next control */}
      {!recovery && d.status === "error" && (
        <span role="alert" data-testid="draft-status-failed">
          {richT(d.tooLong ? "compose.status.tooLong" : "compose.status.failed", {
            retry: (text) => (
              <Button variant="link-secondary" className="text-xs" onClick={() => retryDraft(d.key)}>
                {text}
              </Button>
            ),
          })}
        </span>
      )}
    </span>
    </>
  );
}

/**
 * The quoted original: kept apart from the text, shown on demand, removable. `aside` (plan 353, the reply's "Add … to Cc")
 * sits at the far end of the same line, and wraps under it, still at the far end, when the line is too narrow for both.
 */
export function DraftTail({ d, aside }: { d: LocalDraft; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center has-[[data-draft-actions]]:pb-3">
      <Quote d={d} aside={aside} />
      <AiRowSlot draftKey={d.key} />
    </div>
  );
}

function Quote({ d, aside }: { d: LocalDraft; aside?: ReactNode }) {
  const [show, setShow] = useState(false);
  const id = useId();
  // "Add it back" goes as the quote comes back: its place passes to the toggle that takes it, never the page (rating round 2)
  const toToggle = useRef(false);
  const included = d.includeQuote;
  useEffect(() => {
    if (!toToggle.current || !included) return;
    toToggle.current = false;
    // a focus the app moves shows no ring, even after a Return that Tab reached it with (plan 54, Codex's code review)
    hideFocusRing();
    document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`)?.focus();
  }, [included, id]);
  // the asides wrap one by one at the far end (justify-end); their right edge (pr-5: the padding and 1.5 more) on the
  // fields' and the foot's controls, not the body's padding (plan 353)
  if (!d.quotedText) return aside ? <div className="flex grow flex-wrap items-center justify-end gap-x-3 pr-5 pb-1 pl-3.5">{aside}</div> : null;
  if (!d.includeQuote) {
    return (
      <div className="flex grow flex-wrap items-center justify-end gap-x-3 pr-5 pb-1 pl-3.5 text-xs text-muted-foreground">
        <span className="mr-auto">
          {richT("compose.quote.removed", {
            include: (text) => (
              <Button variant="link-secondary" className="text-xs" data-testid="compose-quote-include" onClick={() => { toToggle.current = editDraft(d.key, { includeQuote: true }); }}>
                {text}
              </Button>
            ),
          })}
        </span>
        {aside}
      </div>
    );
  }
  return (
    <div className={cn("min-w-0 grow px-3.5 pb-1", show && "w-full")}>
      <div className="flex flex-wrap items-center justify-end gap-x-3 pr-1.5">
        <QuoteToggle open={show} onToggle={() => setShow((v) => !v)} controls={id} testId="compose-quote" className="mt-0 mr-auto" />
        {aside}
      </div>
      <div id={id}>
        {show && (
          <div className="mt-2 border-l-2 border-hairline pl-3 text-sm whitespace-pre-wrap text-muted-foreground">
            {/* plan 160: the measure on the text itself, inside the quote's bar and indent (Codex review) */}
            <div data-testid="compose-quote-text" className={READ_MEASURE}>{d.quotedText}</div>
            <Button variant="link-secondary" className="mt-2 flex text-xs" onClick={() => removeQuotedText(d.key) && controllerFor(d.key)?.focus("keep")} data-testid="compose-quote-remove">
              {t("compose.quote.remove")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Pin, and what it does (plan 115): its tooltip says it, and a pinned draft's own pin shows pressed, in the accent, so
 * the state reads without a hover (plan 158). Pressed, it unpins.
 */
export function DraftPin({ pinned, onClick, disabled }: { pinned: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t(pinned ? "compose.unpin" : "compose.pin")} aria-pressed={pinned} onClick={onClick} disabled={disabled} data-testid={pinned ? "compose-unpin" : "compose-pin"} className="text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-primary">
            <Pin />
          </Button>
        }
      />
      <TooltipContent className="max-w-64 flex-col items-start gap-0.5 text-left">
        <span className="font-medium">{t(pinned ? "compose.unpin" : "compose.pinTitle")}</span>
        <span className="text-muted-foreground">{t(pinned ? "compose.pinnedTip" : "compose.pinTip")}</span>
      </TooltipContent>
    </Tooltip>
  );
}

/** The collapsed draft's words: all of them on the one line (the greeting alone says nothing). */
const draftPreview = (text: string): string => text.slice(0, 300).replace(/\s+/g, " ").trim();

/**
 * How much of an opening composer has to show: all of it when the pane can hold it, so a short window doesn't open it cut
 * off at the edge. A draft longer than the pane (its foot sticks anyway) shows down to 40% of the pane's worth of text.
 * The text starts a few lines tall and grows with what's written (plan 158: a short reply in a short window kept a
 * blank page and pushed the message it answers away).
 */
function composerWanted(el: HTMLElement): number {
  const body = el.querySelector<HTMLElement>("[data-testid=compose-body]");
  const scroller = el.closest<HTMLElement>("[data-reader-scroller]");
  if (!body || !scroller) return Infinity;
  // what sticks at the pane's top (its scroll padding) isn't room the composer has
  const pane = scroller.clientHeight - (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
  const whole = el.getBoundingClientRect().height;
  if (whole <= pane - 2 * WANTED_MARGIN) return Infinity;
  const foot = el.querySelector<HTMLElement>("[data-draft-foot]")?.offsetHeight ?? 0;
  return body.getBoundingClientRect().top - el.getBoundingClientRect().top + pane * 0.4 + foot;
}
/** keepInView's own margin at the pane's edge */
const WANTED_MARGIN = 16;

/** The inline draft's accessible name: "Reply to Ana", "Forward" (nobody yet). Reply-all reads as a reply. */
function formLabel(forward: boolean, who: string): string {
  if (forward) return who ? t("compose.form.forward", { name: who }) : t("compose.form.forwardEmpty");
  return who ? t("compose.form.reply", { name: who }) : t("compose.form.replyEmpty");
}

/** What a draft is, in a few words: "Reply to Isabella Álvarez", "Forward to Ana", "New message". */
export function draftTitle(d: LocalDraft): string {
  const who = d.toText.split(",")[0]?.replace(/<.*$/, "").replace(/"/g, "").trim() || d.toText;
  return d.mode === "new" ? t("compose.newMessage") : formLabel(d.mode === "forward", who);
}

/** Plan 115: this conversation's draft is in the pinned card (kept so even after the conversation's placement expired) */
const usePinnedHere = (threadId: number | null, draftKey: string | null) => usePinned((s) => s.key !== null && (s.key === draftKey || (draftKey === null && s.threadId === threadId)));

/** Plan 209: the slot's editor is open on screen (not collapsed into its line, nor in the pinned card): what the toolbar's Reply quiets for */
export function useInlineComposerOpen(threadId: number | null, draftKey: string | null): boolean {
  const pinned = usePinnedHere(threadId, draftKey);
  return useDrafts((s) => !pinned && draftKey !== null && s.drafts[draftKey]?.uiState === "open");
}

/**
 * What follows the last message of a conversation: the reply bar, or the
 * conversation's draft (open, or collapsed into one line). The three share
 * one tinted surface; switching between them animates its rows. Opening
 * keeps the draft in view; focus moves only on an explicit open or exit.
 */
/** `replyAll`: offered in the bar only when it reaches someone Reply doesn't */
export function DraftSlot({ threadId, draftKey, replyFrom, replyTo, replyAll = true, account, checkpoint, onCheckpointReopen, stepAside = false }: { threadId: number; draftKey: string | null; replyFrom?: string; replyTo: string; replyAll?: boolean; account: Account | undefined; checkpoint?: BodyCheckpoint; onCheckpointReopen?: () => () => void; /** plan 162: a prepared reply takes the bar's place while it shows */ stepAside?: boolean }) {
  const pinned = usePinnedHere(threadId, draftKey);
  const d = useDrafts((s) => (draftKey && !pinned ? s.drafts[draftKey] : undefined));
  const accounts = useApp((s) => s.accounts);
  const recovering = useDraftRecovery((s) => s.open);
  // plan 353: a reply that leaves people out offers to Cc them
  const ccAdds = useReplyAllAdds(d, threadId);
  // plan 434: a reply to "can you send me the proposal?" offers the one file the user sent them
  const sentFile = useSentFileOffer(d, threadId, !recovering);
  const focus = useApp((s) => (draftKey && !pinned && s.draftFocus?.key === draftKey ? s.draftFocus : null));
  const rootRef = useRef<HTMLDivElement>(null);
  const slotMove = useRef<InlineFocusMove | null>(null), slotGeneration = useRef(0);
  useEffect(() => {
    const generation = ++slotGeneration.current;
    return () => { const move = slotMove.current; queueMicrotask(() => { if (slotGeneration.current === generation) move?.cancel(); }); };
  }, []);
  const exitWatches = useRef(new Set<() => void>());
  useEffect(() => () => { for (const stop of exitWatches.current) stop(); }, []);
  const formatId = useId();
  // a written draft on its way back to this conversation: nothing for the moment its source takes to check (plan 158)
  const returning = useDraftsReturning((s) => s.threadId === threadId) && !d && !pinned && !recovering;
  const state: "bar" | "open" | "collapsed" | "pinned" | "returning" = pinned ? "pinned" : returning ? "returning" : !d ? "bar" : d.uiState;
  // Codex review: a bar that has the keys stays until they leave it, so a reply becoming ready never hides the focused control
  const [barFocused, setBarFocused] = useState(false);

  // a conversation is open: its reply may come next, so the editor starts loading (once)
  // and ⌘J may too, on someone who has AI set up: the row answers in the frame of the key
  // a draft is open: suggestions get ready (once per session)
  useEffect(() => {
    if (state === "open") warmAutocomplete();
  }, [state]);

  // an explicit open (r/a/f, the bar, the menu) asks for focus: honor it once
  useEffect(() => {
    if (!focus || !d || useApp.getState().draftFocus !== focus) return;
    const eligible = composeFocusPending(threadId, focus.key, focus.seq);
    if (focus.leased && !eligible) {
      finishComposeFocus(focus.key, focus.seq, false);
      if (useApp.getState().draftFocus === focus) setApp({ draftFocus: null });
      return;
    }
    const selector = focusSelector(focus.target);
    if (focus.move && !focus.move.bind(rootRef.current, selector)) {
      if (useApp.getState().draftFocus === focus) setApp({ draftFocus: null });
      return;
    }
    if (focus.move) slotMove.current = focus.move;
    else focusSoon(selector, rootRef.current, 12, focus.leased ? (fallback) => finishComposeFocus(focus.key, focus.seq, fallback) : undefined, focus.leased ? () => composeFocusPending(threadId, focus.key, focus.seq) : undefined);
    if (useApp.getState().draftFocus === focus) setApp({ draftFocus: null });
  }, [focus?.seq]);

  const aiBadge = useAiDraftUi((s) => (d ? s.rows[d.key] : undefined));
  const collapse = () => {
    if (!d) return;
    // put away with nothing in it, it isn't a draft: it goes, and the reply bar is back (plan 158)
    // plan 163: read now (Esc's hook may just have ended a primed ⌘J, which leaves nothing to keep a blank draft for)
    const badge = useAiDraftUi.getState().rows[d.key];
    if ((!badge || badge === "primed") && closesEmpty(d.key)) { void discard(true); return; }
    const valid = collapseInlineDraft(d.key);
    if (!valid || !valid()) return;
    focusSoon("[data-testid=draft-collapsed]", rootRef.current, 12, () => true, valid, (cancel) => {
      const app = useApp.subscribe(() => { if (!valid()) cancel(); });
      const drafts = useDrafts.subscribe((state, previous) => { if (state.held || previous.held) cancel(); });
      return () => { app(); drafts(); };
    });
  };
  const reopen = () => {
    if (!d) return;
    reopenInlineDraft(threadId, d.key, checkpoint, onCheckpointReopen);
  };
  const exitFocus = () => {
    const root = rootRef.current, initial = useApp.getState(), active = document.activeElement;
    const revision = getSelectionWriteRevision();
    let changed = !root || draftEditsHeld(), stopped = false, expectedRequest = focusMoveGeneration(), cancel: (() => void) | undefined;
    const invalidate = () => { changed = true; cancel?.(); };
    const moved = (event: FocusEvent) => { if (event.target !== active) invalidate(); };
    const offApp = useApp.subscribe((state, previous) => {
      if (state.selectedId !== previous.selectedId || state.readerOpen !== previous.readerOpen || state.compose !== previous.compose || state.checked !== previous.checked || state.scope !== previous.scope || state.accountId !== previous.accountId || state.dialog !== previous.dialog || state.fatal !== previous.fatal || state.view !== previous.view || state.categoryId !== previous.categoryId || state.reviewCategoryId !== previous.reviewCategoryId || state.query !== previous.query || state.listFilters !== previous.listFilters || state.draftFocus !== previous.draftFocus || state.draftShown !== previous.draftShown) invalidate();
    });
    const offDrafts = useDrafts.subscribe((state, previous) => { if (state.held || previous.held) invalidate(); });
    document.addEventListener("focusin", moved, true);
    const stop = () => { if (stopped) return; stopped = true; offApp(); offDrafts(); document.removeEventListener("focusin", moved, true); exitWatches.current.delete(stop); };
    exitWatches.current.add(stop);
    const valid = () => !stopped && !changed && rootRef.current === root && !!root?.isConnected && getSelectionWriteRevision() === revision && focusMoveGeneration() === expectedRequest && useApp.getState().selectedId === initial.selectedId && !draftEditsHeld();
    return { root, valid, stop, prepare: () => { expectedRequest = focusMoveGeneration() + 1; }, watch: (onCancel: () => void) => { cancel = onCancel; return stop; } };
  };
  const send = async (later?: Later) => {
    if (!d) return;
    const request = exitFocus();
    let transferred = false;
    try {
      const ok = await sendDraft(d.key, later);
      if (ok && request.valid()) { request.prepare(); focusSoon("[data-testid=quick-reply]", request.root, 12, () => true, request.valid, request.watch); transferred = true; }
    } finally { if (!transferred) request.stop(); }
  };
  const discard = async (empty = false) => {
    if (!d) return;
    const request = exitFocus();
    let transferred = false;
    try {
      // nothing was written, as far as can be told yet: what comes while a save answers keeps it, open
      const gone = empty ? await discardIfEmpty(d.key, () => !attachmentUploading(d.key)) : await discardDraft(d.key);
      if (!gone) return;
      if (!empty) {
        const undo = registerUndo(() => restoreDiscarded(gone));
        snack(t("compose.discarded"), { action: { label: t("common.undo"), name: t("compose.undoDiscard"), undo } });
      }
      if (request.valid()) { request.prepare(); focusSoon("[data-testid=quick-reply]", request.root, 12, () => true, request.valid, request.watch); transferred = true; }
    } finally { if (!transferred) request.stop(); }
  };

  const me = (replyFrom && senderEmail(replyFrom)) || (account?.sendAs?.length || account?.nativeSenders?.length ? account.email : account?.displayName || account?.email || "");
  const replyWaiting = useReplies((r) => r.shown?.threadId === threadId && r.shown.phase === "ready");
  const label = d ? draftTitle(d) : "";
  const drop = useComposerDrop(d?.key ?? "", d?.sending ?? false);

  return (
    // short of the composer, it's an invitation: a full line around it in every style, however faint the style's own fill or ring, and it answers the pointer
    <div ref={rootRef} className={cn("mt-4", DRAFT_SURFACE, "not-data-[state=open]:[box-shadow:0_0_0_1px_var(--border),var(--draft-shadow)] data-[state=bar]:has-[[data-testid=quick-reply]:hover]:bg-muted", state === "returning" && "min-h-10")} data-testid="draft-slot" data-state={state} data-thread={threadId} hidden={stepAside && state === "bar" && !barFocused} onFocus={() => setBarFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setBarFocused(false); }}>
      <Expand open={state === "bar"}>
        <div className="flex h-10 items-center gap-0.5 pr-1.5" data-testid="reply-bar">
          {/* its words on the messages' name column, the reply glyph in the avatars'; the account it answers from in words, and only when there's a choice (initials read as a person) */}
          <button type="button" onClick={() => void openCompose("reply", threadId)} title={me ? t("compose.bar.from", { name: me }) : undefined} data-testid="quick-reply" className="group/qr flex h-full min-w-0 flex-1 items-center gap-[7px] rounded-xl pl-[7px] text-left text-sm text-foreground-soft outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <span aria-hidden className="flex size-6 shrink-0 items-center justify-center text-muted-foreground group-hover/qr:text-foreground"><Reply className="size-4" /></span>
            <span className="truncate">{replyTo ? t("compose.bar.reply", { name: replyTo }) : t("actions.reply")}</span>
            {me && (accounts.length > 1 || !!replyFrom || !!account?.nativeSenders?.length || !!account?.sendAs?.length) && <span data-testid="quick-reply-from" className="shrink-[3] truncate text-muted-foreground">{t("compose.fromLabel", { name: me })}</span>}
            {/* plan 161, pass 2: while a reply is ready, R uses it, and the card says so: one R on screen */}
            {!replyWaiting && <span aria-hidden data-testid="quick-reply-key" className="inline-flex @max-[560px]:hidden"><Shortcut keys="r" /></span>}
          </button>
          {replyAll && (
            <Button variant="ghost" size="sm" className="text-foreground-soft hover:text-foreground [&_svg]:text-muted-foreground hover:[&_svg]:text-foreground" onClick={() => void openCompose("replyAll", threadId)} data-testid="quick-reply-all">
              <ReplyAll /> {t("compose.bar.replyAll")}
            </Button>
          )}
          <Button variant="ghost" size="sm" className="text-foreground-soft hover:text-foreground [&_svg]:text-muted-foreground hover:[&_svg]:text-foreground" onClick={() => void openCompose("forward", threadId)} data-testid="quick-forward">
            <Forward /> {t("compose.bar.forward")}
          </Button>
          <AiDraftButton threadId={threadId} testId="quick-ai" />
        </div>
      </Expand>
      <Expand open={state === "pinned"}>
        <div className="flex h-10 items-center gap-0.5 pr-1.5 pl-1" data-testid="draft-pinned">
          <button type="button" onClick={focusPinned} data-testid="draft-pinned-go" className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pl-2 text-left text-sm">
            <Pin className="size-4 shrink-0 text-primary" />
            <span className="shrink-0 font-medium">{t("compose.pinned")}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{t("compose.pinnedHint")}</span>
          </button>
          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground" onClick={() => unpinDraft()} data-testid="draft-pinned-unpin">
            <PinOff /> {t("compose.unpin")}
          </Button>
        </div>
      </Expand>
      <Expand open={state === "collapsed"}>
        {d && (
          <button type="button" onClick={reopen} data-testid="draft-collapsed" aria-expanded="false" className="flex h-10 w-full items-center gap-2 rounded-xl pr-3 pl-3 text-left text-sm">
            <PenLine className="size-4 shrink-0 text-primary" />
            <span className="shrink-0 font-medium">{t("compose.draft")}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {t(d.mode === "forward" ? "compose.collapsed.forward" : "compose.collapsed.to", { to: recipientSummary(d.toText) || "—", preview: aiBadge === "writing" ? t("aiDraft.writing") : aiBadge === "ready" ? t("aiDraft.choice.ready") : draftPreview(d.bodyText) })}
            </span>
            {/* it opens upward, into the card: not the chevron that closes it */}
            <ChevronUp className="size-4 shrink-0 text-muted-foreground" />
          </button>
        )}
      </Expand>
      {/* a composer's foot sticks to the reader's, so its fields and first lines are what has to come into view: the subject stays when it can */}
      <Expand open={state === "open"} onOpening={(el) => keepInView(el, undefined, undefined, () => composerWanted(el))}>
        {d && (
          <form
            aria-label={label}
            data-testid="composer"
            data-draft-key={d.key}
            data-mode={d.mode}
            className="relative rounded-xl"
            {...drop.handlers}
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            onKeyDown={(e) => {
              // keys from a popover or menu (portaled: React still bubbles them here) aren't the composer's; the editor
              // itself prevents every Enter and Esc (ProseMirror's own), so defaultPrevented can't tell
              if (!e.currentTarget.contains(e.target as Node) || e.nativeEvent.isComposing) return;
              if (isSendLaterKey(e)) {
                e.preventDefault();
                openSendLater(d.key);
              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              } else if (e.key === "Escape" && !popupOpen()) {
                e.preventDefault();
                e.stopPropagation();
                // Send's question first (plan 158), then the AI row: it stops a stream, closes itself (§10.4)
                if (!cancelEmptySend(d.key) && !aiDraftHooks.escape(d.key)) collapse();
              }
            }}
          >
            <DraftFieldsForm
              d={d}
              accounts={accounts}
              showSubject={d.mode === "forward" || d.mode === "new"}
              threadAccountId={account?.id}
            />
            <ComposerFormatBar draftKey={d.key} id={formatId} />
            <RichBody draftKey={d.key} checkpoint={checkpoint} placeholder={d.mode === "new" ? t("compose.bodyPlaceholder.new") : d.mode === "forward" ? t("compose.bodyPlaceholder.forward") : t("compose.bodyPlaceholder.reply")} className="rt-measure block min-h-24 w-full px-3.5 pt-3 pb-3" />
            <DraftAttachments d={d} />
            <DraftSignature d={d} className="rt-measure px-3.5 pb-3" />
            {/* plan 434 (the owner's pick C1): the file you sent before, on its own row above the quote's; plan 353's Cc
                offer stays the quote row's own item, at its far end */}
            {!recovering && sentFile && <SentFileOfferRow draftKey={d.key} accountId={d.accountId} offer={sentFile} />}
            <DraftTail d={d} aside={!recovering && ccAdds.length ? <CcOthers draftKey={d.key} adds={ccAdds} /> : undefined} />
            {/* Send stays on screen however long the draft or the conversation is (plan 158); what's written fades under it. Sticky stops at the scroller's padding: that's what clears a pinned card */}
            <div data-draft-foot className="sticky bottom-0 z-[1] rounded-b-xl bg-(--draft-bg) before:pointer-events-none before:absolute before:inset-x-0 before:-top-3 before:h-3 before:bg-linear-to-t before:from-(--draft-bg) before:to-transparent">
            <AiProgress draftKey={d.key} />
            {/* plan 333: a line about snippets, when it's time (nothing otherwise) */}
            <SnippetsTip key={d.key} d={d} />
            {/* plan 433: one line when something is almost certainly wrong (not from Review drafts, which holds it) */}
            {!recovering && <BeforeSend d={d} threadId={threadId} reader fileOffered={!!sentFile} />}
            <div className="@container/foot flex flex-wrap items-center gap-1 px-2.5 pt-2 pb-2.5">
              <SendOrAsk d={d} onSend={(at) => void send(at)}>
                <SendButton d={d} onSend={(at) => void send(at)} className="mr-1.5 @max-[31rem]/foot:mr-0" />
                <AiDraftButton draftKey={d.key} disabled={d.sending} testId="compose-ai" />
                <FormatToggle controls={formatId} />
                <AttachButton d={d} />
                <LinkButton draftKey={d.key} disabled={d.sending} />
                <SignatureMenu d={d} className="@max-[25rem]/foot:hidden" />
                {/* plan 162 (after ai162-r05): a narrow foot keeps one line (the bin wrapped under Send at
                    1100): the plain "Saved" is said to assistive tech only; a problem saving always shows */}
                <span className={cn("ml-auto flex min-w-0", !d.recovery && d.status !== "error" && "@max-[32rem]/foot:[&>*]:sr-only")} data-testid="draft-status-slot">
                  <SaveState d={d} />
                </span>
                <span className="flex gap-0.5">
                  {/* plan 115: not from Review drafts, which owns the draft while it's open */}
                  {!recovering && <DraftPin pinned={false} onClick={() => pinDraft(d.key)} disabled={d.sending} />}
                  <IconButton label={t("compose.discard")} onClick={() => void discard()} data-testid="compose-discard" disabled={d.sending}>
                    <Trash2 />
                  </IconButton>
                </span>
              </SendOrAsk>
            </div>
            </div>
            {state === "open" && drop.layer}
            {state === "open" && <DraftCommandsHost draftKey={d.key} root={rootRef} send={(at) => void send(at)} discard={() => void discard()} close={collapse} sending={d.sending} />}
          </form>
        )}
      </Expand>
    </div>
  );
}
