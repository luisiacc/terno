import type { SpacesSnapshot } from "@terno/core";
import type { AppSettings, Bootstrap, Events, ParamsOf } from "@terno/core/rpc";

/** a settings change as `settings.update` takes it; shown over what's confirmed key by key (a nested setting whole) */
export type SettingsChange = ParamsOf<"settings.update">;
import type { RpcLike } from "./rpc";

/**
 * Plan 397 (Neon's review, 9): what every screen reads of the app (accounts, categories, folders, counts, settings,
 * signatures, the plan), asked once and kept current from the backend's own events, for any host. An event that comes
 * while an ask is on its way is kept and laid over its answer, which is published at once (never held back), and asked
 * once more in case the answer was read before the event's change. A failed first ask is tried again a few times, then
 * said (`failed`), and `retry` asks again. A host's own settings change (`changeSettings`) shows at once: what's shown is
 * the settings the backend confirmed with every change still on its way laid over them in order, so an earlier answer
 * never undoes a later change, and a refused one leaves exactly what's confirmed (Astra's step 6 review, 1 and 2).
 */

const PATCHED = ["accounts", "categories", "folders", "counts", "settings", "signatures", "plan", "owner"] as const satisfies readonly (keyof Bootstrap & keyof Events)[];
export type Patched = (typeof PATCHED)[number];

/** first-ask retries, and the wait before each */
const RETRY_MS = [1000, 3000, 9000];

export interface LiveBootstrap {
  /** saves a settings change, shown at once; false (and gone) when it wasn't saved */
  changeSettings(patch: SettingsChange): Promise<boolean>;
  /** an answer that carries what an event would (the plan a code brings), laid in as the event would be */
  take<K extends Patched>(key: K, value: Bootstrap[K]): void;
  /** plan 382 (Neon's review, 6): a `spaces.edit` answer's snapshot, laid in as the `spaces` event would be */
  takeSpaces(snapshot: SpacesSnapshot): void;
  /** ask again after a failure was said */
  retry(): void;
  stop(): void;
}

/** Plan 487: once per mailbox as it becomes available to the open app. Never delay a mail pass or a composer. */
export function discoverSenders(rpc: RpcLike) {
  const asked = new Set<number>();
  return (accounts: Bootstrap["accounts"], demo: boolean) => {
    if (demo || !accounts) return;
    for (const id of asked) if (!accounts.some((a) => a.id === id)) asked.delete(id);
    for (const a of accounts) {
      if (a.kind !== "gmail") continue;
      if (a.syncState?.authRequired) {
        asked.delete(a.id);
        continue;
      }
      if (asked.has(a.id) || a.syncState?.status !== "idle") continue;
      asked.add(a.id);
      // Keep the offline choices after a failed read. Settings offers an explicit retry.
      void rpc.call("accounts.refreshSendAs", { id: a.id }).catch(() => {});
    }
  };
}

