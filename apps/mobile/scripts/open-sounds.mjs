// Plan 437 §14: the sounds for opening an email, five wooden keys, made here by synthesis (nothing to license; the recipe
// is the source). The owner asked for wooden keys like the going-back Wood, 70 ms or less (2026-12-13: Felt was
// "annoying"), and picked Hollow. The key is plan 444's (apps/web/scripts/ui-sounds.mjs), with its shape as parameters.
// Set by RMS over the sounding part (finish), which puts them at the going-back Wood's level measured over the whole file
// (-22 dB; Hollow -23.4, a little softer, as the owner heard and chose it); peaks under -3 dBFS. WAV, not AAC: no
// encoder delay before a sound meant to land with its screen. Seeded, so a rerun writes the same bytes.
// Run from apps/mobile: node scripts/open-sounds.mjs. Writes modules/terno-feedback/sounds/open-*.wav (the iOS module
// bundles them; Android imports them). The going-back five come from scripts/ui-sounds.sh.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SR = 44100;

// mulberry32 into Box-Muller
function gaussian(seed) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

/** two one-pole lowpasses in a row: a gentle 12 dB/octave roll-off */
function lowpass(x, fc) {
  const a = Math.exp((-2 * Math.PI * fc) / SR);
  for (let pass = 0; pass < 2; pass++) {
    let s = 0;
    for (let i = 0; i < x.length; i++) x[i] = s = (1 - a) * x[i] + a * s;
  }
  return x;
}

/** a wooden key: its fundamental, damped, a quiet ring after the mute, a wooden partial and a breath of strike */
function key(f, seconds, { decay = 95, ring = 0.12, partial = 0.1, ratio = 2.76, strike = 0.05, attack = 0.0015, lp = 2000, seed = 1 } = {}) {
  const n = Math.round(SR * seconds);
  const y = new Float64Array(n);
  const noise = Float64Array.from({ length: n }, gaussian(seed));
  const lo = lowpass(Float64Array.from(noise), 500);
  const hi = lowpass(noise, 1500);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const phase = 2 * Math.PI * f * t;
    const body = Math.exp(-t * decay) + ring * Math.exp(-t * decay * 0.35);
    const tone = Math.sin(phase) * body + partial * Math.sin(ratio * phase) * Math.exp(-t * decay * 2.2);
    y[i] = tone * Math.min(1, t / attack) + (hi[i] - lo[i]) * Math.exp(-t * 400) * strike;
  }
  return lowpass(y, lp);
}

/** keys laid at their start times (s) and gains */
function together(parts, seconds) {
  const out = new Float64Array(Math.round(SR * seconds));
  for (const [x, at, gain] of parts) {
    const k = Math.round(SR * at);
    for (let i = 0; i < x.length && k + i < out.length; i++) out[k + i] += x[i] * gain;
  }
  return out;
}

/** cut to length with a cos² fade, set to an RMS level (over the sounding part), peaks under −3 dBFS */
function finish(y, seconds, fade, rmsDb) {
  const n = Math.round(SR * seconds);
  const out = y.slice(0, n);
  const f = Math.round(SR * fade);
  for (let i = 0; i < f; i++) out[n - f + i] *= Math.cos(((Math.PI / 2) * i) / (f - 1)) ** 2;
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  let sum = 0;
  let count = 0;
  for (const v of out) {
    if (Math.abs(v) <= peak * 0.01) continue;
    sum += v * v;
    count++;
  }
  let gain = 10 ** (rmsDb / 20) / Math.sqrt(sum / count);
  gain = Math.min(gain, 10 ** (-3 / 20) / peak);
  return out.map((v) => v * gain);
}

function wav(samples) {
  const data = samples.length * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}

const SOUNDS = {
  // one muted key, G5, a touch brighter than the desktop's click (55 ms)
  tap: finish(key(783.99, 0.08, { decay: 120, seed: 1 }), 0.055, 0.02, -21),
  // two keys a fourth apart, D5 then G5, 20 ms between (65 ms)
  rise: finish(
    together(
      [
        [key(587.33, 0.08, { decay: 150, seed: 2 }), 0, 0.7],
        [key(783.99, 0.06, { decay: 120, seed: 3 }), 0.02, 1],
      ],
      0.09,
    ),
    0.065,
    0.022,
    -21,
  ),
  // one low key with more body, C5, a little longer ring, darker (70 ms)
  warm: finish(key(523.25, 0.09, { decay: 85, ring: 0.16, lp: 1600, seed: 4 }), 0.07, 0.025, -21),
  // a small woodblock, A5, its hollow partial up front, the shortest (50 ms): the default
  hollow: finish(key(880, 0.07, { decay: 140, partial: 0.32, ratio: 2.4, strike: 0.08, lp: 2600, seed: 5 }), 0.05, 0.018, -22),
  // a key pressed through felt, E5, a soft attack, no strike, a low cut (65 ms)
  pad: finish(key(659.25, 0.09, { decay: 100, attack: 0.004, strike: 0, partial: 0.06, lp: 1200, seed: 6 }), 0.065, 0.025, -21),
};

const out = join(import.meta.dirname, "../modules/terno-feedback/sounds");
mkdirSync(out, { recursive: true });
for (const [name, samples] of Object.entries(SOUNDS)) {
  writeFileSync(join(out, `open-${name}.wav`), wav(samples));
  console.log(`wrote modules/terno-feedback/sounds/open-${name}.wav (${Math.round((samples.length / SR) * 1000)} ms)`);
}
