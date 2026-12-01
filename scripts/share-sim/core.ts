// Plan 320's simulator: a seeded, deterministic discrete-event world. Virtual time in ms; every random choice comes from
// one PRNG, so a failing seed replays exactly. Nothing here is product code: it models the plan's design to find where it
// breaks before anything is built.

export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    // mulberry32
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(xs.length)]!;
  }
  /** a log-normal sample around a median (sigma in natural-log units) */
  lognormal(median: number, sigma: number): number {
    const u = Math.max(1e-12, this.next());
    const v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return median * Math.exp(sigma * z);
  }
  shuffle<T>(xs: T[]): T[] {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    }
    return xs;
  }
}

/** a tiny non-cryptographic hash, standing in for SHA-256/HMAC: the simulator only needs equality */
export function h(...parts: readonly (string | number)[]): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (const p of parts) {
    const s = `${String(p).length}:${String(p)}|`; // framed, as the plan requires
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 16777619) >>> 0;
      b = Math.imul(b ^ (c + 0x9e37), 2246822519) >>> 0;
    }
  }
  return a.toString(36) + b.toString(36);
}

interface Ev {
  t: number;
  seq: number;
  fn: () => void;
}

export class Sim {
  now = 0;
  private seq = 0;
  private heap: Ev[] = [];
  events = 0;
  readonly rng: Rng;
  readonly seed: number;
  constructor(seed: number) {
    this.seed = seed;
    this.rng = new Rng(seed);
  }
  /** an independent stream for one decision, so sharing on and off draw the same model latency, failure and answer */
  stream(...parts: readonly (string | number)[]): Rng {
    return new Rng(parseInt(h("stream", this.seed, ...parts).slice(0, 7), 36) || 1);
  }
  at(t: number, fn: () => void): void {
    const ev = { t: Math.max(t, this.now), seq: this.seq++, fn };
    const heap = this.heap;
    heap.push(ev);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (less(heap[p]!, ev)) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = ev;
  }
  after(ms: number, fn: () => void): void {
    this.at(this.now + ms, fn);
  }
  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.after(ms, resolve));
  }
  private pop(): Ev | undefined {
    const heap = this.heap;
    const top = heap[0];
    const last = heap.pop();
    if (!top || !last || heap.length === 0) return top;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      let mv = last;
      if (l < heap.length && less(heap[l]!, mv)) {
        m = l;
        mv = heap[l]!;
      }
      if (r < heap.length && less(heap[r]!, mv)) m = r;
      if (m === i) break;
      heap[i] = heap[m]!;
      i = m;
    }
    heap[i] = last;
    return top;
  }
  async run(until: number): Promise<void> {
    for (;;) {
      const top = this.heap[0];
      if (!top || top.t > until) break;
      const ev = this.pop()!;
      this.now = ev.t;
      this.events++;
      ev.fn();
      // let every promise continuation the event released run before the next event
      await new Promise<void>((r) => setImmediate(r));
    }
    this.now = Math.max(this.now, until);
  }
}

function less(a: Ev, b: Ev): boolean {
  return a.t < b.t || (a.t === b.t && a.seq < b.seq);
}

/** A promise with an outside resolve, settled once. */
export class Latch<T> {
  promise: Promise<T>;
  done = false;
  private res!: (v: T) => void;
  constructor() {
    this.promise = new Promise<T>((r) => (this.res = r));
  }
  resolve(v: T): void {
    if (this.done) return;
    this.done = true;
    this.res(v);
  }
}

/** Resolve with whichever comes first: the work, or a timer. */
export function race<T, U>(sim: Sim, work: Promise<T>, ms: number, onTimeout: U): Promise<T | U> {
  const l = new Latch<T | U>();
  sim.after(ms, () => l.resolve(onTimeout));
  work.then((v) => l.resolve(v));
  return l.promise;
}

export interface Window {
  from: number;
  to: number;
}
export const within = (ws: readonly Window[] | undefined, t: number): boolean => !!ws?.some((w) => t >= w.from && t < w.to);
