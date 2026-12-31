import { validRecipients } from "./draft-fields";

/**
 * What a session listens to: the phone's native module (apps/mobile/modules/terno-speech), or the desktop's microphone
 * and the model chosen there (plan 587, apps/web/src/speech/source.ts). Always on the device.
 */
export type SpeechPermission = "granted" | "denied" | "undetermined";
export type SpeechStartError = "unavailable" | "denied" | "busy" | "audio";
export type SpeechEndReason = "stopped" | "cancelled" | "silence" | "error";

/**
 * Every event carries the `session` given to `start`. `phrase` counts the phrases of one session from 1: `partial` is
 * the phrase's whole text as revised so far (never a delta), `final` its finished text, at most once per phrase.
 */
export interface SpeechEvents {
  partial: (event: { session: number; phrase: number; text: string }) => void;
  final: (event: { session: number; phrase: number; text: string }) => void;
  /** the voice's loudness, 0…1, at most about 15 a second */
  level: (event: { session: number; level: number }) => void;
  end: (event: { session: number; reason: SpeechEndReason }) => void;
  /** before an `end` with reason "error" */
  error: (event: { session: number; code: string; message: string }) => void;
}

export interface SpeechSubscription {
  remove(): void;
}

export interface SpeechSource {
  /**
   * on-device recognition for this BCP-47 tag is there now: prefer the phone's region in the same language, then the
   * catalog region. Android before 13, or anything it can't tell, is false
   */
  available(locale: string): Promise<boolean>;
  /** the microphone and speech recognition together */
  permission(): Promise<SpeechPermission>;
  /** asks for what's undetermined, then answers as `permission` */
  request(): Promise<SpeechPermission | "cancelled">;
  /** starts listening; rejects with a `code` of SpeechStartError if it can't */
  start(session: number, locale: string, names: string[]): Promise<void>;
  /** finish: the phrase in progress gives its final, then `end` "stopped" */
  stop(): void;
  /** drop: `end` "cancelled" at once, no final */
  cancel(session: number): void;
  addListener<E extends keyof SpeechEvents>(event: E, listener: SpeechEvents[E]): SpeechSubscription;
}

/**
 * Plan 462 §3: one composer's dictation, framework-free over a `SpeechSource`.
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
export type DictationPhase = "idle" | "starting" | "listening" | "finishing" | "unavailable" | "denied" | "failed";

export function activePhase(phase: DictationPhase) {
  return phase === "starting" || phase === "listening" || phase === "finishing" ? phase : null;
}

/** iOS can finish two requests in sequence on Stop during a pause. Each has a 2.5 s grace period. */
export const FINISH_MS = 2 * 2500 + 250;
export const LEVEL_STALE_MS = 800;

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
  /** how long the last words may take after Stop, read then (`FINISH_MS`): a model still loading needs longer (plan 587) */
  finishMs?: () => number;
  events?: DictationEvents;
}

const IDLE: DictationState = { phase: "idle", ghost: "", code: null };

/** shared by every composer: the module is one, so a session number is never reused */
const sessions = { next: 1 };

export class DictationSession {
  private s: DictationState = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly meters = new Set<(level: number) => void>();
  private subscriptions: SpeechSubscription[] = [];
  private pendingLevel: { level: number; at: number } | null = null;
  /** the listening session's number, or 0 */
  private session = 0;
  /** the last phrase committed in it */
  private phrase = 0;
  /** bumped by anything that ends a start in progress (stop while asking, end) */
  private attempt = 0;
  private asking = false;
  private ended = false;
  private finishTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly waiting: ((whole: boolean) => void)[] = [];
  /** the last session ended by itself, its last words in: not cut off, cancelled or failed */
  private whole = false;

  constructor(
    private readonly native: SpeechSource | null,
    private readonly o: DictationOptions,
  ) {}

