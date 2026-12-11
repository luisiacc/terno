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
const held: { client: RpcLike | null; session: AskSession | null } = { client: null, session: null };

export function askSession(client: RpcLike): AskSession {
  if (held.session && held.client === client) return held.session;
  held.session?.dispose();
  held.client = client;
  held.session = createAskSession(client);
  return held.session;
}

/** another mailbox opens: the conversation, its stream and its events go */
export function clearAsk(): void {
  held.session?.dispose();
  held.session = null;
  held.client = null;
}

/**
 * Ask's page as rows (design 07), for its virtualized list: each turn's question (the first is the page's title), its
 * answer on a Whisper card and its sources as mail rows, numbered as the answer cites them; then what's running, and what
 * the last answer leaves to say (a failure with Try Again, why nothing was found, Search older mail).
 */
export type AskItem =
  | { kind: "question"; key: string; text: string; first: boolean }
  | { kind: "answer"; key: string; turn: AskTurn }
  | { kind: "sources"; key: string; count: number }
  | { kind: "source"; key: string; source: AskSourceRef; n: number; view: AskSourceView | undefined }
  | { kind: "running"; key: string; running: AskRunning }
  | { kind: "status"; key: string; text: string; retry?: string }
  | { kind: "older"; key: string };

export function askItems(s: AskState): AskItem[] {
  const items: AskItem[] = [];
  s.turns.forEach((turn, i) => {
    items.push({ kind: "question", key: `q${turn.id}`, text: turn.question, first: i === 0 });
    if (turn.answer) items.push({ kind: "answer", key: `a${turn.id}`, turn });
    if (turn.status === "stopped") items.push({ kind: "status", key: `stopped${turn.id}`, text: t("ask.stopped") });
    const sources = sourcesOf(turn);
    if (sources.length && turn.answer) {
      items.push({ kind: "sources", key: `s${turn.id}`, count: sources.length });
      sources.forEach((source, n) => items.push({ kind: "source", key: `s${turn.id}:${source.messageId}`, source, n: n + 1, view: s.sources[source.messageId] }));
    }
  });
  const last = s.turns.at(-1);
  if (s.running) {
    // a follow-up's question heads its answer; Search older mail is the last question's, already there
    if (!s.running.searchingOlder) items.push({ kind: "question", key: `q:${s.running.requestId}`, text: s.running.question, first: s.turns.length === 0 });
    items.push({ kind: "running", key: `r:${s.running.requestId}`, running: s.running });
    return items;
  }
  if (s.error) items.push({ kind: "status", key: "error", text: s.error.message, retry: s.error.question });
  if (s.notice) items.push({ kind: "status", key: "notice", text: s.notice.text });
  if (!last || s.error || s.notice) return items;
  const since = "since" in s.older && s.older.since ? s.older.since : null;
  if (last.status === "not_found") items.push({ kind: "status", key: "notFound", text: since ? t("mobile.ask.notFoundSince", { date: listDate(since) }) : t("mobile.ask.notFound") });
  if (s.incomplete) items.push({ kind: "status", key: "incomplete", text: t("ask.incomplete") });
  if (s.olderFound === 0) items.push({ kind: "status", key: "olderNothing", text: t("ask.older.nothing") });
  if (s.olderPartial) items.push({ kind: "status", key: "olderPartial", text: t("ask.older.partial") });
  if (s.older.kind === "offer") items.push({ kind: "older", key: "older" });
  else if (s.older.kind === "downloading") items.push({ kind: "status", key: "olderDownloading", text: t("ask.older.downloading") });
  else if (s.older.kind === "offline") items.push({ kind: "status", key: "olderOffline", text: t("ask.older.offline") });
  return items;
}

/** what a running answer says while no words have come: reading N, looking in older mail (how far), or looking */
export function lookingSaid(running: AskRunning): string {
  if (running.reading !== null) return t("ask.reading", { count: running.reading });
  if (running.searchingOlder) return running.older ? t("ask.older.progress", { done: running.older.done, total: running.older.total }) : t("ask.older.looking");
  return t("ask.looking");
}