export function liveBootstrap(rpc: RpcLike, push: (boot: Bootstrap) => void, failed: (error: string) => void = () => {}, wait: (ms: number, then: () => void) => () => void = defaultWait): LiveBootstrap {
  let boot: Bootstrap | null = null;
  const discover = discoverSenders(rpc);
  let live = true;
  let asking = false;
  /** events heard while an ask was on its way, the latest of each */
  let heard: Partial<Pick<Bootstrap, Patched>> = {};
  /** an ask whose answer was overtaken by events gets one more, never a chain */
  let checked = false;
  let failures = 0;
  let cancelWait: (() => void) | null = null;

  /** settings changes on their way, in the order made */
  const pending = new Map<number, SettingsChange>();
  let nextChange = 0;
  /** Terno AI's settings heard while an ask was on its way, unless a whole `settings` came after them */
  let heardAi: AppSettings["ai"] | null = null;
  /**
   * Plan 382 (Neon's review, 6): the newest spaces heard, by revision. Spaces change only through `spaces.edit`, announced
   * as `spaces`; a settings answer or event may carry an older list, so this one is laid over every settings shown.
   */
  let spaces: SpacesSnapshot | null = null;
  const withSpaces = (settings: AppSettings): AppSettings => (spaces ? { ...settings, spaces: spaces.spaces } : settings);
  const shown = (b: Bootstrap): Bootstrap => ({ ...b, settings: withSpaces(pending.size ? [...pending.values()].reduce<AppSettings>(layered, b.settings) : b.settings) });
  const publish = () => boot && live && push(shown(boot));
  /** confirmed settings: the backend's answer or event */
  const confirm = (settings: AppSettings) => {
    if (asking) heard = { ...heard, settings };
    if (boot) boot = { ...boot, settings };
  };
  const ask = () => {
    asking = true;
    heard = {};
    heardAi = null;
    rpc.call("app.bootstrap", {}).then(
      (answer) => {
        if (!live) return;
        asking = false;
        failures = 0;
        const late = heard;
        const lateAi = heardAi;
        heard = {};
        heardAi = null;
        boot = { ...answer, ...late };
        if (lateAi) boot = { ...boot, settings: { ...boot.settings, ai: lateAi } };
        publish();
        discover(boot.accounts, boot.demo);
        if ((Object.keys(late).length || lateAi) && !checked) {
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
  const hear = (key: Patched, value: unknown) => {
    if (!live) return;
    if (asking) heard = { ...heard, [key]: value };
    // a whole settings holds Terno AI's as they are now
    if (key === "settings") heardAi = null;
    if (!boot) return;
    boot = { ...boot, [key]: value };
    publish();
    if (key === "accounts") discover(boot.accounts, boot.demo);
  };
  const offs = PATCHED.map((key) => rpc.on(key, (value: unknown) => hear(key, value)));
  const takeSpaces = (snapshot: SpacesSnapshot) => {
    if (!live || (spaces && snapshot.revision <= spaces.revision)) return;
    spaces = snapshot;
    publish();
  };
  offs.push(rpc.on("spaces", takeSpaces));
  // plan 380 (Neon's review, 2): Pro starting, Terno AI's yes, a pause or an end come as Terno AI's settings alone
  offs.push(
    rpc.on("aiSettings", ({ ai }) => {
      if (!live) return;
      if (asking) heardAi = ai;
      if (!boot) return;
      boot = { ...boot, settings: { ...boot.settings, ai } };
      publish();
    }),
  );
  ask();
  return {
    changeSettings(patch) {
      const id = nextChange++;
      pending.set(id, patch);
      publish();
      return rpc.call("settings.update", patch).then(
        (settings) => {
          pending.delete(id);
          if (live) confirm(settings);
          publish();
          return true;
        },
        () => {
          pending.delete(id);
          publish();
          return false;
        },
      );
    },
    take: (key, value) => hear(key, value),
    takeSpaces,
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

/**
 * A settings change laid over what's shown: a group `settings.update` takes in part (`summaries`, `followups` …) keeps the
 * rest of its fields (Neon's plan 380 review, 2); anything else, a map the backend replaces whole included, is replaced
 * (Astra's plan 380 review, 12)
 */
function layered(base: AppSettings, patch: SettingsChange): AppSettings {
  const next: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const was = next[key];
    next[key] = PARTIAL_GROUPS.has(key) && isGroup(was) && isGroup(value) ? { ...was, ...value } : value;
  }
  return next as unknown as AppSettings;
}

/** the settings groups whose update is partial (contract.ts's settingsPatch) */
const PARTIAL_GROUPS: ReadonlySet<string> = new Set(["ai", "agents", "summaries", "ask", "replies", "today", "followups", "dated"]);

const isGroup = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function defaultWait(ms: number, then: () => void): () => void {
  const timer = setTimeout(then, ms);
  return () => clearTimeout(timer);
}
