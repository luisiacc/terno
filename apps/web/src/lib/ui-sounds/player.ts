/**
 * Plan 444: the interface sounds through Web Audio. An element per click would lag tens of ms and couldn't overlap fast
 * clicks; a buffer source starts in the frame it's asked for. Nothing exists while the setting is off. On (at launch
 * or when switched), one context, one gain at the owner's 10 %, and the three files decoded at once (a cold click or a
 * right-click, which opens on the press, never waits on a fetch: Codex critique #6). The context rests (suspends) a few
 * seconds after it last woke, so the audio device and Chromium's render thread idle; a press or a click wakes it, and
 * a sound started while it wakes plays as it does. Never awaited, never thrown: a sound is a nicety.
 */
import buttonUrl from "~/assets/ui-sounds/button.wav?no-inline";
import clickUrl from "~/assets/ui-sounds/click.wav?no-inline";
import menuUrl from "~/assets/ui-sounds/menu.wav?no-inline";

export type UiSound = "click" | "menu" | "button";

/** the owner's pick: 10 % of the level-matched files */
export const VOLUME = 0.1;
/** after it last woke (a press, a click, a sound), the context suspends */
export const REST_MS = 5000;
/** a sound asked for while the files still decode (right after turning on) plays if they land this soon after */
const LATE_MS = 250;
// fetched, never inlined (`?no-inline`): the desktop's CSP allows `connect-src 'self'`, not data: URLs
const URLS: Record<UiSound, string> = { click: clickUrl, menu: menuUrl, button: buttonUrl };

type State = {
  ctx: AudioContext | null;
  gain: GainNode | null;
  buffers: Partial<Record<UiSound, AudioBuffer>>;
  rest: ReturnType<typeof setTimeout> | null;
  /** at most one, kept briefly (code review #8) */
  pending: { kind: UiSound; at: number } | null;
};
const state: State = { ctx: null, gain: null, buffers: {}, rest: null, pending: null };

async function load(ctx: AudioContext): Promise<void> {
  await Promise.all(
    (Object.keys(URLS) as UiSound[]).map(async (kind) => {
      const res = await fetch(URLS[kind]);
      const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
      if (state.ctx === ctx) state.buffers[kind] = buffer;
    }),
  );
}

/** rest a few seconds after the last wake (Codex critique #8: a press that made no sound woke it too) */
function restLater(): void {
  if (state.rest) clearTimeout(state.rest);
  state.rest = setTimeout(() => {
    state.rest = null;
    void state.ctx?.suspend().catch(() => {});
  }, REST_MS);
}

/** the setting is on: make the context and decode the files, then let it rest until a press */
export function openUiSounds(): void {
  try {
    if (state.ctx || typeof AudioContext === "undefined") return;
    const ctx = new AudioContext({ latencyHint: "interactive" });
    const gain = ctx.createGain();
    gain.gain.value = VOLUME;
    gain.connect(ctx.destination);
    Object.assign(state, { ctx, gain, buffers: {} });
    void load(ctx)
      .then(() => {
        const asked = state.pending;
        state.pending = null;
        if (state.ctx === ctx && asked && performance.now() - asked.at <= LATE_MS) start(asked.kind);
      })
      .catch(() => {});
    restLater();
  } catch {
    // (no audio here: clicks go on silently)
  }
}

/** in a press, before its click (and in the click, for Safari's touch, which grants a gesture only on release) */
export function wakeUiSounds(): void {
  const ctx = state.ctx;
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  restLater();
}

function start(kind: UiSound): void {
  try {
    const { ctx, gain } = state;
    const buffer = state.buffers[kind];
    if (!ctx || !gain || !buffer) return;
    wakeUiSounds();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start();
  } catch {
    // (as above)
  }
}

export function playUiSound(kind: UiSound): void {
  if (!state.ctx) return;
  if (state.buffers[kind]) return start(kind);
  state.pending = { kind, at: performance.now() };
}

/** the setting went off: the context closes and everything is let go */
export function closeUiSounds(): void {
  if (state.rest) clearTimeout(state.rest);
  const ctx = state.ctx;
  Object.assign(state, { ctx: null, gain: null, buffers: {}, rest: null, pending: null });
  void ctx?.close().catch(() => {});
}
