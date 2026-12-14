import { createAskSession, sourcesOf, type AskLanding, type AskRunning, type AskSession, type AskState } from "@terno/client/ask-session";
import { choiceLead, stepText, trailText } from "@terno/client/ask-task-words";
import { dayDate, listDate } from "@terno/client/format";
import type { RpcLike } from "@terno/client/rpc";
import type { AskChoice, AskChoiceOption, AskSourceRef, AskSourceView, AskTurn } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 380 §6: the phone's one Ask conversation (`@terno/client/ask-session`), made the first time Ask opens (no work
 * until then) and kept while the app moves between Search, the answer and a source's reader, so going back to it loses
 * nothing. It's its mailbox's: another mailbox opening lets it go (`clearAsk`, from `putAwayForSwitch`), so nothing of
 * the sample mail's questions shows in yours.
 */
const held: { client: RpcLike | null; scope: string; session: AskSession | null } = { client: null, scope: "", session: null };

/**
 * `accounts`: the space's (plan 382, Astra's review, 2): Ask's questions, follow-ups, older mail and history are its
 * accounts', and another space starts a conversation of its own (the last one's stops: it was about other mail).
 */
export function askSession(client: RpcLike, accounts?: readonly number[]): AskSession {
  const scope = accounts ? accounts.join(",") : "";
  if (held.session && held.client === client && held.scope === scope) return held.session;
  held.session?.dispose();
  held.client = client;
  held.scope = scope;
  held.session = createAskSession(client, accounts ? { accounts } : {});
  return held.session;
}

/** plan 448 (Codex 9): still the conversation the phone holds (not let go for another mailbox or space) */
export const askSessionLive = (session: AskSession): boolean => held.session === session;

/** another mailbox opens: the conversation, its stream and its events go */
export function clearAsk(): void {
  armed = null;
  held.session?.dispose();
  held.session = null;
  held.client = null;
}

/**
 * Ask's page as rows (design 07, a chat since plan 438), for its virtualized list: each turn's question (your bubble), its
 * answer on a Whisper card and its sources as mail rows, numbered as the answer cites them; then what's running, and what
 * the last answer leaves to say (a failure with Try Again, why nothing was found, Search older mail).
 */
export type AskItem =
  | { kind: "question"; key: string; text: string }
  | { kind: "answer"; key: string; turn: AskTurn }
  /** a value the answer gives that isn't in the messages it read: said under it, as the desktop does */
  | { kind: "check"; key: string; text: string }
  | { kind: "source"; key: string; source: AskSourceRef; n: number; view: AskSourceView | undefined }
  | { kind: "running"; key: string; running: AskRunning }
  /** `retry`: Try Again, which asks once more what failed (`session.retry`) */
  | { kind: "status"; key: string; text: string; retry?: true }
  | { kind: "older"; key: string }
  /** plan 448: a task's question back: its trail so far, then what it asks */
  | { kind: "choice"; key: string; lead: string; trail: readonly string[] }
  /** plan 448: one of its options, a row of its own (a tap answers it) */
  | { kind: "option"; key: string; option: AskChoiceOption; of: AskChoice["kind"]; token: string }
  /** plan 448: a task's landing that came while Ask wasn't in front, with the way to it */
  | { kind: "landing"; key: string; text: string; action: string };

