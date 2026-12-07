import type { DevicesState } from "@terno/core";
import { client } from "~/rpc/connection";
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
export const addDevice = () => run(() => client.call("devices.add", {}));
export const cancelPairing = () => run(() => client.call("devices.cancelPairing", {}));
/** resolves once this Mac is added, or why not (the steps meanwhile come as `devices` events) */
export const joinDevices = (code: string) => run(() => client.call("devices.join", { code }));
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
