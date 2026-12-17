import { waitsForReply } from "@terno/client/ai-write";
import { sameSender, type PreparedReply, type ReplyAnswerOffer, type ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { create } from "zustand";
import { repliesOffered } from "~/lib/ai";
import { undoAction } from "~/lib/actions";
import { answerPrepared, commitPrepared, preparedHooks } from "~/lib/ai-draft";
import { ownAddresses, autoRecipients, sameDraftSender, preparedSender } from "~/lib/compose-fields";
import { composeHooks, composeLanding } from "~/lib/compose";
import { discardIfEmpty, discardListeners, draftHomeThread, shownDraftKey, useDrafts } from "~/lib/drafts";
import { onExplicitOpen } from "~/lib/open-dwell";
import { readerShown } from "~/lib/page";
import { registerUndo, snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { getApp, useApp } from "~/state/app";
import { loadThread, useThreads } from "~/state/threads";

/**
 * Plan 144: a reply prepared when a conversation that waits for one is opened. Off, this reads one setting. On, a thread
 * not waiting costs one comparison. All the work begins at an open that stayed; a passing j/k spends nothing.
 */
export interface Shown {
  threadId: number;
  phase: "writing" | "ready";
  text: string;
  row: PreparedReply | null;
}

/** `all`: the conversation whose card has Reply all chosen (plan 144, owner's decisions 2); Reply, as the reply bar's first, otherwise */
export const useReplies = create<{ shown: Shown | null; all: number | null }>(() => ({ shown: null, all: null }));

/** Plan 144, owner's decisions (2): the card's Reply | Reply all, on a conversation with others in it. */
export const chooseReplyAll = (threadId: number, all: boolean): void => useReplies.setState({ all: all ? threadId : null });

/** What Use (and R, which is Use while a reply is ready) answers with on this conversation. */
export const replyChoice = (threadId: number): "reply" | "replyAll" => (useReplies.getState().all === threadId ? "replyAll" : "reply");

/** the conversation this window has asked about, and told the backend it's reading */
let reading: number | null = null;
let waitingBody: (() => void) | null = null;
/** they went to write something themselves here: nothing's prepared until the conversation is opened again */
let composedOn: number | null = null;
/** the newest message when what's shown was asked for: another means it's out of date */
let newestShown: number | null = null;
let frame: number | null = null;
let pending: string | null = null;

const timezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

const mine = (): string[] => ownAddresses(getApp().accounts);
const on = (): boolean => repliesOffered(getApp());

function stopWaitingBody(): void {
  waitingBody?.();
  waitingBody = null;
}

function leave(): void {
  stopWaitingBody();
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  pending = null;
  const id = reading;
  reading = null;
  useReplies.setState({ shown: null, all: null });
  if (id !== null) void client.call("ai.replyLeave", { threadId: id }).catch(() => {});
}

const waits = (detail: ThreadDetail): boolean => waitsForReply(detail.thread);

/** a composer open here, blank or not, is someone writing */
const hasDraft = (threadId: number): boolean => shownDraftKey(useDrafts.getState().drafts, threadId, getApp().draftShown) !== null;

async function ask(threadId: number): Promise<void> {
  const detail = await loadThread(threadId);
  if (!detail || getApp().selectedId !== threadId || !readerShown() || composedOn === threadId || !on() || !waits(detail) || detail.thread.inSpam || detail.thread.inTrash || hasDraft(threadId)) return;
  newestShown = detail.messages.at(-1)?.id ?? null;
  const { to, cc } = autoRecipients("reply", detail, mine());
  reading = threadId;
  const sendAs = preparedSender(detail, getApp().accounts);
  const r = await client.call("ai.prepareReply", { threadId, accountId: detail.thread.accountId, ...(sendAs && { sendAs }), to, cc, timezone: timezone() }).catch(() => ({ status: "none" as const }));
  if (reading !== threadId) return;
  if (composedOn === threadId) return void client.call("ai.replyLeave", { threadId }).catch(() => {});
  // plan 215: and the conversation still waits as this window has it now (marked Done meanwhile: nothing shown)
  const current = useThreads.getState().details.get(threadId);
  if (r.status === "ready" && current && !waits(current)) return leave();
  if (r.status === "ready") useReplies.setState({ shown: { threadId, phase: "ready", text: r.row.body ?? "", row: r.row } });
  else if (r.status === "waitingBody") {
    // the reader is fetching it: it goes on when it's here, if this is still what's open
    stopWaitingBody();
    waitingBody = useThreads.subscribe((state) => {
      if (state.details.get(threadId)?.messages.find((m) => m.id === r.messageId)?.bodyState !== "full") return;
      stopWaitingBody();
      if (reading === threadId) void ask(threadId);
    });
  }
}

/** At boot, once there's a connection to listen on. */
export function installReplies(): void {
  onExplicitOpen({
    opened: () => {
      composedOn = null;
      return on() ? true : null;
    },
    settled: (id) => void ask(id),
  });

  // a frame at most: the text comes faster than anything can be read
  client.on("aiReply", (event) => {
    if (event.phase === "cleared") {
      // nothing stays on screen, and anything still on its way is nobody's
      reading = null;
      stopWaitingBody();
      useReplies.setState({ shown: null, all: null });
      return;
    }
    if (event.threadId !== reading) return;
    if (event.phase === "writing") {
      pending = event.text;
      frame ??= requestAnimationFrame(() => {
        frame = null;
        if (reading === event.threadId && pending !== null) useReplies.setState({ shown: { threadId: event.threadId, phase: "writing", text: pending, row: null } });
      });
      return;
    }
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    pending = null;
    useReplies.setState({ shown: event.phase === "ready" ? { threadId: event.threadId, phase: "ready", text: event.row.body ?? "", row: event.row } : null });
  });

  useApp.subscribe((s, prev) => {
    if (s.selectedId !== prev.selectedId) composedOn = null;
    if (s.selectedId !== prev.selectedId && reading !== null && s.selectedId !== reading) leave();
    // List's Back or Esc: the conversation isn't on screen any more, though it's still the one selected
    if (reading !== null && s.readerOpen !== prev.readerOpen && !readerShown()) leave();
    if (reading !== null && s.accounts !== prev.accounts) {
      const detail = useThreads.getState().details.get(reading);
      if (detail && !sameSender(preparedSender(detail, prev.accounts), preparedSender(detail, s.accounts))) leave();
    }
    // the switch went off: every window stops showing it
    if (repliesOffered(prev) && !repliesOffered(s)) leave();
  });

  // another message came in: what's shown answered the last one. It goes, and it doesn't start another by itself. Plan 215:
  // so does one for a conversation that stopped waiting (marked Done on What matters: no reply needed)
  useThreads.subscribe((state) => {
    const { shown } = useReplies.getState();
    if (!shown || newestShown === null) return;
    const now = state.details.get(shown.threadId);
    const newest = now?.messages.at(-1)?.id;
    // the stream too: its next word would bring back what's out of date
    if ((newest !== undefined && newest !== newestShown) || (now && !waits(now))) leave();
  });

  // ⌘J, `r` with nothing ready, a click on the reply pill: they asked for something else
  composeHooks.composing = (threadId) => {
    const { shown } = useReplies.getState();
    composedOn = threadId;
    if (reading !== threadId || shown?.phase === "ready") return;
    useReplies.setState({ shown: null });
    void client.call("ai.replyStop", { threadId, dismiss: false }).catch(() => {});
  };
}

/**
 * Plan 161, pass 2 (Codex review): a draft on a conversation that went any way but Discard (sent, scheduled, Undo Send) is
 * the reply: a prepared one shown there goes, so a draft brought back by Discard's Undo and then sent doesn't leave it.
 */
const discarded = new Set<string>();
discardListeners.add((key) => discarded.add(key));
useDrafts.subscribe((state, previous) => {
  if (state.drafts === previous.drafts) return;
  const { shown } = useReplies.getState();
  for (const [key, d] of Object.entries(previous.drafts)) {
    if (state.drafts[key]) continue;
    const was = discarded.delete(key);
    if (!was && shown && (d.threadId === shown.threadId || draftHomeThread(d) === shown.threadId)) useReplies.setState({ shown: null });
  }
});

/** A written reply is ready here, for R and `a` to use. Plan 339: a card of answers alone has nothing to put in. */
export const replyReady = (threadId: number): boolean => {
  const { shown } = useReplies.getState();
  return on() && shown?.threadId === threadId && shown.phase === "ready" && shown.row !== null && !!shown.row.body;
};

type Mode = Exclude<Parameters<typeof composeLanding>[0], undefined>;

/**
 * Where Use and a pill land: the composer opened in the card's mode, and the row marked used (the card goes; taking the
 * draft back to nothing brings it back). Null when there's nowhere to land, or the card was out of date.
 */
/** the conversation a Use or a pill is landing in: a second press meanwhile (Yes then No) is the same one (Fable's review) */
let landingOn: number | null = null;

async function land(threadId: number, mode: Mode): Promise<{ key: string; row: PreparedReply; created: boolean } | null> {
  if (landingOn === threadId) return null;
  landingOn = threadId;
  try {
    return await landing(threadId, mode);
  } finally {
    landingOn = null;
  }
}

async function landing(threadId: number, mode: Mode): Promise<{ key: string; row: PreparedReply; created: boolean } | null> {
  const { shown } = useReplies.getState();
  const row = shown?.threadId === threadId ? shown.row : null;
  if (!row) return null;
  const detail = await loadThread(threadId);
  if (!detail) return null;
  const landing = await composeLanding(mode, threadId);
  if (landing.kind === "none") return null;
  // the words were written for Reply's people: the backend holds Use to them, and Reply all adds the rest in Cc
  const { to, cc } = autoRecipients("reply", detail, mine());
  const opened = useDrafts.getState().drafts[landing.key];
  const used = await client.call("ai.replyAct", { threadId, rowId: row.rowId, revision: row.revision, action: "use", ...(opened?.sendAs && { sendAs: opened.sendAs }), to, cc, timezone: timezone() }).catch(() => null);
  // only the card that was pressed: another conversation's may be showing by now (Astra's review)
  const now = useReplies.getState().shown;
  if (now?.threadId === threadId && now.row?.rowId === row.rowId) useReplies.setState({ shown: null });
  const d = useDrafts.getState().drafts[landing.key];
  const sameFrom = opened && d && sameDraftSender(opened, d);
  if (!used) {
    // the reply it opened is nobody's: it goes, unless something was written in it meanwhile (Fable's review)
    if (landing.kind === "created" && sameFrom) void discardIfEmpty(landing.key);
    snack.error(t(row.body ? "replies.stale" : "replies.staleAnswers"));
    return null;
  }
  // Codex review of the owner's decision 3: the composer went, or became a forward, while that was out: nothing lands,
  // and the card is offered again
  if (!d || !sameFrom || d.mode === "forward" || d.mode === "new") {
    void giveBack({ threadId, rowId: used.rowId, revision: used.revision });
    return null;
  }
  preparedHooks.back = (prepared) => void giveBack(prepared);
  return { key: landing.key, row: used, created: landing.kind === "created" };
}

/**
 * Use, `r` and `a`: the words go in, one undo step, and no request is made. Nothing can send but the composer's Send.
 * Without a mode, the card's choice (owner's decisions 2): Reply all lands with everyone, the same words.
 */
export async function useReply(threadId: number, mode: Mode = replyChoice(threadId)): Promise<void> {
  if (!useReplies.getState().shown?.row?.body) return;
  const landed = await land(threadId, mode);
  if (landed) commitPrepared(landed.key, landed.row, landed.created);
}

/**
 * Plan 339 (the owner): a pill. Nothing was written ahead: the composer opens as Use opens it, and the reply that gives
 * the answer picked is written there, as ⌘J writes one. Its Undo, back to nothing, brings the card back.
 */
export async function answerReply(threadId: number, answer: ReplyAnswerOffer): Promise<void> {
  const landed = await land(threadId, replyChoice(threadId));
  if (landed) answerPrepared(landed.key, landed.row, answer, landed.created);
}

/**
 * Undo after Use, or the draft made from it discarded: the block again, only if the row is still what Use left, and only
 * on screen while it still answers the conversation's newest message (any message since, the user's own too, makes it
 * out of date, Codex review): the next open prepares again.
 */
async function giveBack({ threadId, rowId, revision }: { threadId: number; rowId: string; revision: number }): Promise<void> {
  const row = await client.call("ai.replyAct", { threadId, rowId, revision, action: "restore" }).catch(() => null);
  if (!row) return;
  // any message since (theirs or the user's own) and it answers what's no longer the last word, as while it's shown
  const detail = await loadThread(threadId).catch(() => null);
  const newest = detail?.messages.at(-1)?.id;
  if (newest !== undefined && row.answeringMessageId && newest !== row.answeringMessageId) return;
  if (getApp().selectedId === threadId) {
    reading = threadId;
    composedOn = null;
    useReplies.setState({ shown: { threadId, phase: "ready", text: row.body ?? "", row } });
    // the composer that had the keys is gone: they go to the card it came from, never to the page (Fable's review)
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (at && at !== document.body) return;
      document.querySelector<HTMLElement>('[data-testid="reply-ready-answers"] [tabindex="0"], [data-testid="reply-ready-use"]')?.focus({ preventScroll: true });
    });
  }
}

export async function dismissReply(threadId: number): Promise<void> {
  const row = useReplies.getState().shown?.row;
  if (!row) return;
  const dismissed = await client.call("ai.replyAct", { threadId, rowId: row.rowId, revision: row.revision, action: "dismiss" }).catch(() => null);
  useReplies.setState({ shown: null });
  if (!dismissed) return;
  const undo = registerUndo(async () => {
    const back = await client.call("ai.replyAct", { threadId, rowId: dismissed.rowId, revision: dismissed.revision, action: "undismiss" });
    if (back && getApp().selectedId === threadId) useReplies.setState({ shown: { threadId, phase: "ready", text: back.body ?? "", row: back } });
  });
  snack.success(t("replies.dismissed"), { action: undoAction(undo, t("replies.dismissUndo")) });
}

/** Stop while it writes: nothing's kept, and it doesn't come back at this state. */
export function stopReply(threadId: number): void {
  useReplies.setState({ shown: null });
  void client.call("ai.replyStop", { threadId, dismiss: true }).catch(() => {});
}