export function askItems(s: AskState): AskItem[] {
  const items: AskItem[] = [];
  s.turns.forEach((turn) => {
    items.push({ kind: "question", key: `q${turn.id}`, text: turn.question });
    if (turn.answer) items.push({ kind: "answer", key: `a${turn.id}`, turn });
    turn.checks.unsupported.forEach((value, i) => items.push({ kind: "check", key: `c${turn.id}:${i}`, text: t("ask.check.unsupported", { value }) }));
    // an answer stopped part-way says so on its own line, by its sources' count (both councils); one stopped before a word, here
    if (turn.status === "stopped" && !turn.answer) items.push({ kind: "status", key: `stopped${turn.id}`, text: t("ask.stopped") });
    const sources = sourcesOf(turn);
    // under the answer's own "N sources" line (plan 438): no heading of their own
    if (sources.length && turn.answer) {
      sources.forEach((source, n) => items.push({ kind: "source", key: `s${turn.id}:${source.messageId}`, source, n: n + 1, view: s.sources[source.messageId] }));
    }
  });
  const last = s.turns.at(-1);
  // a task's question back, under its request: the last turn's own lines (nothing found, older mail) are old news by now
  if (s.choice && !s.running) {
    const { question, choice, done } = s.choice;
    items.push({ kind: "question", key: `q:choice:${choice.token}`, text: question });
    items.push({ kind: "choice", key: `choice:${choice.token}`, lead: choiceLead(choice), trail: done.map(trailText) });
    choice.options.forEach((option) => items.push({ kind: "option", key: `o:${choice.token}:${option.id}`, option, of: choice.kind, token: choice.token }));
    return items;
  }
  if (s.landing && !s.running) {
    items.push({ kind: "question", key: "q:landing", text: s.landing.question });
    items.push({ kind: "landing", key: "landing", ...landingWords(s.landing) });
    return items;
  }
  if (s.running) {
    // a follow-up's question heads its answer; Search older mail is the last question's, already there
    if (!s.running.searchingOlder) items.push({ kind: "question", key: `q:${s.running.requestId}`, text: s.running.question });
    items.push({ kind: "running", key: `r:${s.running.requestId}`, running: s.running });
    return items;
  }
  if (s.error) items.push({ kind: "status", key: "error", text: s.error.message, retry: true });
  if (s.notice) items.push({ kind: "status", key: "notice", text: s.notice.text });
  if (!last || s.error || s.notice) return items;
  const since = "since" in s.older && s.older.since ? s.older.since : null;
  // with words of its own (what it did find), where it looked, never "nothing answers" under them (Astra, plan 438)
  if (last.status === "not_found") {
    const said = last.answer?.trim() ? (since ? t("mobile.ask.searchedSince", { date: listDate(since) }) : t("mobile.ask.searched")) : since ? t("mobile.ask.notFoundSince", { date: listDate(since) }) : t("mobile.ask.notFound");
    items.push({ kind: "status", key: "notFound", text: said });
  }
  if (s.incomplete) items.push({ kind: "status", key: "incomplete", text: t("ask.incomplete") });
  if (s.olderFound === 0) items.push({ kind: "status", key: "olderNothing", text: t("ask.older.nothing") });
  if (s.olderPartial) items.push({ kind: "status", key: "olderPartial", text: t("ask.older.partial") });
  // older mail only where it can help: nothing found, or this phone's mail still coming (plan 438), never under an answer
  if (last.status !== "not_found" && !s.incomplete) return items;
  if (s.older.kind === "offer") items.push({ kind: "older", key: "older" });
  else if (s.older.kind === "downloading") items.push({ kind: "status", key: "olderDownloading", text: t("ask.older.downloading") });
  else if (s.older.kind === "offline") items.push({ kind: "status", key: "olderOffline", text: t("ask.older.offline") });
  return items;
}

/** Plan 438 (both councils): the way to the end shows past 64 pt of answer under the page and goes within 24, so it never flickers at its edge */
export const toEndShown = (was: boolean, below: number): boolean => (was ? below > 24 : below > 64);

/**
 * Plan 438 (streaming, both councils): the same row as before, drawn as it was. Every streamed word builds the rows again,
 * so only what changed draws: the answer streaming, never the turns above it.
 */
export function sameItem(a: AskItem, b: AskItem): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  switch (a.kind) {
    case "question":
    case "check":
      return a.text === (b as typeof a).text;
    case "status":
      return a.text === (b as typeof a).text && a.retry === (b as typeof a).retry;
    case "answer":
      return a.turn === (b as typeof a).turn;
    case "source":
      return a.source === (b as typeof a).source && a.view === (b as typeof a).view && a.n === (b as typeof a).n;
    case "running":
      return a.running === (b as typeof a).running;
    case "older":
      return true;
    case "choice":
      return a.lead === (b as typeof a).lead && a.trail.length === (b as typeof a).trail.length && a.trail.every((x, i) => x === (b as typeof a).trail[i]);
    case "option":
      return a.option === (b as typeof a).option && a.token === (b as typeof a).token;
    case "landing":
      return a.text === (b as typeof a).text && a.action === (b as typeof a).action;
  }
}

/** when an account last wrote to them, as a day: "today", "yesterday", "Dec 3" (the desktop's) */
export function wroteDay(ms: number, now = Date.now()): string {
  const day = new Date(now);
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  if (ms >= start) return t("date.today").toLowerCase();
  if (ms >= new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1).getTime()) return t("date.yesterday").toLowerCase();
  return dayDate(ms, now);
}

/** a landing's line and its way (the desktop's ReadyDraft words): a draft to write, or a reminder's time to choose */
export function landingWords(l: AskLanding): { text: string; action: string } {
  if ("remind" in l) return { text: t("ask.task.readyRemind"), action: t("ask.task.pickReminder") };
  // a handoff always names whom it's for
  const who = l.handoff.to[0];
  const name = who ? who.name || who.email : "";
  return { text: t("ask.task.readyDraft", { name }), action: t("ask.task.openDraft", { name }) };
}

/**
 * Plan 400 (Astra's review, 22): where the question just sent as `requestId` sits on the page, its row over its running
 * answer, for the page to bring to the top once (the first too, since plan 438); null while it isn't there (or no longer
 * running).
 */
export function askedAt(items: readonly AskItem[], requestId: string): number | null {
  const at = items.findIndex((i) => i.kind === "question" && i.key === `q:${requestId}`);
  return at < 0 ? null : at;
}

/**
 * Plan 438: where the last question sits, for a conversation opened from the past ones to show it at the top; null on an
 * empty page.
 */
export function lastQuestionAt(items: readonly AskItem[]): number | null {
  for (let i = items.length - 1; i >= 0; i--) if (items[i]!.kind === "question") return i;
  return null;
}

