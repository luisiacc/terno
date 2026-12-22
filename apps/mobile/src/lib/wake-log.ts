/**
 * Plan 540 stage 0: when iOS last let Terno work in the background and what came of it, for a report the person copies.
 * Times, kinds and results only: never an account, an address, a subject or a token. The newest `WAKES_KEPT`, in this
 * phone's own file.
 */
export const WAKES_KEPT = 20;

/** `refresh`: iOS's own background refresh; `mail` and `sync`: a silent push; `post`: a notification handed to iOS */
export type WakeKind = "refresh" | "mail" | "sync" | "post";
const KINDS: ReadonlySet<string> = new Set<WakeKind>(["refresh", "mail", "sync", "post"]);
/** a result is one short word of ours; anything else in the file isn't shown */
const RESULT = /^[a-z]{1,16}$/;

export interface Wake {
  id: string;
  kind: WakeKind;
  /** ms since 1970 */
  at: number;
  /** null: it never ended (iOS suspended or ended the app first) */
  result: string | null;
  ms: number | null;
}

/** the log as the file has it; what can't be read is left out */
export function wakesOf(text: string | null): Wake[] {
  if (!text) return [];
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  return v
    .flatMap((w): Wake[] => {
      const o = (w ?? {}) as Partial<Record<keyof Wake, unknown>>;
      if (typeof o.id !== "string" || typeof o.kind !== "string" || !KINDS.has(o.kind) || typeof o.at !== "number") return [];
      return [{ id: o.id, kind: o.kind as WakeKind, at: o.at, result: typeof o.result === "string" && RESULT.test(o.result) ? o.result : null, ms: typeof o.ms === "number" ? o.ms : null }];
    })
    .slice(-WAKES_KEPT);
}

/** written as it begins, so one iOS cut short still shows */
export function begun(wakes: readonly Wake[], wake: Pick<Wake, "id" | "kind" | "at">): Wake[] {
  return [...wakes.filter((w) => w.id !== wake.id), { ...wake, result: null, ms: null }].slice(-WAKES_KEPT);
}

/** its first end counts: iOS's expiry, then JS unwinding, is one end */
export function ended(wakes: readonly Wake[], id: string, result: string, now: number): Wake[] {
  return wakes.map((w) => (w.id === id && w.result === null ? { ...w, result, ms: Math.max(0, Math.round(now - w.at)) } : w));
}

const iso = (ms: number) => new Date(ms).toISOString();

export interface WakeFacts {
  now: number;
  app: string;
  os: string;
  permission: string | null;
  background: { refresh: string; lowPower: boolean } | null;
  settings: { notifications: boolean; preview: boolean; fasterChecks: boolean };
  /** the engine's word on push (`sync.details`), and whether Pro and paired devices are here */
  push: { registered: boolean; watching: number; renewAt: number | null } | null;
  pro: boolean;
  devices: string | null;
  /** each mail account's kind and when it was last read, never which */
  accounts: { kind: string; lastSyncAt: number | null }[];
  wakes: readonly Wake[];
}

/** what the person copies: read by us, so in English and in UTC, as the connection's details */
export function wakeDetails(f: WakeFacts): string {
  return JSON.stringify(
    {
      at: iso(f.now),
      app: f.app,
      os: f.os,
      permission: f.permission,
      background: f.background,
      settings: f.settings,
      push: f.push && { ...f.push, renewAt: f.push.renewAt === null ? null : iso(f.push.renewAt) },
      pro: f.pro,
      devices: f.devices,
      accounts: f.accounts.map((a) => ({ kind: a.kind, lastSyncAt: a.lastSyncAt === null ? null : iso(a.lastSyncAt) })),
      wakes: [...f.wakes].reverse().map((w) => ({ at: iso(w.at), kind: w.kind, result: w.result ?? "unfinished", ms: w.ms })),
    },
    null,
    2,
  );
}
