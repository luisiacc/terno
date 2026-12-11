import { AppState } from "react-native";
import { lifecycleNative } from "./lifecycle-native";
import { phoneAttention, pendingOpen, type PhoneAttention } from "./notices";

/**
 * Plan 381 §4: the phone's one attention host (yours gets it in `connect.ts`) and the tap waiting to be opened. Apart from
 * `lifecycle.ts` so the engine's options can take it without the mailbox (which `lifecycle.ts` drives) in a cycle.
 */
const port = lifecycleNative();

export const notices: PhoneAttention | null = port
  ? phoneAttention(port, { active: () => AppState.currentState === "active", now: Date.now, log: (message, error) => console.warn(message, error) })
  : null;

/** a notification's tap, until yours is on the screen to open it */
export const noticeOpen = pendingOpen();
