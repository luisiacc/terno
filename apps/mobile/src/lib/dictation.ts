import { validRecipients } from "@terno/client/draft-fields";
import type { SpeechEvents, SpeechSubscription, TernoSpeechNative } from "../../modules/terno-speech";

/**
 * Plan 462 §3: one composer's dictation, framework-free over the speech module (`modules/terno-speech`).
 *
 * - `start` asks for the microphone and speech at the first use, then listens. What's being heard is `ghost` (the
 *   phrase's whole text as the recognizer revises it), never in the draft; each finished phrase goes to `commit` once,
 *   as the recognizer gave it (spacing and the caret are the composer's).
 * - `stop` finishes gracefully: the recognizer gives the phrase in progress as its final, then ends; a final that doesn't
 *   come within `FINISH_MS` is the ghost (Codex's code review, 4). `settle` waits for that (Send). `flush` keeps what was
 *   heard at once, the ghost as a phrase, for a close that can't wait. `cancel` drops the ghost; `end` is the composer
 *   going away.
 * - Events from another session (an earlier one, another composer's) are dropped, and so is a phrase given twice.
 * - Nothing is subscribed while idle.
 */
export type DictationPhase = "idle" | "asking" | "listening" | "finishing" | "unavailable" | "denied" | "failed";

/** Allow the native 2.5 s final deadline and delivery of the result before falling back to the partial. */
export const FINISH_MS = 2750;

