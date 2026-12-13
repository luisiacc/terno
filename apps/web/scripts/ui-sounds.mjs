// Plan 444: the interface sounds (click, menu, button), made here by synthesis (nothing to license; the recipe is the
// source, as plans 398 and 437). The owner's pick of the proposals: Wood keys, "Muted": a wooden key struck and stopped
// by a finger, a faint ring after, lowpassed under 2 kHz. One tap each, every file under 80 ms. The click is the
// highest, shortest and quietest (it's heard most); the button the lowest, with a little more weight. Level-matched
// here; the owner's 10 % volume is the player's gain (lib/ui-sounds/player.ts), so the files keep their resolution.
// WAV, not AAC: no encoder delay before a sound meant to land with its click.
// Run from apps/web: node scripts/ui-sounds.mjs. Writes src/assets/ui-sounds/{click,menu,button}.wav.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SR = 44100;

// seeded, so a rerun writes the same bytes (mulberry32, Box-Muller)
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

/** the key: its fundamental, damped, with a quiet ring after the mute, a wooden partial (2.76×) and a breath of strike */
function key(f, seconds, decay, seed) {
  const n = Math.round(SR * seconds);
  const y = new Float64Array(n);
  const rand = gaussian(seed);
  const noise = Float64Array.from({ length: n }, rand);
  const lo = lowpass(Float64Array.from(noise), 500);
  const hi = lowpass(noise, 1500);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const phase = 2 * Math.PI * f * t;
    const body = Math.exp(-t * decay) + 0.12 * Math.exp(-t * decay * 0.35);
    const tone = Math.sin(phase) * body + 0.1 * Math.sin(2.76 * phase) * Math.exp(-t * decay * 2.2);
    const strike = (hi[i] - lo[i]) * Math.exp(-t * 400) * 0.05;
    y[i] = tone * Math.min(1, t / 0.0015) + strike; // a 1.5 ms attack, so nothing clicks
  }
  return lowpass(y, 2000);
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

const MUTED_DECAY = 95;
// name: pitch (Hz), length and fade (s), decay scale, RMS level (dB)
const SOUNDS = {
  click: { f: 698.46, seconds: 0.055, fade: 0.02, decay: 1.4, rmsDb: -26 }, // F5
  menu: { f: 523.25, seconds: 0.07, fade: 0.025, decay: 1.1, rmsDb: -23 }, // C5
  button: { f: 440.0, seconds: 0.075, fade: 0.025, decay: 1.0, rmsDb: -21 }, // A4
};

const out = join(import.meta.dirname, "../src/assets/ui-sounds");
mkdirSync(out, { recursive: true });
Object.entries(SOUNDS).forEach(([name, s], i) => {
  const y = key(s.f, s.seconds + 0.02, MUTED_DECAY * s.decay, 444 + i);
  writeFileSync(join(out, `${name}.wav`), wav(finish(y, s.seconds, s.fade, s.rmsDb)));
  console.log(`wrote src/assets/ui-sounds/${name}.wav`);
});
