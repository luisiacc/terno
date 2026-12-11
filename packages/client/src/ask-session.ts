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
  /** an answer that couldn't be had, in words, with the question to ask again */
  error: { question: string; message: string; kind: AiErrorKind | undefined } | null;
  /** no answer and no failure: stopped before a word came, or a sentence that isn't a question */
  notice: { question: string; text: string } | null;
  older: AskOlderOffer;
  /** some of the mail it read has no text yet */
  incomplete: boolean;
  /** what the last Search older mail found (0: nothing either) */
  olderFound: number | null;
  olderPartial: boolean;
  /** ups when conversations went (deleted, cleared, their account removed): history asks again */
  gone: number;
}

const EMPTY: Omit<AskState, "gone"> = { conversationId: null, turns: [], sources: {}, running: null, error: null, notice: null, older: { kind: "none" }, incomplete: false, olderFound: null, olderPartial: false };

export interface AskSession {
  state(): AskState;
  subscribe(listener: () => void): () => void;
  /** a question, or a follow-up on the conversation shown; false when there's nothing to send or one is running */
  ask(question: string): boolean;
  /** Search older mail for the last question, only ever on the user's press */
  searchOlder(): boolean;
  /** Stop: the backend stops, and the answer settles as stopped */
  stop(): void;
  /** a saved conversation, as it was; false when it's gone (or another was asked for meanwhile) */
  open(conversationId: number): Promise<boolean>;
  /** a new question: nothing shown, what was running stopped */
  reset(): void;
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

export const canAsk = (s: Pick<AskState, "running" | "turns">, question: string): boolean => !s.running && question.trim().length > 0 && question.trim().length <= ASK_QUESTION_MAX && s.turns.length < ASK_TURNS_MAX;

/** "Written with AI from 2 emails": the sources a turn drew on, once each */
export const sourcesOf = (turn: Pick<AskTurn, "sources">): AskSourceRef[] => {
  const seen = new Set<number>();
  return turn.sources.filter((s) => (seen.has(s.messageId) ? false : (seen.add(s.messageId), true)));
};

type Failure = { code?: string; message?: string; details?: { aiErrorKind?: AiErrorKind }; i18n?: { key: string; params?: Readonly<Record<string, string | number>> } };

/** a request's id: the host's crypto (the desktop's, the phone's polyfill) */
const randomId = (): string => (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();

export function createAskSession(rpc: RpcLike, { newId = randomId, timezone = askTimezone }: { newId?: () => string; timezone?: () => string } = {}): AskSession {
  let state: AskState = { ...EMPTY, gone: 0 };
  let disposed = false;
  /** ups with each open and reset: an answer to an older one changes nothing */
  let era = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<AskState>) => {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  const mine = (requestId: string) => state.running?.requestId === requestId;

  const settle = async (call: Promise<AiAskResult>, requestId: string, question: string) => {
    try {
      const r = await call;
      if (!mine(requestId)) return;
      // plan 143's commands aren't on the phone: said, and nothing ran
      if (r.status === "command") return set({ running: null, notice: { question, text: t("mobile.ask.questionsOnly") } });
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
        error: r.status === "failed" ? { question, message: localized(r.error.message, r.error.i18n), kind: r.error.kind } : null,
      });
    } catch (error) {
      const e = error as Failure;
      // the page stopped waiting: the backend stops too, or asking again would answer it twice (the desktop's, plan 369)
      if (e.code === "TIMEOUT") void rpc.call("ai.cancel", { requestId }).catch(() => {});
      if (!mine(requestId)) return;
      const kind = e.details?.aiErrorKind;
      if (e.code === "CANCELLED" || kind === "cancelled") return set({ running: null, notice: { question, text: t("mobile.ask.stoppedEarly") } });
      set({ running: null, error: { question, message: localized(e.message ?? "", e.i18n) || t("mobile.ask.failed"), kind } });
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
      if (went) {
        era++;
        if (state.running) void rpc.call("ai.cancel", { requestId: state.running.requestId }).catch(() => {});
      }
      set({ ...(went ? EMPTY : {}), gone: state.gone + 1 });
    }),
  ];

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
      void settle(rpc.call("ai.ask", { requestId, question: text, ...(state.conversationId !== null ? { conversationId: state.conversationId } : {}), timezone: timezone() }), requestId, text);
      return true;
    },
    searchOlder() {
      const turn = state.turns.at(-1);
      if (disposed || !turn || state.conversationId === null || state.running) return false;
      const conversationId = state.conversationId;
      const requestId = start(turn.question, true);
      void settle(rpc.call("ai.askOlder", { requestId, conversationId, turnId: turn.id, timezone: timezone() }), requestId, turn.question);
      return true;
    },
    stop() {
      const running = state.running;
      if (running) void rpc.call("ai.cancel", { requestId: running.requestId }).catch(() => {});
    },
    async open(conversationId) {
      const mineEra = ++era;
      session.stop();
      set({ ...EMPTY, conversationId });
      const saved = await rpc.call("ai.askConversation", { conversationId }).catch(() => null);
      if (mineEra !== era || disposed) return false;
      if (!saved) {
        set({ ...EMPTY });
        return false;
      }
      set({ ...EMPTY, conversationId, turns: saved.turns, sources: saved.sources, older: saved.older });
      return true;
    },
    reset() {
      era++;
      session.stop();
      set({ ...EMPTY });
    },
    history: () => rpc.call("ai.askHistory", {}),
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
