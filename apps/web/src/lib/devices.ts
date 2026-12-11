import { devicesAccount, type DevicesOutcome } from "@terno/client/pro";
import { create } from "zustand";
import { client } from "~/rpc/connection";
import { openSettings } from "~/lib/settings-place";
import { setApp } from "~/state/app";

/**
 * Plan 320 §3.5, §4.3–4.4: Settings → My Account → Devices, from the windows' side. Every answer is the backend's
 * devices state, applied as the `devices` event applies it; a refusal comes back as what to say (the backend's words,
 * already plain), never thrown, with `stepUp` when a code to the Terno account comes first and the refusal's kind.
 */
export type { DevicesOutcome, DevicesRefusal } from "@terno/client/pro";

/** Plan 380: the calls every host shares (`@terno/client/pro`), applied as the `devices` event applies them */
const devices = devicesAccount(client, (state) => setApp({ devices: state }));

/** Devices opened: the server's list and a pull while this Mac has a key (nothing for one device) */
export const readDevices = devices.read;
/** Start over's confirm: the account's devices as the server lists them now, or why not (a code first, unreachable) */
export const listDevicesNow = devices.listNow;
export const cancelPairing = devices.cancelPairing;
/** §4.7 item 5, this Mac joining with a code: resolves once it's added, or why not (the steps meanwhile come as `devices` events) */
export const enterCode = devices.enterCode;
/** §4.7: "Use a code instead", while this Mac waits for its other devices */
export const switchToCode = devices.switchToCode;
/** §4.7: "Try again", after this Mac's join ran out */
export const joinAgain = devices.joinAgain;
/** §4.7 item 5: "Show code here", for the joining device whose code another device shows */
export const showCodeHere = devices.showCodeHere;
/** §4.7 item 7: "That's not me" on the code prompt: the join ends, and Sign out all other devices is offered */
export async function notMe(): Promise<DevicesOutcome> {
  const done = await devices.notMe();
  if (done.ok) useDevicesAsk.setState({ notMe: true });
  return done;
}
/** §4.7 item 7: "{device} was added" dismissed */
export const dismissAdded = devices.dismissAdded;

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
export const dismissNotice = devices.dismissNotice;
export const removeDevice = devices.remove;
export const startOver = devices.startOver;
export const setDevicesSwitch = devices.setSwitch;
export const restoreOwnSettings = devices.restoreOwnSettings;

/** step-up: a code to the Terno account's address (Pro's own send, so its watch fills the field), then the code */
export const sendStepUpCode = devices.sendStepUpCode;
export const verifyStepUpCode = devices.verifyStepUpCode;

/** §4.3 step 7, after a failed try (step-up): every other session of the account ends; how many, or why not */
export const signOutOtherDevices = devices.signOutOthers;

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
