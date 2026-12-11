import type { Bootstrap, Events } from "@terno/core/rpc";
import type { RpcLike } from "./rpc";

/**
 * Plan 377 (Neon's review, 9): what every screen reads of the app (accounts, categories, folders, counts, settings,
 * signatures, the plan), asked once and kept current from the backend's own events, for any host. An event that comes
 * while an ask is on its way is kept and laid over its answer, which is published at once (never held back), and asked
 * once more in case the answer was read before the event's change. A failed first ask is tried again a few times, then
 * said (`failed`), and `retry` asks again. A host's own change (`settings.update`'s answer) is laid on with `apply`.
 */

const PATCHED = ["accounts", "categories", "folders", "counts", "settings", "signatures", "plan", "owner"] as const satisfies readonly (keyof Bootstrap & keyof Events)[];
type Patched = (typeof PATCHED)[number];

/** first-ask retries, and the wait before each */
const RETRY_MS = [1000, 3000, 9000];

export interface LiveBootstrap {
  /** a change this host made and was answered (settings it saved) */
  apply(patch: Partial<Pick<Bootstrap, Patched>>): void;
  /** ask again after a failure was said */
  retry(): void;
  stop(): void;
}

export function liveBootstrap(rpc: RpcLike, push: (boot: Bootstrap) => void, failed: (error: string) => void = () => {}, wait: (ms: number, then: () => void) => () => void = defaultWait): LiveBootstrap {
  let boot: Bootstrap | null = null;
  let live = true;
  let asking = false;
  /** events heard while an ask was on its way, the latest of each */
  let heard: Partial<Pick<Bootstrap, Patched>> = {};
  /** an ask whose answer was overtaken by events gets one more, never a chain */
  let checked = false;
  let failures = 0;
  let cancelWait: (() => void) | null = null;

  const publish = () => boot && live && push(boot);
  const ask = () => {
    asking = true;
    heard = {};
    rpc.call("app.bootstrap", {}).then(
      (answer) => {
        if (!live) return;
        asking = false;
        failures = 0;
        const late = heard;
        heard = {};
        boot = { ...answer, ...late };
        publish();
        if (Object.keys(late).length && !checked) {
          checked = true;
          ask();
        } else checked = false;
      },
      (e: unknown) => {
        if (!live) return;
        asking = false;
        const message = e instanceof Error ? e.message : String(e);
        // with an answer in hand, the events keep it current; without one, try again, then say so
        if (boot) return;
        const delay = RETRY_MS[failures++];
        if (delay === undefined) {
          failures = 0;
          failed(message);
          return;
        }
        cancelWait = wait(delay, () => live && ask());
      },
    );
  };
  const offs = PATCHED.map((key) =>
    rpc.on(key, (value: unknown) => {
      if (!live) return;
      if (asking) heard = { ...heard, [key]: value };
      if (!boot) return;
      boot = { ...boot, [key]: value };
      publish();
    }),
  );
  ask();
  return {
    apply(patch) {
      if (asking) heard = { ...heard, ...patch };
      if (!boot) return;
      boot = { ...boot, ...patch };
      publish();
    },
    retry() {
      if (live && !asking && !boot) ask();
    },
    stop() {
      live = false;
      cancelWait?.();
      for (const off of offs) off();
    },
  };
}

function defaultWait(ms: number, then: () => void): () => void {
  const timer = setTimeout(then, ms);
  return () => clearTimeout(timer);
}
