import { PEOPLE_PINNED_MAX, personKey, type PeoplePinEdit, type PersonPin } from "@terno/core";
import { pinKeys } from "@terno/client/people";
import { t } from "@terno/i18n";
import { client } from "~/rpc/connection";
import { getApp, setApp, useApp, type AppState } from "~/state/app";
import { usePeople } from "~/state/people";
import { morph } from "./morph";
import { registerUndo, snack } from "./snack";

/**
 * Plan 456: the people pinned to People's top (`peoplePinned`, synced between the user's devices), one person pinned or not
 * at a time (`people.pin`, an atomic edit in the backend: a pin made meanwhile elsewhere stays). A change shows at once
 * (moved in one morph); while one is on its way the settings' own copy (an event, an older answer) never puts an earlier
 * state back.
 */

const NONE: readonly PersonPin[] = [];

/** the pins as they are now, ahead of what's drawn (a morph draws late: a second toggle reads this, never the drawn) */
let current: readonly PersonPin[] = NONE;
/** edits on their way (their answers come in order: one connection, one queue in the backend) */
let inFlight = 0;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const same = (a: readonly PersonPin[], b: readonly PersonPin[]) => a.length === b.length && a.every((p, i) => p.email === b[i]!.email && p.name === b[i]!.name);

/**
 * What People does once the pins the backend holds have changed (set by `lib/people`: its list read again, so a pinned
 * person's row has what's open with them): after an edit has answered, never before it's sent (Codex code review).
 */
export const pinEvents: { settled?: () => void } = {};

/** draws `pins` (moved: the rows glide to their sections) */
function draw(pins: readonly PersonPin[], moved: boolean): void {
  current = pins;
  // (the update reads `current` when it runs: two quick toggles never commit an older one last); a person pinned has no
  // place in Open to be held at, let go in the same change (Codex code review: never a frame back in Everyone)
  const update = () => {
    const { pins: drawn, held } = usePeople.getState();
    if (same(drawn, current)) return;
    usePeople.setState({ pins: current, ...(held && pinKeys(current).includes(held.key) && { held: null }) });
  };
  if (moved) morph(update);
  else update();
}

/** what the settings say, unless an edit is on its way (then what it will say) */
function take(s: AppState): void {
  if (inFlight) return;
  const next = s.settings?.peoplePinned ?? NONE;
  if (same(current, next)) return;
  draw(next, getApp().people);
  pinEvents.settled?.();
}

/** Follows the settings (bootstrap's, another window's or device's change). Returns the unsubscribe. */
export function followPeoplePins(): () => void {
  take(getApp());
  return useApp.subscribe((s, prev) => {
    if (s.settings !== prev.settings) take(s);
  });
}

export const isPersonPinned = (key: string): boolean => pinKeys(current).includes(key);

/** One edit in the backend; the pins it answers become the settings' (the event that follows says the same). */
async function edit(pin: PersonPin, on: boolean, at?: number): Promise<PeoplePinEdit> {
  inFlight++;
  try {
    const r = await client.call("people.pin", { email: pin.email, name: pin.name, on, ...(at !== undefined && { at }) });
    const s = getApp().settings;
    if (s) setApp({ settings: { ...s, peoplePinned: r.pins } });
    return r;
  } finally {
    inFlight--;
    // the last one answered (or refused): what the backend holds is shown, and People reads with it
    take(getApp());
    pinEvents.settled?.();
  }
}

/** Shown now as `on` asks: first in Pinned (or at `at`), or out of it. */
function shown(pin: PersonPin, on: boolean, at = 0): void {
  const key = personKey(pin.email);
  const rest = current.filter((p) => personKey(p.email) !== key);
  draw(on ? [...rest.slice(0, at), pin, ...rest.slice(at)] : rest, getApp().people);
}

/**
 * Pins a person to People's top, or unpins them; a snack with Undo, the inverse edit of that one person (back where they
 * were in Pinned). Past the cap, said, and nothing changes.
 */
export async function togglePersonPin(email: string, name: string): Promise<void> {
  const key = personKey(email);
  const on = !pinKeys(current).includes(key);
  if (on && current.length >= PEOPLE_PINNED_MAX) return void snack.error(t("people.pinsFull", { max: PEOPLE_PINNED_MAX }));
  const pin = { email, name: name === email ? "" : name };
  shown(pin, on);
  let r: PeoplePinEdit;
  try {
    r = await edit(pin, on);
  } catch (error) {
    return void snack.error(t(on ? "pins.failed" : "pins.unpinFailed"), { description: errorText(error) });
  }
  const message = t(on ? "people.pinnedSnack" : "people.unpinnedSnack");
  // already so (another window did it first): nothing of this press to undo (Codex code review)
  if (!r.changed || !r.pin) return void snack.success(message);
  // the record itself goes back, where it was (never this row's spelling of the address, nor its name now)
  const was = r.pin;
  const at = Math.max(0, r.at);
  const undo = registerUndo(async () => {
    shown(was, !on, at);
    // (refused: the snack offers Undo again, and what the backend holds is shown)
    await edit(was, !on, on ? undefined : at);
  });
  snack.success(message, { action: { label: t("common.undo"), name: t(on ? "pins.undoPin" : "pins.undoUnpin"), undo } });
}
