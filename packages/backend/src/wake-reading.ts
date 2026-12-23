import type { AwayPass, RequestPriority } from "@terno/ai";
import type { MailStore } from "@terno/store";

/** The model calls one wake may make, repairs and second looks included */
export const WAKE_CALLS = 4;
/** What the last wakes couldn't read gets at most this many of a wake's messages, so new mail keeps half the calls */
export const LEFT_FIRST = 2;
/** Ids kept for a later wake (a day at most: `stillNew` lets go of what's older) */
export const LEFT_MAX = 200;

const LEFT_KEY = "notify:left";

/**
 * Plan 540 (2c): the reading one wake may do. Behind other apps the phone calls no model (plan 370 §3), except What
 * matters' reader for the mail this wake brought: these messages, this many calls, until `end`. It goes with each request
 * as its priority, through both places a request waits for the front, so another worker's `dated` request never uses it.
 * `promoted`: iOS's seconds are running, so a request doesn't queue behind other background work, and the call cache is
 * only looked up: a phone about to be suspended never holds a lease the Mac would wait on.
 */
export class WakeReading {
  private readonly stop = new AbortController();
  private readonly ids: Set<number>;
  private left = WAKE_CALLS;

  /** `left`: what earlier wakes couldn't read; already on this phone, so it's read while the mail server answers */
  constructor(left: readonly number[] = []) {
    this.ids = new Set(left.slice(0, LEFT_FIRST));
  }

  /** aborted at the wake's end, or once its calls are spent */
  get signal(): AbortSignal {
    return this.stop.signal;
  }

  get ended(): boolean {
    return this.stop.signal.aborted;
  }

  /** what it may read, in the order it was brought */
  get messages(): ReadonlySet<number> {
    return this.ids;
  }

  add(ids: readonly number[]): void {
    for (const id of ids) this.ids.add(id);
  }

  readonly priority: RequestPriority & { readonly away: AwayPass } = {
    promoted: true,
    onPromote: () => () => {},
    away: {
      open: () => !this.ended,
      take: () => {
        if (this.ended) return false;
        // a request past the last call would wait for the front: the wake's reading is over instead
        if (this.left === 0) this.end();
        else this.left--;
        return !this.ended;
      },
    },
  };

  end(): void {
    this.stop.abort(new DOMException("The wake's reading ended", "AbortError"));
  }
}

/** What no wake read or announced, newest first: the next one starts with it. Ids only. */
export async function readLeft(store: Pick<MailStore, "settings">): Promise<number[]> {
  const kept = await store.settings.get<unknown>(LEFT_KEY, []);
  return Array.isArray(kept) ? kept.filter((id): id is number => Number.isInteger(id)).slice(0, LEFT_MAX) : [];
}

export async function keepLeft(store: Pick<MailStore, "settings">, ids: readonly number[]): Promise<void> {
  const next = ids.slice(0, LEFT_MAX);
  const was = await readLeft(store);
  if (was.length === next.length && was.every((id, i) => id === next[i])) return;
  await store.settings.set(LEFT_KEY, next);
}
