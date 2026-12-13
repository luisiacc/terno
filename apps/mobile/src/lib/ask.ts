import { createAskSession, sourcesOf, type AskRunning, type AskSession, type AskState } from "@terno/client/ask-session";
import { listDate } from "@terno/client/format";
import type { RpcLike } from "@terno/client/rpc";
import type { AskSourceRef, AskSourceView, AskTurn } from "@terno/core";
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
  | { kind: "older"; key: string };

export function askItems(s: AskState): AskItem[] {
  const items: AskItem[] = [];
  s.turns.forEach((turn) => {
    items.push({ kind: "question", key: `q${turn.id}`, text: turn.question });
    if (turn.answer) items.push({ kind: "answer", key: `a${turn.id}`, turn });
    turn.checks.unsupported.forEach((value, i) => items.push({ kind: "check", key: `c${turn.id}:${i}`, text: t("ask.check.unsupported", { value }) }));
    if (turn.status === "stopped") items.push({ kind: "status", key: `stopped${turn.id}`, text: t("ask.stopped") });
    const sources = sourcesOf(turn);
    // under the answer's own "Written with AI · N sources" line (plan 438): no heading of their own
    if (sources.length && turn.answer) {
      sources.forEach((source, n) => items.push({ kind: "source", key: `s${turn.id}:${source.messageId}`, source, n: n + 1, view: s.sources[source.messageId] }));
    }
  });
  const last = s.turns.at(-1);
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
 * Plan 438: the room under the last turn, so its question can scroll to the top of the page as a chat's does: the
 * viewport less what the last turn's rows take, never below nothing.
 */
export const footerRoom = (viewport: number, lastTurn: readonly number[]): number => Math.max(0, Math.round(viewport - lastTurn.reduce((a, h) => a + h, 0)));

/** what a running answer says while no words have come: reading N, looking in older mail (how far), or looking */
export function lookingSaid(running: AskRunning): string {
  if (running.reading !== null) return t("ask.reading", { count: running.reading });
  if (running.searchingOlder) return running.older ? t("ask.older.progress", { done: running.older.done, total: running.older.total }) : t("ask.older.looking");
  return t("ask.looking");
}

/**
 * The field after a stop before the first word: the question back in it, so it isn't lost (Astra's review of steps 5 and
 * 6, 12), unless something else was typed since.
 */
export const refill = (field: string, notice: AskState["notice"]): string => (notice?.stopped && !field.trim() ? notice.question : field);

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
 */
export function followUpKey(session: object, conversationId: number | null): string {
  let id = fieldOwners.ids.get(session);
  if (id === undefined) fieldOwners.ids.set(session, (id = ++fieldOwners.next));
  return `${id}:${conversationId ?? "new"}`;
}
const fieldOwners = { ids: new WeakMap<object, number>(), next: 0 };
