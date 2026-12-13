import type { AiAskResult, AiErrorKind, AskConversationSummary, AskOlderOffer, AskSourceRef, AskSourceView, AskTurn } from "@terno/core";
import { ASK_QUESTION_MAX, ASK_TURNS_MAX } from "@terno/core";
import { t } from "@terno/i18n";
import { localized } from "./account-status";
import type { RpcLike } from "./rpc";

/**
 * Plan 380 §6: an Ask conversation as any host holds it, over its RPC connection and nothing else (no store, no React):
 * a question and its follow-ups, the answer streaming in by its `aiAsk` events, the sources it read, and Search older
 * mail. The desktop's palette (plan 141) keeps the same rules in its own store; this is the phone's. It answers
 * questions only: a sentence the backend reads as something to do (plan 143) says so and runs nothing.
 */

export interface AskRunning {
  requestId: string;
  question: string;
  text: string;
  /** the text as it came, a piece per event, so each piece fades in on its own (plan 162) */
  chunks: readonly string[];
  /** looking through older mail on the servers, and how far it is */
  searchingOlder: boolean;
  older: { done: number; total: number } | null;
  /** plan 369: how many messages a long reading goes through */
  reading: number | null;
}

export interface AskState {
  conversationId: number | null;
  turns: readonly AskTurn[];
  sources: Readonly<Record<number, AskSourceView>>;
  running: AskRunning | null;
  /** a saved conversation being read (`open`): nothing is asked until it's shown, or it would be overwritten */
  opening: boolean;
  /**
   * an answer that couldn't be had, in words, with what to ask again (`retry`): the question, or Search older mail for
   * the turn it was asked for (`older`), never another search (Astra's review of steps 5 and 6, 8)
   */
  error: { question: string; message: string; kind: AiErrorKind | undefined; older?: { conversationId: number; turnId: number } } | null;
  /**
   * no answer and no failure: stopped before a word came (`stopped`: the question goes back in the field), or a sentence
   * that isn't a question
   */
  notice: { question: string; text: string; stopped?: true } | null;
  older: AskOlderOffer;
  /** some of the mail it read has no text yet */
  incomplete: boolean;
  /** what the last Search older mail found (0: nothing either) */
  olderFound: number | null;
  olderPartial: boolean;
  /** ups when conversations went (deleted, cleared, their account removed): history asks again */
  gone: number;
  /** ups when a turn is saved (a new conversation, a follow-up): history asks again (Astra's review, 13) */
  saved: number;
}

const EMPTY: Omit<AskState, "gone" | "saved"> = { conversationId: null, turns: [], sources: {}, running: null, opening: false, error: null, notice: null, older: { kind: "none" }, incomplete: false, olderFound: null, olderPartial: false };

export interface AskSession {
  state(): AskState;
  subscribe(listener: () => void): () => void;
  /** a question, or a follow-up on the conversation shown; false when there's nothing to send or one is running */
  ask(question: string): boolean;
  /** Search older mail for the last question, only ever on the user's press */
  searchOlder(): boolean;
  /** Try Again on a failure: what failed, asked once more (a question, or Search older mail for its turn) */
  retry(): boolean;
  /** Stop: the backend stops, and the answer settles as stopped */
  stop(): void;
  /**
   * a saved conversation, as it was. Until it's read, what's shown stays and nothing can be asked (`opening`); then it
   * replaces what's shown. `gone`: it was deleted; `failed`: it couldn't be read (both leave what's shown as it was);
   * `left`: another was opened, or a new question asked, meanwhile.
   */
  open(conversationId: number): Promise<"opened" | "gone" | "failed" | "left">;
  /** a new question: nothing shown, what was running stopped */
  reset(): void;
  /**
   * where a source is now, asked of the backend as it's opened (moved to Spam or Trash, its thread merged: Astra's review
   * of steps 5 and 6, 5), kept with the rest; what was known when it can't be asked
   */
  sourceNow(messageId: number): Promise<AskSourceView | undefined>;
  history(): Promise<AskConversationSummary[]>;
  /** deletes one; its Undo is `restore` */
  remove(conversationId: number): Promise<void>;
  restore(conversationId: number): Promise<void>;
  /** the events let go and anything running stopped: another mailbox opened, or the host is done with it */
  dispose(): void;
}

