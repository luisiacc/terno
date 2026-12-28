import { requireOptionalNativeModule, type EventSubscription } from "expo";

/**
 * Plan 381 §1: the `terno-lifecycle` module as JS sees it: iOS's app refresh and local notifications, and nothing of the
 * rules (those are `notices.ts` and `background.ts`, tested under Node against fakes of this port). Null where the
 * module isn't built (Android until its step, Expo Go, tests).
 */
export type Permission = "notDetermined" | "denied" | "granted" | "provisional";

export interface PostedNotice {
  id: string;
  title: string;
  subtitle: string;
  body: string;
  /** iOS groups notifications by it: one conversation's together */
  thread: string;
  /** "" (no actions), "mail" (Archive, Mark as Read) or "code" (Copy) */
  category: string;
  /** JSON: what a tap or an action needs (`NoticeData`) */
  data: string;
  /** a code's digits, for Copy (done natively, from the notification itself) */
  code?: string;
  /** the code's end, ms since 1970: Copy does nothing after it */
  expiresAt?: number;
  /** plan 475 stage 5: shown at this moment (ms since 1970), not now: a calendar alert handed over as the app leaves */
  at?: number;
  /** no sound and no banner: it replaces one that had them */
  quiet?: boolean;
}

export interface DeliveredNotice {
  id: string;
  thread: string;
  data: string;
}

export interface NoticeCategory {
  id: string;
  actions: { id: string; title: string }[];
}

/** a refresh iOS granted: `refreshDone(id)` ends it (once; an expiry already ended it natively) */
export interface RefreshEvent {
  id: number;
  /** when iOS granted it (ms since 1970): its time counts from here, not from when JS heard of it */
  at: number;
}

/** iOS's expiry of a refresh */
export interface RefreshExpired {
  id: number;
}

/**
 * A tap ("open") or an action ("archive", "markRead", "copy"); `responseDone(key)` lets iOS suspend the app again. An
 * action is kept natively until then (Astra's review, 9): one iOS let go of before JS stored it comes again at the next
 * launch, with the same key.
 */
export interface ResponseEvent {
  key: string;
  id: string;
  action: string;
  data: string;
}

export interface PhonePush {
  id: string;
  at: number;
  kind: "sync" | "mail";
}

/** plan 540 stage 0: iOS's Background App Refresh for Terno, and Low Power Mode (which turns it off for every app) */
export interface BackgroundStatus {
  refresh: "available" | "denied" | "restricted" | "unknown";
  lowPower: boolean;
}

export interface LifecyclePort {
  registerPhone(): void;
  pushDone(id: string, result: "updated" | "idle" | "failed"): void;
  addListener(event: "phoneToken", listener: (e: { token: string; sandbox: boolean }) => void): EventSubscription;
  addListener(event: "phonePush", listener: (e: PhonePush) => void): EventSubscription;
  /** listeners are on: what iOS handed over before JS ran (a cold launch's refresh or tap) comes now */
  ready(): void;
  schedule(seconds: number): Promise<void>;
  cancel(): void;
  refreshDone(id: number, success: boolean): void;
  responseDone(key: string): void;
  permission(): Promise<Permission>;
  requestPermission(): Promise<Permission>;
  /** absent in a build from before plan 540 */
  backgroundStatus?(): Promise<BackgroundStatus>;
  /** plan 540 stage 3: what the notification extension opens alerts with, as JSON; null: nothing stays (absent: an older build) */
  keepNoticeKeys?(json: string | null): Promise<void>;
  /** the ids of the last alerts it showed */
  shownNotices?(): Promise<string[]>;
  setCategories(categories: NoticeCategory[]): void;
  post(notice: PostedNotice): Promise<void>;
  remove(ids: string[]): void;
  delivered(): Promise<DeliveredNotice[]>;
  /** plan 475 stage 5: the ids of notifications waiting for their moment, and taking them away */
  pending(): Promise<string[]>;
  removePending(ids: string[]): void;
  setBadge(count: number): Promise<void>;
  addListener(event: "refresh", listener: (e: RefreshEvent) => void): EventSubscription;
  addListener(event: "refreshExpired", listener: (e: RefreshExpired) => void): EventSubscription;
  addListener(event: "response", listener: (e: ResponseEvent) => void): EventSubscription;
}

let port: LifecyclePort | null | undefined;

/** the module, once; null where it isn't built */
export function lifecycleNative(): LifecyclePort | null {
  if (port === undefined) port = requireOptionalNativeModule<LifecyclePort>("TernoLifecycle");
  return port;
}