/**
 * Plan 438: the room under the last turn, so its question can scroll to the top of the page as a chat's does. FlashList
 * scrolls no further than its rows (Astra's code review, 1), so the room is a row: the page's height less the last turn's
 * (from its question's row to the end), plus the `lead` the scroll skips of its question's row (the space over the bubble
 * less the gap kept under the bar: Astra's code review, 2). Never below nothing.
 */
export const footerRoom = (page: number, lead: number, lastTurn: number): number => Math.max(0, Math.round(page + lead - lastTurn));

/**
 * Plan 438 (Astra's code review, 3 and 4): past conversations opened, counted per session as each opening starts. The page
 * under Previous AI questions is frozen while that's on top, so it never sees `opening` come and go: it compares counts.
 */
const opens = new WeakMap<AskSession, number>();
export const pastOpens = (session: AskSession): number => opens.get(session) ?? 0;
export function openPast(session: AskSession, conversationId: number): ReturnType<AskSession["open"]> {
  opens.set(session, pastOpens(session) + 1);
  return session.open(conversationId);
}

type Shown = Pick<AskState, "conversationId"> & { opens: number };

/**
 * Plan 438 (Astra's code review, 3): the conversation shown was left: New Question (or it was deleted), or another (or the
 * same) opened from the past ones. Not the id a first question's conversation gets when its answer is saved: the words
 * typed meanwhile are a follow-up to it.
 */
export const leftConversation = (was: Shown, now: Shown): boolean => now.opens !== was.opens || (was.conversationId !== null && now.conversationId === null);

/** Plan 438 (Astra's code review, 4): a past conversation opened since the last one shown at its last question, now on the page */
export const openedFromPast = (shownAt: number, now: Pick<AskState, "opening" | "turns"> & { opens: number }): boolean => now.opens !== shownAt && !now.opening && now.turns.length > 0;

/** what a running answer says while no words have come: a task's step, reading N, looking in older mail (how far), or looking */
export function lookingSaid(running: AskRunning): string {
  if (running.step) return stepText(running.step);
  if (running.reading !== null) return t("ask.reading", { count: running.reading });
  if (running.searchingOlder) return running.older ? t("ask.older.progress", { done: running.older.done, total: running.older.total }) : t("ask.older.looking");
  return t("ask.looking");
}

/**
 * The field after a stop before the first word: the question back in it, so it isn't lost (Astra's review of steps 5 and
 * 6, 12), unless something else was typed since; a task that wasn't done too (plan 448), to change and send again.
 */
export const refill = (field: string, notice: AskState["notice"]): string => ((notice?.stopped || notice?.edit) && !field.trim() ? notice.question : field);

/** plan 448: a task's trail while it runs: the steps done and what was chosen, each a line */
export const runningTrail = (running: AskRunning): string[] => running.done.map(trailText);

/** a source tapped once while in Spam or Trash, by its conversation's session: the next tap on it opens it */
let armed: { session: AskSession; messageId: number } | null = null;

export type SourceTap = { kind: "open"; threadId: number; messageId: number } | { kind: "confirm"; text: string } | { kind: "none" };

/**
 * A source or citation tapped (Astra's review of steps 5 and 6, 5): where its message is now is asked of the backend
 * (moved, or its thread merged since the answer), and it opens at that message in the thread it's in now. One gone opens
 * nothing; one now in Spam or Trash says so first, and opens on the next tap (the desktop's "press again"). Nothing
 * opens when the page moved to another conversation meanwhile.
 */
export async function tapSource(session: AskSession, source: Pick<AskSourceRef, "messageId" | "threadId">): Promise<SourceTap> {
  const conversationId = session.state().conversationId;
  const view = await session.sourceNow(source.messageId);
  if (session.state().conversationId !== conversationId || view?.state === "gone") return { kind: "none" };
  const where = view?.state ?? "ok";
  if ((where === "spam" || where === "trash") && !(armed?.session === session && armed.messageId === source.messageId)) {
    armed = { session, messageId: source.messageId };
    return { kind: "confirm", text: t(where === "spam" ? "mobile.ask.sourceSpam" : "mobile.ask.sourceTrash") };
  }
  armed = null;
  return { kind: "open", threadId: view?.threadId ?? source.threadId, messageId: source.messageId };
}

/**
 * Plan 431 (Astra's code review, 4): Ask's question field belongs to the session (a Space's own) and the conversation shown,
 * so words typed and not sent never follow into New Question, another conversation opened, or another Space's Ask. The
 * field empties when this changes; it is never remounted by it, or New Question's focus would land on the field that goes.
 * `visit` counts the conversations the page has left (`leftConversation`), so a first answer's id keeps the words (plan 438).
 */
export function followUpKey(session: object, visit: number): string {
  let id = fieldOwners.ids.get(session);
  if (id === undefined) fieldOwners.ids.set(session, (id = ++fieldOwners.next));
  return `${id}:${visit}`;
}
const fieldOwners = { ids: new WeakMap<object, number>(), next: 0 };
