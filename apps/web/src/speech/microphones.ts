import { create } from "zustand";
import { readStorage, writeStorage } from "~/lib/storage";
import type { Microphone, MicrophoneEvents } from "./microphone";

/**
 * Plan 589: which microphone listens. The one picked is remembered on this device and used whenever it's connected;
 * otherwise the system's own choice listens, and the pick is kept for when it's back.
 */
export interface MicrophoneDevice {
  id: string;
  label: string;
}

/** the system's own choice, whichever it is now */
export const SYSTEM = "system";

interface Microphones {
  devices: readonly MicrophoneDevice[];
  /** the name of the one the system would use */
  system: string | null;
  picked: MicrophoneDevice | null;
  /** what is listening, or listened last */
  active: string;
}

const KEY = "terno:microphone";

function readPicked(): MicrophoneDevice | null {
  try {
    const v = JSON.parse(readStorage(KEY) ?? "null") as Partial<MicrophoneDevice> | null;
    return typeof v?.id === "string" && typeof v.label === "string" ? { id: v.id, label: v.label } : null;
  } catch {
    return null;
  }
}

export const useMicrophones = create<Microphones>(() => ({ devices: [], system: null, picked: readPicked(), active: SYSTEM }));

/** Chromium's own entries for what the system uses, beside the devices themselves */
const PSEUDO = new Set(["", "default", "communications"]);
/** what Chromium adds in brackets: a USB device's numbers, "Built-in" */
const named = (label: string) => label.replace(/\s*\(([0-9a-f]{4}:[0-9a-f]{4}|Built-in)\)$/i, "");

export async function loadMicrophones(): Promise<void> {
  const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => []))?.filter((d) => d.kind === "audioinput") ?? [];
  const real = all.filter((d) => !PSEUDO.has(d.deviceId));
  const pseudo = all.find((d) => d.deviceId === "default");
  const system = pseudo && real.find((d) => d.groupId === pseudo.groupId);
  useMicrophones.setState({ devices: real.map((d) => ({ id: d.deviceId, label: named(d.label) })), system: system ? named(system.label) : null });
}

/** The picked one among those connected: by its id, or by its name if the id changed and only one has it. */
export function connected(picked: MicrophoneDevice | null, devices: readonly MicrophoneDevice[]): MicrophoneDevice | null {
  if (!picked) return null;
  const same = devices.find((d) => d.id === picked.id);
  if (same) return same;
  const alike = devices.filter((d) => d.label !== "" && d.label === picked.label);
  return alike.length === 1 ? alike[0]! : null;
}

type Open = (events: MicrophoneEvents, signal: AbortSignal, device?: string) => Promise<Microphone>;

/** Opens the picked microphone if it's here, else the system's; `only`: that one or none (`SYSTEM`, or a device's id). */
export const openPicked =
  (open: Open): Open =>
  async (events, signal, only) => {
    // the one taking another's place is `listeningOn` once it has
    if (only !== undefined) return open(events, signal, only === SYSTEM ? undefined : only);
    const opened = async (id: string) => {
      // given up while the list was read: nothing opens
      signal.throwIfAborted();
      const microphone = await open(events, signal, id === SYSTEM ? undefined : id);
      listeningOn(id);
      return microphone;
    };
    const { picked } = useMicrophones.getState();
    if (picked) {
      await loadMicrophones();
      const device = connected(picked, useMicrophones.getState().devices);
      if (device) {
        try {
          return await opened(device.id);
        } catch (e) {
          // gone since, or another app holds it: the system's own can still listen
          if (signal.aborted || (e as { name?: unknown } | null)?.name === "NotAllowedError") throw e;
        }
      }
    }
    return opened(SYSTEM);
  };

export const listeningOn = (active: string): void => useMicrophones.setState({ active });

export function rememberMicrophone(picked: MicrophoneDevice | null): void {
  writeStorage(KEY, picked && JSON.stringify(picked));
  useMicrophones.setState({ picked });
}
