/**
 * Plan 332: feedback from Settings → About. The draft (kind, message, email) is the user's work, so it's kept as they
 * type (localStorage, shared by every window and tab, followed through the `storage` event) and comes back after
 * Settings closes, a reload or a quit. The send goes to whichever host owns the pipe: main on desktop, this page on
 * the web (state/diag.ts picks the same way). Its state lives here, so leaving About mid-send loses nothing.
 */
import { emailOk, FEEDBACK_KINDS, feedbackRoom, type FeedbackInput, type FeedbackKind, type FeedbackResult } from "@terno/core/diag";
import { create } from "zustand";
import { openFound } from "~/components/settings/find-open";
import { DESKTOP_DIAG } from "~/lib/diag";
import { localDiag } from "~/lib/diag-local";
import { openSettings } from "~/lib/settings-place";
import { getApp } from "~/state/app";

const KEY = "terno:feedback:draft";

export interface FeedbackDraft {
  kind: FeedbackKind;
  message: string;
  email: string;
}

export type FeedbackStatus = "idle" | "sending" | "sent" | "failed" | "rate";

interface FeedbackState extends FeedbackDraft {
  status: FeedbackStatus;
  /** Send was pressed with an address that isn't one */
  emailError: boolean;
  /** the address the last sent message carries a reply to ("" for none) */
  sentTo: string;
}

const EMPTY: FeedbackDraft = { kind: "comment", message: "", email: "" };

/** The draft every window shares; null when the store can't be read (this window's memory is all there is). */
function readDraft(): FeedbackDraft | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<FeedbackDraft> | null;
    if (!raw || typeof raw !== "object") return EMPTY;
    return {
      kind: (FEEDBACK_KINDS as readonly unknown[]).includes(raw.kind) ? (raw.kind as FeedbackKind) : EMPTY.kind,
      message: typeof raw.message === "string" ? raw.message : "",
      email: typeof raw.email === "string" ? raw.email : "",
    };
  } catch {
    return null;
  }
}

function writeDraft(d: FeedbackDraft): void {
  try {
    if (d.message === "" && d.email === "" && d.kind === EMPTY.kind) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ kind: d.kind, message: d.message, email: d.email }));
  } catch {
    // a full or blocked store: the draft stays in memory for this window
  }
}

export const useFeedback = create<FeedbackState>(() => ({ ...(readDraft() ?? EMPTY), status: "idle", emailError: false, sentTo: "" }));

const draftOf = (s: FeedbackDraft): FeedbackDraft => ({ kind: s.kind, message: s.message, email: s.email });
const sameDraft = (a: FeedbackDraft, b: FeedbackDraft) => a.kind === b.kind && a.message === b.message && a.email === b.email;

/** One edit: kept, and the error it answered goes. */
export function editFeedback(patch: Partial<FeedbackDraft>): void {
  const s = useFeedback.getState();
  if (s.status === "sending") return;
  const next = { ...draftOf(s), ...patch };
  useFeedback.setState({ ...next, emailError: patch.email !== undefined ? false : s.emailError, status: s.status === "failed" || s.status === "rate" ? "idle" : s.status });
  writeDraft(next);
}

// another window or tab typed: this one shows it too (no polling: the event comes only when the key changes elsewhere)
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    const s = useFeedback.getState();
    const d = readDraft();
    // while sending the fields hold still; what was written meanwhile is read when the answer comes
    if (d && s.status !== "sending" && !sameDraft(s, d)) useFeedback.setState(d);
  });
}

/** Whether Send can go: a message that fits. (The address is checked on Send, where its error says what to do.) */
export function canSendFeedback(s: FeedbackDraft): boolean {
  return s.message.trim() !== "" && feedbackRoom(s.message, s.email) >= 0;
}

const host = (input: FeedbackInput): Promise<FeedbackResult> => (DESKTOP_DIAG ? (DESKTOP_DIAG.feedback?.(input) ?? Promise.resolve({ status: "unavailable" as const })) : localDiag.sendFeedback(input));

/** The form's one way out (its submit, ⌘↩ included). Resolves with what happened. */
export async function submitFeedback(): Promise<FeedbackStatus> {
  const s = useFeedback.getState();
  if (s.status === "sending" || !canSendFeedback(s)) return s.status;
  const email = s.email.trim();
  if (!emailOk(email)) {
    useFeedback.setState({ emailError: true });
    return s.status;
  }
  const sent = draftOf(s);
  useFeedback.setState({ status: "sending", emailError: false });
  let result: FeedbackResult;
  try {
    result = await host({ kind: sent.kind, message: sent.message.trim(), ...(email ? { email } : {}) });
  } catch {
    result = { status: "failed" };
  }
  if (result.status !== "sent") {
    // the text stays as it was, unless another window wrote since (this one stopped following while it sent: catch up,
    // or its next edit would write the old draft over the newer one); "unavailable" and "invalid" read as a failure
    const status = result.status === "rate" ? "rate" : "failed";
    useFeedback.setState({ ...(readDraft() ?? draftOf(useFeedback.getState())), status });
    return status;
  }
  // the message goes only if it still says what was sent: another window may have written since (read from the shared
  // store, which this one stopped following while it sent)
  const latest = readDraft() ?? draftOf(useFeedback.getState());
  const next = latest.message === sent.message ? { ...latest, message: "" } : latest;
  useFeedback.setState({ ...next, status: "sent", sentTo: email });
  writeDraft(next);
  return "sent";
}

/** Send More: the form again (kind and address kept). */
export function feedbackAgain(): void {
  useFeedback.setState({ status: "idle", sentTo: "" });
}

/** About went away: a thank-you or an error it showed is done with (a send still on its way keeps going). */
export function leaveFeedback(): void {
  const s = useFeedback.getState();
  if (s.status !== "sending" && s.status !== "idle") useFeedback.setState({ status: "idle", emailError: false });
  else if (s.emailError) useFeedback.setState({ emailError: false });
}

const TARGET = { id: "about.feedback", tab: "about", page: null, scope: null, under: null } as const;

/**
 * Help → Send Feedback…, ⌘K and Settings' search: About, at the message field (focused), or at what stands in for it.
 * Open Settings goes through `openFound`, which asks before leaving a Writing style page with changes.
 */
export function openFeedback(): void {
  if (useFeedback.getState().status === "sent") feedbackAgain();
  if (getApp().dialog === "settings") return openFound(TARGET);
  openSettings("about");
  requestAnimationFrame(() => openFound(TARGET));
}
