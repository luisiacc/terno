import type { DevicesState } from "@terno/core";
import { create } from "zustand";
import { client } from "~/rpc/connection";
import { openSettings } from "~/lib/settings-place";
import { setApp } from "~/state/app";

/**
 * Plan 320 §3.5, §4.3–4.4: Settings → My Account → Devices, from the windows' side. Every answer is the backend's
 * devices state, applied as the `devices` event applies it; a refusal comes back as what to say (the backend's words,
 * already plain), never thrown, with `stepUp` when a code to the Terno account comes first and the refusal's kind.
 */
export type DevicesRefusal = { ok: false; error: string; stepUp: boolean; kind: string | null };
export type DevicesOutcome = { ok: true } | DevicesRefusal;

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

function refusal(error: unknown): DevicesRefusal {
  const details = (error as { details?: { stepUp?: boolean; share?: string; pairing?: string } } | null)?.details;
  return { ok: false, error: said(error), stepUp: details?.stepUp === true, kind: details?.pairing ?? details?.share ?? null };
}

async function run(work: () => Promise<DevicesState>): Promise<DevicesOutcome> {
  try {
    setApp({ devices: await work() });
    return { ok: true };
  } catch (error) {
    return refusal(error);
  }
}

/** Devices opened: the server's list and a pull while this Mac has a key (nothing for one device) */
export const readDevices = () => run(() => client.call("devices.state", {}));
/** Start over's confirm: the account's devices as the server lists them now, or why not (a code first, unreachable) */
export const listDevicesNow = () => run(() => client.call("devices.list", {}));
export const cancelPairing = () => run(() => client.call("devices.cancelPairing", {}));
/** §4.7 item 5, this Mac joining with a code: resolves once it's added, or why not (the steps meanwhile come as `devices` events) */
export const enterCode = (code: string) => run(() => client.call("devices.enterCode", { code }));
/** §4.7: "Use a code instead", while this Mac waits for its other devices */
export const switchToCode = () => run(() => client.call("devices.useCode", {}));
/** §4.7: "Try again", after this Mac's join ran out */
export const joinAgain = () => run(() => client.call("devices.joinAgain", {}));
/** §4.7 item 5: "Show code here", for the joining device whose code another device shows */
export const showCodeHere = () => run(() => client.call("devices.showCodeHere", {}));
/** §4.7 item 7: "That's not me" on the code prompt: the join ends, and Sign out all other devices is offered */
export async function notMe(): Promise<DevicesOutcome> {
  const done = await run(() => client.call("devices.notMe", {}));
  if (done.ok) useDevicesAsk.setState({ notMe: true });
  return done;
}
/** §4.7 item 7: "{device} was added" dismissed */
export const dismissAdded = (installId: string) => run(() => client.call("devices.dismissAdded", { installId }));

/** the one banner for several added devices, closed: each of their notices goes, one at a time */
export async function dismissAllAdded(installIds: readonly string[]): Promise<DevicesOutcome> {
  let done: DevicesOutcome = { ok: true };
  for (const id of installIds) {
    done = await dismissAdded(id);
    if (!done.ok) return done;
  }
  return done;
}
/** §4.7 items 5 and 7 (the code review, G12): "Terno couldn't confirm" or "The code is showing on {device}" dismissed */
export const dismissNotice = (notice: "suspected" | "codeShownOn") => run(() => client.call("devices.dismissNotice", { notice }));
export const removeDevice = (installId: string, lostOrStolen: boolean) => run(() => client.call("devices.remove", { installId, lostOrStolen }));
export const startOver = () => run(() => client.call("devices.startOver", {}));
export const setDevicesSwitch = (name: "shareAiWork" | "syncSettings", on: boolean) => run(() => client.call("devices.setSwitch", { switch: name, on }));
export const restoreOwnSettings = () => run(() => client.call("devices.restoreOwnSettings", {}));

/** step-up: a code to the Terno account's address (Pro's own send, so its watch fills the field), then the code */
export async function sendStepUpCode(): Promise<{ email: string } | { error: string }> {
  try {
    return await client.call("devices.sendCode", {});
  } catch (error) {
    return { error: said(error) };
  }
}

export async function verifyStepUpCode(code: string): Promise<string | null> {
  const done = await run(() => client.call("devices.verifyCode", { code }));
  return done.ok ? null : done.error;
}

/** §4.3 step 7, after a failed try (step-up): every other session of the account ends; how many, or why not */
export async function signOutOtherDevices(): Promise<{ ok: true; ended: number } | DevicesRefusal> {
  try {
    return { ok: true, ...(await client.call("devices.signOutOthers", {})) };
  } catch (error) {
    return refusal(error);
  }
}

/**
 * §4.7 item 7, what the main window's notices hand to Devices: an act that may need a code to the Terno account first
 * (Not you?'s Remove, with It was lost or stolen chosen; Sign out all other devices) runs where that code is asked, in
 * Settings → My Account → Devices. `notMe`: the code prompt was answered That's not me, so Sign out all other devices is
 * offered until it's done or dismissed (in either place).
 */
export const useDevicesAsk = create<{ ask: { remove: string } | { signOutOthers: true } | { review: true } | null; notMe: boolean }>(() => ({ ask: null, notMe: false }));

/** Not you? on the main window's notice: Devices opens with that device's Remove confirm, It was lost or stolen chosen */
export function askRemove(installId: string): void {
  useDevicesAsk.setState({ ask: { remove: installId } });
  openSettings("account");
}

/** Review on the main window's "N devices were added": Devices opens on its list, where each is marked New */
export function askReview(): void {
  useDevicesAsk.setState({ ask: { review: true } });
  openSettings("account");
}

/** Sign out all other devices, from the main window: run in Devices, where a code to the account can be asked first */
export function askSignOutOthers(): void {
  useDevicesAsk.setState({ ask: { signOutOthers: true } });
  openSettings("account");
}