/** Plan 494: a few spellings for the on-device recognizer. Skip an unusually large To field at the mic tap. */
export function dictationNames(to: string): string[] {
  if (to.length > 4096) return [];
  const names = new Map<string, string>();
  for (const { name } of validRecipients(to)) {
    if (!name || name.length > 48 || !/^\p{L}[\p{L}\p{M} ’'-]*$/u.test(name)) continue;
    const key = name.toLowerCase();
    if (!names.has(key)) names.set(key, name);
    if (names.size === 12) break;
  }
  return [...names.values()];
}

export interface DictationState {
  phase: DictationPhase;
  /** what's being heard, not yet a phrase; "" when nothing is */
  ghost: string;
  /** the voice's loudness while listening, 0…1 */
  level: number;
  /** why it's "failed" (the module's code: "busy", "audio", "recognizer", …); the composer words it */
  code: string | null;
}

/** what the session listens to: the module itself, or a stand-in in tests */
export interface DictationEvents {
  addListener<E extends keyof SpeechEvents>(event: E, listener: SpeechEvents[E]): SpeechSubscription;
}

export interface DictationOptions {
  /** the BCP-47 tag to listen in, read at each start (the app's language) */
  locale: () => string;
  /** a finished phrase, as heard */
  commit: (text: string) => void;
  events?: DictationEvents;
}

const IDLE: DictationState = { phase: "idle", ghost: "", level: 0, code: null };

/** shared by every composer: the module is one, so a session number is never reused */
const sessions = { next: 1 };

export class DictationSession {
  private s: DictationState = IDLE;
  private readonly listeners = new Set<() => void>();
  private subscriptions: SpeechSubscription[] = [];
  /** the listening session's number, or 0 */
  private session = 0;
  /** the last phrase committed in it */
  private phrase = 0;
  /** bumped by anything that ends a start in progress (stop while asking, end) */
  private attempt = 0;
  private ended = false;
  private finishTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly native: TernoSpeechNative | null,
    private readonly o: DictationOptions,
  ) {}

  /** whether to show the mic at all: the module is there and recognizes this language on the device */
  static async offered(native: TernoSpeechNative | null, locale: string): Promise<boolean> {
    if (!native) return false;
    try {
      return await native.available(locale);
    } catch {
      return false;
    }
  }

  get state(): DictationState {
    return this.s;
  }

  get listening(): boolean {
    return this.s.phase === "listening";
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(names: string[] = []): Promise<void> {
    if (this.ended || this.s.phase === "asking" || this.s.phase === "listening") return;
    const native = this.native;
    if (!native) return this.set({ ...IDLE, phase: "unavailable" });
    const attempt = ++this.attempt;
    const stale = () => this.ended || attempt !== this.attempt;
    let permission;
    try {
      permission = await native.permission();
      if (stale()) return;
      if (permission === "undetermined") {
        this.set({ ...IDLE, phase: "asking" });
        permission = await native.request();
      }
    } catch {
      if (!stale()) this.set({ ...IDLE, phase: "failed", code: "permission" });
      return;
    }
    if (stale()) return;
    if (permission !== "granted") return this.set({ ...IDLE, phase: "denied" });

    const session = sessions.next++;
    this.session = session;
    this.phrase = 0;
    this.listen(session);
    this.set({ ...IDLE, phase: "listening" });
    try {
      await native.start(session, this.o.locale(), names);
    } catch (e) {
      if (this.session !== session) return;
      this.unlisten();
      this.session = 0;
      const code = (e as { code?: unknown } | null)?.code;
      // stopped while the language was checked (Android): nothing was heard, and nothing went wrong (Codex's round 2, 7)
      if (code === "cancelled") {
        this.close();
        return this.set(IDLE);
      }
      if (code === "unavailable") this.set({ ...IDLE, phase: "unavailable" });
      else if (code === "denied") this.set({ ...IDLE, phase: "denied" });
      else this.set({ ...IDLE, phase: "failed", code: typeof code === "string" ? code : "failed" });
    }
  }

  /** Done: the recognizer finishes the phrase in progress and ends; what was heard goes in */
  stop(): void {
    if (this.s.phase === "asking") return this.drop();
    if (this.s.phase !== "listening") return;
    this.set({ ...this.s, phase: "finishing", level: 0 });
    this.native?.stop();
    const session = this.session;
    this.finishTimer = setTimeout(() => {
      this.finishTimer = null;
      if (this.session === session && this.s.phase === "finishing") this.flush();
    }, FINISH_MS);
  }

  /** Send: stopped gracefully, resolved once every word heard is in (at most `FINISH_MS`) */
  settle(): Promise<void> {
    this.stop();
    if (this.s.phase !== "finishing") return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /** a close that can't wait (a pull down, Back, the background): what was heard goes in now, the ghost as a phrase */
  flush(): void {
    const ghost = this.s.phase === "listening" || this.s.phase === "finishing" ? this.s.ghost : "";
    this.drop();
    this.keep(ghost);
  }

  /** drop the ghost and end now */
  cancel(): void {
    this.drop();
  }

  /** the composer is gone */
  end(): void {
    this.cancel();
    this.ended = true;
    this.listeners.clear();
  }

  /** a start still checking or asking never listens; listening ends */
  private drop(): void {
    this.close();
    if (this.s.phase === "asking" || this.s.phase === "listening" || this.s.phase === "finishing") this.set(IDLE);
  }

  /** the native session ends without a final, nothing of it is heard any more, and a start in progress goes */
  private close(): void {
    if (this.finishTimer) clearTimeout(this.finishTimer);
    this.finishTimer = null;
    this.attempt++;
    if (this.session) this.native?.cancel();
    this.unlisten();
    this.session = 0;
  }

  private keep(text: string): void {
    if (text.trim()) this.o.commit(text);
  }

  private listen(session: number): void {
    const events: DictationEvents | null = this.o.events ?? this.native;
    if (!events) return;
    const mine = (e: { session: number }) => e.session === session && this.session === session;
    this.subscriptions = [
      events.addListener("partial", (e) => {
        if (!mine(e) || e.phrase <= this.phrase || e.text === this.s.ghost) return;
        this.set({ ...this.s, ghost: e.text });
      }),
      events.addListener("final", (e) => {
        if (!mine(e) || e.phrase <= this.phrase) return;
        this.phrase = e.phrase;
        if (this.s.ghost) this.set({ ...this.s, ghost: "" });
        this.keep(e.text);
      }),
      events.addListener("level", (e) => {
        if (!mine(e) || this.s.phase !== "listening") return;
        const level = Math.min(1, Math.max(0, e.level));
        if (level !== this.s.level) this.set({ ...this.s, level });
      }),
      events.addListener("error", (e) => {
        if (mine(e)) this.set({ ...this.s, code: e.code });
      }),
      events.addListener("end", (e) => {
        if (!mine(e)) return;
        // what was heard stays, whatever ended it
        const { ghost, code } = this.s;
        if (this.finishTimer) clearTimeout(this.finishTimer);
        this.finishTimer = null;
        this.unlisten();
        this.session = 0;
        this.keep(ghost);
        this.set(e.reason === "error" ? { ...IDLE, phase: "failed", code: code ?? "failed" } : IDLE);
      }),
    ];
  }

  private unlisten(): void {
    for (const s of this.subscriptions) s.remove();
    this.subscriptions = [];
  }

  private set(next: DictationState): void {
    if (next === this.s) return;
    this.s = next;
    for (const l of this.listeners) l();
    // a settle waiting on the last words: they're in
    if (next.phase !== "finishing" && next.phase !== "listening") for (const resolve of this.waiting.splice(0)) resolve();
  }
}

/** the composer's spacing (§3): a heard phrase's words where they'll go: a space before them unless at a line's start or after one */
export function spaced(text: string, at: number, heard: string): string {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^\s/.test(after) ? " " : "";
  return `${lead}${heard.trim()}${trail}`;
}