  /** whether to show the mic at all: the module is there and recognizes this language on the device */
  static async offered(native: SpeechSource | null, locale: string): Promise<boolean> {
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

  get active(): boolean {
    return activePhase(this.s.phase) !== null;
  }

  /** Every sample counts for the waveform, including consecutive zeros. None belongs in the draft snapshot. */
  readonly subscribeLevel = (listener: (level: number) => void): (() => void) => {
    this.meters.add(listener);
    const sample = this.pendingLevel;
    this.pendingLevel = null;
    if (sample && this.s.phase === "listening" && Date.now() - sample.at < LEVEL_STALE_MS) listener(sample.level);
    return () => this.meters.delete(listener);
  };

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(names: string[] = []): Promise<void> {
    if (this.ended || this.active) return;
    const native = this.native;
    if (!native) return this.set({ ...IDLE, phase: "unavailable" });
    const attempt = ++this.attempt;
    const stale = () => this.ended || attempt !== this.attempt;
    this.set({ ...IDLE, phase: "starting" });
    let permission;
    try {
      permission = await native.permission();
      if (stale()) return;
      if (permission === "undetermined") {
        this.asking = true;
        permission = await native.request();
      }
    } catch {
      if (!stale()) this.set({ ...IDLE, phase: "failed", code: "permission" });
      return;
    } finally {
      if (!stale()) this.asking = false;
    }
    if (stale()) return;
    if (permission === "cancelled") return this.set(IDLE);
    if (permission !== "granted") return this.set({ ...IDLE, phase: "denied" });

    const session = sessions.next++;
    this.session = session;
    this.phrase = 0;
    this.listen(session);
    try {
      await native.start(session, this.o.locale(), names);
      if (this.session === session && this.s.phase === "starting") this.set({ ...this.s, phase: "listening" });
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
    if (this.s.phase === "starting") return this.flush();
    if (this.s.phase !== "listening") return;
    this.set({ ...this.s, phase: "finishing" });
    this.native?.stop();
    const session = this.session;
    this.finishTimer = setTimeout(() => {
      this.finishTimer = null;
      if (this.session === session && this.s.phase === "finishing") this.flush();
    }, this.o.finishMs?.() ?? FINISH_MS);
  }

  /**
   * Send: stopped gracefully, resolved once every word heard is in (at most `FINISH_MS`). False when it ended another way
   * (too slow, failed, cancelled): what was heard is kept, but the last words may not be all of them (plan 587's review).
   */
  settle(): Promise<boolean> {
    this.whole = false;
    this.stop();
    if (this.s.phase !== "finishing") return Promise.resolve(true);
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /** The permission dialog makes iOS inactive and pauses Android. Android reports a real Activity stop via request. */
  leave(state: string, os: string): void {
    if (this.asking && (state === "inactive" || os === "android")) return;
    this.flush();
  }

  /** a close that can't wait (a pull down, Back, the background): what was heard goes in now, the ghost as a phrase */
  flush(): void {
    const ghost = this.s.ghost;
    // in before anyone hears it's over: its place goes with that (plan 587's review)
    this.close();
    this.keep(ghost);
    if (this.active) this.set(IDLE);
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
    this.meters.clear();
  }

  /** a start still checking or asking never listens; listening ends */
  private drop(): void {
    this.close();
    if (this.active) this.set(IDLE);
  }

  /** the native session ends without a final, nothing of it is heard any more, and a start in progress goes */
  private close(): void {
    if (this.finishTimer) clearTimeout(this.finishTimer);
    this.finishTimer = null;
    this.attempt++;
    this.asking = false;
    // disowned first: a source that answers `end` inside `cancel` would keep the ghost, and `flush` again (plan 587's review, 5)
    const session = this.session;
    this.unlisten();
    this.session = 0;
    if (session) this.native?.cancel(session);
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
        if (!mine(e) || this.s.phase === "finishing" || !Number.isFinite(e.level)) return;
        const level = Math.min(1, Math.max(0, e.level));
        // Android's first sound can arrive before start resolves or React mounts the meter.
        if (!this.meters.size) this.pendingLevel = { level, at: Date.now() };
        else for (const meter of this.meters) meter(level);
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
        this.whole = e.reason === "stopped" || e.reason === "silence";
        this.set(e.reason === "error" ? { ...IDLE, phase: "failed", code: code ?? "failed" } : IDLE);
      }),
    ];
  }

  private unlisten(): void {
    this.pendingLevel = null;
    for (const s of this.subscriptions) s.remove();
    this.subscriptions = [];
  }

  private set(next: DictationState): void {
    if (next === this.s) return;
    this.s = next;
    for (const l of this.listeners) l();
    // a settle waiting on the last words: they're in
    if (next.phase !== "finishing" && next.phase !== "listening") for (const resolve of this.waiting.splice(0)) resolve(this.whole);
  }
}

/** scripts written without spaces between words (plan 587: the desktop hears them) */
const UNSPACED = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
const NO_GAP_AFTER = new RegExp(`[\\s([{“‘«¿¡、。，！？：；「（${UNSPACED}]$`, "u");
const NO_GAP_BEFORE = new RegExp(`^[\\s.,;:!?)\\]}”’»…、。，！？：；」）${UNSPACED}]`, "u");

/** the composer's spacing (§3): a heard phrase's words where they'll go: a space before them unless at a line's start or after one */
export function spaced(text: string, at: number, heard: string): string {
  const words = heard.trim();
  if (!words) return "";
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before && !NO_GAP_AFTER.test(before) && !NO_GAP_BEFORE.test(words) ? " " : "";
  const trail = after && !NO_GAP_BEFORE.test(after) && !NO_GAP_AFTER.test(words) ? " " : "";
  return `${lead}${words}${trail}`;
}