/** the device's time zone, for "yesterday" and "last week" in a question */
export const askTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

export const canAsk = (s: Pick<AskState, "running" | "opening" | "turns">, question: string): boolean => !s.running && !s.opening && question.trim().length > 0 && question.trim().length <= ASK_QUESTION_MAX && s.turns.length < ASK_TURNS_MAX;

/** "2 sources": the sources a turn drew on, once each */
export const sourcesOf = (turn: Pick<AskTurn, "sources">): AskSourceRef[] => {
  const seen = new Set<number>();
  return turn.sources.filter((s) => (seen.has(s.messageId) ? false : (seen.add(s.messageId), true)));
};

type Failure = { code?: string; message?: string; details?: { aiErrorKind?: AiErrorKind }; i18n?: { key: string; params?: Readonly<Record<string, string | number>> } };

/** a request's id: the host's crypto (the desktop's, the phone's polyfill) */
const randomId = (): string => (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();

/**
 * `accounts`: a space's Ask (plan 382, Astra's review, 2): its questions, follow-ups, older mail and history are only
 * those accounts'. A session is one scope's: another space is another session.
 */
export function createAskSession(rpc: RpcLike, { newId = randomId, timezone = askTimezone, accounts }: { newId?: () => string; timezone?: () => string; accounts?: readonly number[] } = {}): AskSession {
  const scope = accounts ? { accounts: [...accounts] } : {};
  let state: AskState = { ...EMPTY, gone: 0, saved: 0 };
  let disposed = false;
  /** ups with each open and reset: a read for an open that was left changes nothing */
  let era = 0;
  /** the conversation `open` is reading, and whether it went (deleted, cleared) meanwhile */
  let opening: { id: number; went: boolean } | null = null;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<AskState>) => {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  const mine = (requestId: string) => state.running?.requestId === requestId;

  const settle = async (call: Promise<AiAskResult>, requestId: string, question: string, older?: { conversationId: number; turnId: number }) => {
    try {
      const r = await call;
      if (!mine(requestId)) return;
      // plan 143's commands aren't on the phone: said, and nothing ran
      if (r.status === "command") return set({ running: null, notice: { question, text: t("mobile.ask.questionsOnly") } });
      // plan 446's tasks only come to a client that asks for them (`tasks`): the phone doesn't, so this never happens
      if (!("turn" in r)) return set({ running: null, notice: { question, text: t("mobile.ask.questionsOnly") } });
      const turn = r.turn;
      const views = turn?.sources.length ? await rpc.call("ai.askSources", { messageIds: turn.sources.map((s) => s.messageId) }).catch(() => ({})) : {};
      if (!mine(requestId)) return;
      set({
        running: null,
        conversationId: turn?.conversationId ?? state.conversationId,
        turns: turn ? [...state.turns, turn] : state.turns,
        sources: { ...state.sources, ...views },
        older: r.older,
        incomplete: r.status === "done" ? r.incomplete : false,
        olderFound: r.status === "done" ? (r.olderFound ?? null) : null,
        olderPartial: r.status === "done" && r.olderPartial === true,
        error: r.status === "failed" ? { question, message: localized(r.error.message, r.error.i18n), kind: r.error.kind, ...(older ? { older } : {}) } : null,
        saved: turn ? state.saved + 1 : state.saved,
      });
    } catch (error) {
      const e = error as Failure;
      // the page stopped waiting: the backend stops too, or asking again would answer it twice (the desktop's, plan 369)
      if (e.code === "TIMEOUT") void rpc.call("ai.cancel", { requestId }).catch(() => {});
      if (!mine(requestId)) return;
      const kind = e.details?.aiErrorKind;
      if (e.code === "CANCELLED" || kind === "cancelled") return set({ running: null, notice: { question, text: t("mobile.ask.stoppedEarly"), ...(older ? {} : { stopped: true as const }) } });
      set({ running: null, error: { question, message: localized(e.message ?? "", e.i18n) || t("mobile.ask.failed"), kind, ...(older ? { older } : {}) } });
    }
  };

  const start = (question: string, searchingOlder: boolean): string => {
    const requestId = newId();
    set({ running: { requestId, question, text: "", chunks: [], searchingOlder, older: null, reading: null }, error: null, notice: null, olderFound: null, olderPartial: false });
    return requestId;
  };

  const offs = [
    rpc.on("aiAsk", ({ requestId, text, older, reading }) => {
      const running = state.running;
      if (running?.requestId !== requestId) return;
      set({ running: { ...running, ...(text ? { text: running.text + text, chunks: [...running.chunks, text] } : {}), ...(older ? { older } : {}), ...(reading !== undefined ? { reading } : {}) } });
    }),
    // deleted or cleared (here, on the desktop through sync, or its account removed): what showed it goes with it
    rpc.on("aiAskGone", ({ conversationIds }) => {
      const shown = state.conversationId;
      const went = conversationIds === null || (shown !== null && conversationIds.includes(shown));
      // the one being opened went: what was read of it may be what's gone
      if (opening && (conversationIds === null || conversationIds.includes(opening.id))) opening.went = true;
      if (went && state.running) void rpc.call("ai.cancel", { requestId: state.running.requestId }).catch(() => {});
      set({ ...(went ? EMPTY : {}), opening: opening !== null, gone: state.gone + 1 });
    }),
  ];

  const readConversation = (conversationId: number) => rpc.call("ai.askConversation", { conversationId });

  const older = (conversationId: number, turnId: number, question: string): boolean => {
    const requestId = start(question, true);
    void settle(rpc.call("ai.askOlder", { requestId, conversationId, turnId, timezone: timezone(), ...scope }), requestId, question, { conversationId, turnId });
    return true;
  };

  const session: AskSession = {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ask(question) {
      const text = question.trim();
      if (disposed || !canAsk(state, text)) return false;
      const requestId = start(text, false);
      void settle(rpc.call("ai.ask", { requestId, question: text, ...(state.conversationId !== null ? { conversationId: state.conversationId } : {}), timezone: timezone(), ...scope }), requestId, text);
      return true;
    },
    searchOlder() {
      const turn = state.turns.at(-1);
      if (disposed || !turn || state.conversationId === null || state.running || state.opening) return false;
      return older(state.conversationId, turn.id, turn.question);
    },
    retry() {
      const failed = state.error;
      if (disposed || !failed || state.running || state.opening) return false;
      if (!failed.older) return session.ask(failed.question);
      // the turn it was asked for, while it's still the conversation shown
      if (failed.older.conversationId !== state.conversationId || !state.turns.some((x) => x.id === failed.older!.turnId)) return false;
      return older(failed.older.conversationId, failed.older.turnId, failed.question);
    },
    stop() {
      const running = state.running;
      if (running) void rpc.call("ai.cancel", { requestId: running.requestId }).catch(() => {});
    },
    async open(conversationId) {
      const mineEra = ++era;
      const mine = { id: conversationId, went: false };
      opening = mine;
      // nothing is asked while it's read: its turns would replace the answer (Astra's review, 3)
      set({ opening: true });
      let saved: Awaited<ReturnType<typeof readConversation>> | undefined;
      try {
        saved = await readConversation(conversationId);
      } catch {
        saved = undefined;
      }
      if (mineEra !== era || disposed) return "left";
      opening = null;
      if (!saved || mine.went) {
        set({ opening: false });
        return mine.went || saved === null ? "gone" : "failed";
      }
      session.stop();
      set({ ...EMPTY, conversationId, turns: saved.turns, sources: saved.sources, older: saved.older });
      return "opened";
    },
    reset() {
      era++;
      opening = null;
      session.stop();
      set({ ...EMPTY });
    },
    async sourceNow(messageId) {
      const fresh = await rpc.call("ai.askSources", { messageIds: [messageId] }).catch(() => null);
      if (fresh) set({ sources: { ...state.sources, ...fresh } });
      return state.sources[messageId];
    },
    history: () => rpc.call("ai.askHistory", scope),
    async remove(conversationId) {
      await rpc.call("ai.askDelete", { conversationId });
      if (state.conversationId === conversationId) session.reset();
    },
    async restore(conversationId) {
      await rpc.call("ai.askRestore", { conversationId });
      set({ gone: state.gone + 1 });
    },
    dispose() {
      session.stop();
      for (const off of offs) off();
      disposed = true;
      listeners.clear();
    },
  };
  return session;
}
