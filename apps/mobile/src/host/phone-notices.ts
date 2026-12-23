import type { BackendCoreOptions } from "@terno/backend/portable";
import { AppState } from "react-native";
import { lifecycleNative } from "./lifecycle-native";
import { notedPort } from "./wake-record";
import { noticePort, phoneAttention, pendingOpen, type PhoneAttention } from "./notices";

/**
 * Plan 381 §4: the phone's one attention host (yours gets it in `connect.ts`) and the tap waiting to be opened. Apart from
 * `lifecycle.ts` so the engine's options can take it without the mailbox (which `lifecycle.ts` drives) in a cycle.
 */
const port = lifecycleNative();

export const watchPhone: BackendCoreOptions["watchPhone"] = port?.registerPhone ? (changed) => {
  const listener = port.addListener("phoneToken", changed);
  port.registerPhone();
  return () => listener.remove();
} : undefined;

/** plan 540 stage 3: what other devices' alerts need of this phone */
export const phoneNotices: BackendCoreOptions["phoneNotices"] = port ? noticePort(port) : undefined;

export const notices: PhoneAttention | null = port
  ? phoneAttention(
      {
        // plan 540 stage 0: each post is noted, never what it says
        post: notedPort(port).post,
        remove: (ids) => port.remove(ids),
        delivered: () => port.delivered(),
        setBadge: (count) => port.setBadge(count),
        setCategories: (categories) => port.setCategories(categories),
      },
      { active: () => AppState.currentState === "active", now: Date.now, log: (message, error) => console.warn(message, error) },
    )
  : null;

/** a notification's tap, until yours is on the screen to open it */
export const noticeOpen = pendingOpen();
