/**
 * Sender icons' store (plan 22), shared by the desktop's renderer and the phone (plan 445): keyed by address, with a
 * listener set per address, so an icon arriving re-renders exactly the avatars showing that sender (never a row). What
 * became visible goes in one lookup (chunked at the contract's 200), and icons' bytes in one data request (chunks of 50),
 * two requests in flight at most. Plan 328: an address shown as a person is its own key (`iconKey`), asked with
 * `icons.people` (their photo or initials, never a website's icon), so one address can be a person in one place and a
 * sender in another. What differs by host is passed in: how an icon is measured (plan 252), when a batch runs, and what's
 * on screen (the host says, with `setVisible`).
 */
import type { IconAnswer, IconRef } from "@terno/core/rpc";
import { WHOLE, type IconFit } from "./icon-fit";
import type { RpcLike } from "./rpc";

export interface ShownIcon {
  ref: IconRef;
  url: string;
  /** how it sits in the disc (plan 252), measured when its bytes arrived */
  fit: IconFit;
}

export interface SenderIconHost {
  rpc: RpcLike;
  /** a new engine behind the connection (the backend restarted): everything is asked again */
  onAttach?: (listener: () => void) => () => void;
  /** an icon's fit from its `data:` URL; never rejects (what it can't measure is `WHOLE`, a mark) */
  measure(url: string): Promise<IconFit>;
  /** runs a batch soon: the desktop's next frame, the phone's next tick */
  schedule(run: () => void): void;
  /** how many icons' bytes are kept, and how much text they may take (the desktop's 400 and 32 MB unless given) */
  data?: { count: number; bytes: number };
}

type Entry = { state: "idle" } | { state: "asked" } | { state: "none" } | { state: "ref"; ref: IconRef };

const LOOKUP_CHUNK = 200;
const DATA_CHUNK = 50;
const MAX_ENTRIES = 3000;
const DATA = { count: 400, bytes: 32 * 1024 * 1024 };
/** an address the backend dropped from a full queue asks again after this, if it's still on screen */
const AGAIN_MS = 1500;
/** requests in flight at once (lookups and data alike): a busy backend doesn't pile them up */
const MAX_INFLIGHT = 2;
/** icons measured at once: a page of new senders decodes a few at a time, never fifty */
const MAX_MEASURING = 4;

/** a person's key: the address after a character no address holds */
const PERSON = "\u0000";

/** Plan 328 revision 9: the store's key for an avatar, by whether it shows a person or a sender. */
export function iconKey(email: string, person: boolean): string {
  return person ? PERSON + email : email;
}

/** Plan 22: spam's pictures are never asked for (rows, the reader, a person's menu). */
export function iconsAllowedForThread(t: { inSpam?: boolean; hasSpam?: boolean; spamHeld?: boolean }): boolean {
  return !t.inSpam && !t.hasSpam && !t.spamHeld;
}

/** a contact photo's id (the backend's PHOTO_ID), and so its bytes' key */
const PHOTO_PREFIX = "c:";

export interface SenderIconStore {
  /** asks for a key's icon (its bytes too, when its ref is known and they aren't here) */
  request(key: string): void;
  /** on screen or not: only what's on screen is asked about, and a reset asks again for what is */
  setVisible(key: string, on: boolean): void;
  subscribe(key: string, cb: () => void): () => void;
  /** the icon a key shows now (the same object until it changes, for useSyncExternalStore) */
  shown(key: string): ShownIcon | null;
  /** an image that failed to decode: initials for that key from now on */
  failed(key: string): void;
  /** tests */
  readonly internals: {
    entries: Map<string, Entry>;
    data: Map<string, string>;
    fits: Map<string, IconFit>;
    visible: Set<string>;
    snapshots: Map<string, ShownIcon | null>;
    measuring: Map<string, unknown>;
    readonly inflight: number;
    reset(): void;
  };
}

export function senderIconStore(host: SenderIconHost): SenderIconStore {
  const entries = new Map<string, Entry>();
  const listeners = new Map<string, Set<() => void>>();
  const limit = host.data ?? DATA;
  /** `${id}:${v}` → data: URL (LRU), and the text they take together */
  const data = new Map<string, string>();
  let dataBytes = 0;
  /** `${id}:${v}` → its measured fit, kept and evicted with its bytes (plan 252) */
  const fits = new Map<string, IconFit>();
  /** keys on screen now (the host's view) */
  const visible = new Set<string>();
  const batch = new Set<string>();
  const dataBatch = new Map<string, IconRef>();
  let flushQueued = false;
  /** keys that already looked up again after their icon's bytes were gone (once each) */
  const refetched = new Set<string>();
  let wired = false;
  let generation = 0;
  /**
   * After a reset, the on-screen keys being asked again: each keeps drawing its icon until its new answer can be drawn,
   * so a reset never blanks the avatars on screen (they'd flash to initials and back).
   */
  const held = new Set<string>();
  /** A held key's new icon, drawn once its own bytes arrive (never on another request's answer). */
  const replacing = new Map<string, IconRef>();
  /** `shown` cache per key, so useSyncExternalStore sees the same object until something changes */
  const snapshots = new Map<string, ShownIcon | null>();
  let inflight = 0;
  /** `${id}:${v}` → bytes being measured: on their way, not asked for again */
  const measuring = new Map<string, { ref: IconRef; url: string; epoch: number }>();
  const measureQueue: string[] = [];
  let measuringNow = 0;

  /** Done holding: the key shows what `entry` says from now on. */
  function release(key: string, entry?: Entry): void {
    held.delete(key);
    replacing.delete(key);
    if (entry) setEntry(key, entry);
  }

  function notify(key: string): void {
    snapshots.delete(key);
    for (const l of listeners.get(key) ?? []) l();
  }

  const dataKey = (ref: IconRef): string => `${ref.id}:${ref.v}`;

  function getData(ref: IconRef): string | undefined {
    const k = dataKey(ref);
    const url = data.get(k);
    if (url !== undefined) {
      data.delete(k);
      data.set(k, url);
    }
    return url;
  }

  function dropData(k: string): void {
    const url = data.get(k);
    if (url === undefined) return;
    dataBytes -= url.length;
    data.delete(k);
    fits.delete(k);
    // (one asked for on a page never opened was never subscribed to: its bytes go with the rest, plan 580)
    for (const [key, s] of snapshots) if (s && dataKey(s.ref) === k && !listeners.get(key)?.size) snapshots.delete(key);
  }

  function putData(k: string, url: string, fit: IconFit): void {
    dropData(k);
    data.set(k, url);
    dataBytes += url.length;
    fits.set(k, fit);
    // a mounted image keeps its own source: evicting only costs a refetch on the next mount (the newest always stays)
    while (data.size > 1 && (data.size > limit.count || dataBytes > limit.bytes)) dropData(data.keys().next().value!);
  }

  function setEntry(key: string, e: Entry): void {
    entries.delete(key);
    entries.set(key, e);
    if (entries.size > MAX_ENTRIES) {
      for (const k of entries.keys()) {
        if (entries.size <= MAX_ENTRIES) break;
        if (!listeners.get(k)?.size) {
          entries.delete(k);
          snapshots.delete(k);
        }
      }
    }
    notify(key);
  }

  function apply(answers: Record<string, IconAnswer>): void {
    const epoch = generation;
    for (const [key, a] of Object.entries(answers)) {
      // a held icon stays until its replacement's bytes are here; the same icon (or none) settles it now
      if (held.has(key) && a === "again") {
        // the backend is busy: still drawn, asked again shortly
        setTimeout(() => {
          if (epoch !== generation || !visible.has(key)) return;
          batch.add(key);
          schedule();
        }, AGAIN_MS);
        continue;
      }
      const now = entries.get(key);
      if (held.has(key) && a !== null && a !== "again" && getData(a) === undefined && !(now?.state === "ref" && dataKey(now.ref) === dataKey(a))) {
        replacing.set(key, a);
        if (wantData(a)) dataBatch.set(dataKey(a), a);
        continue;
      }
      release(key);
      if (a === "again") {
        setEntry(key, { state: "idle" });
        setTimeout(() => epoch === generation && visible.has(key) && request(key), AGAIN_MS);
      } else if (a === null) setEntry(key, { state: "none" });
      else {
        setEntry(key, { state: "ref", ref: a });
        if (wantData(a)) dataBatch.set(dataKey(a), a);
      }
    }
    // asked and not in the answer: on its way (the `icons` event); it stays "asked"
    schedule();
  }

  /**
   * Forget every icon and ask again for what's on screen (a source turned on or off, icons forgotten, a new engine).
   * Stale-while-revalidate: each avatar on screen keeps showing until its new answer can be drawn, except a contact's
   * photo when `photosGone` (plan 328 revision 10: turned off or access lost, it goes at once, bytes and all).
   */
  function reset(photosGone: boolean): void {
    generation++;
    if (photosGone) {
      for (const [key, e] of entries) if (e.state === "ref" && e.ref.photo) setEntry(key, { state: "idle" });
      for (const k of data.keys()) if (k.startsWith(PHOTO_PREFIX)) dropData(k);
    }
    for (const key of entries.keys()) {
      if (visible.has(key)) continue;
      entries.delete(key);
      snapshots.delete(key);
    }
    // nothing off screen is held or replaced: an answer from before the reset can't come back later (a source just
    // turned off must not show again)
    held.clear();
    replacing.clear();
    batch.clear();
    dataBatch.clear();
    // measurements under way land in the old generation (dropped); their bytes are asked for again
    measuring.clear();
    measureQueue.length = 0;
    for (const key of visible) {
      if (entries.get(key)?.state === "ref") held.add(key);
      batch.add(key);
    }
    schedule();
  }

  function wire(): void {
    if (wired) return;
    wired = true;
    host.rpc.on("icons", ({ icons, reset: all, photosGone }) => {
      if (all) reset(photosGone === true);
      apply(icons);
    });
    // a new engine (the backend restarted) may have listed the photos before this window was back: ask again
    host.onAttach?.(() => reset(false));
  }

  function schedule(): void {
    if (flushQueued || inflight >= MAX_INFLIGHT || (batch.size === 0 && dataBatch.size === 0)) return;
    flushQueued = true;
    host.schedule(() => {
      flushQueued = false;
      pump();
    });
  }

  /** Starts requests up to MAX_INFLIGHT: lookups first (what's on screen now), then icons' bytes; each finishing starts the next. */
  function pump(): void {
    while (inflight < MAX_INFLIGHT && (batch.size > 0 || dataBatch.size > 0)) {
      let job: Promise<void>;
      if (batch.size > 0) {
        // only what is still on screen; the rest is dropped (it asks again when it comes back)
        const keys: string[] = [];
        for (const k of batch) {
          batch.delete(k);
          if (!visible.has(k)) continue;
          keys.push(k);
          if (keys.length === LOOKUP_CHUNK) break;
        }
        if (keys.length === 0) continue;
        job = lookup(keys);
      } else {
        const refs: IconRef[] = [];
        for (const [k, r] of dataBatch) {
          dataBatch.delete(k);
          refs.push(r);
          if (refs.length === DATA_CHUNK) break;
        }
        job = fetchData(refs);
      }
      inflight++;
      void job.finally(() => {
        inflight--;
        schedule();
      });
    }
  }

  /** Senders through icons.lookup, people through icons.people (plan 328), answered by their keys. */
  async function ask(keys: string[]): Promise<Record<string, IconAnswer>> {
    const sites = keys.filter((k) => !k.startsWith(PERSON));
    const people = keys.filter((k) => k.startsWith(PERSON)).map((k) => k.slice(PERSON.length));
    const none: Record<string, IconAnswer> = {};
    const [siteAnswers, peopleAnswers] = await Promise.all([
      sites.length ? host.rpc.call("icons.lookup", { emails: sites }) : none,
      people.length ? host.rpc.call("icons.people", { emails: people }) : none,
    ]);
    const out: Record<string, IconAnswer> = { ...siteAnswers };
    for (const [email, a] of Object.entries(peopleAnswers)) out[PERSON + email] = a;
    return out;
  }

  async function lookup(keys: string[]): Promise<void> {
    const epoch = generation;
    // asked: but an icon on screen stays drawn while it's asked again
    for (const k of keys) if (entries.get(k)?.state !== "ref") entries.set(k, { state: "asked" });
    try {
      const answers = await ask(keys);
      if (epoch !== generation) return;
      apply(answers);
    } catch {
      if (epoch !== generation) return;
      // the initials stay (a held icon too); a later mount or scroll asks again
      for (const k of keys) {
        release(k);
        if (entries.get(k)?.state === "asked") entries.delete(k);
      }
    }
  }

  async function fetchData(refs: IconRef[]): Promise<void> {
    const epoch = generation;
    let got: Record<string, string | null>;
    try {
      got = await host.rpc.call("icons.data", { ids: [...new Set(refs.map((r) => r.id))] });
    } catch {
      if (epoch !== generation) return;
      // a replacement whose bytes didn't come: its key looks up again (never stuck on the old icon)
      const keys = new Set(refs.map(dataKey));
      for (const [key, ref] of replacing) {
        if (!keys.has(dataKey(ref))) continue;
        release(key, { state: "idle" });
        if (visible.has(key)) request(key);
      }
      return;
    }
    if (epoch !== generation) return;
    const gone = new Set<string>();
    for (const ref of refs) {
      const url = got[ref.id];
      if (!url) gone.add(ref.id);
      // plan 328: a photo fills the circle: nothing to measure
      else if (ref.photo) landed(ref, url, WHOLE, epoch);
      // measured first (plan 252), off this request's slot: it lands at its own size
      else measure(ref, url, epoch);
    }
    // replacements whose bytes are gone: initials (one whose bytes came is swapped in when they land)
    const keys = new Set(refs.map(dataKey));
    for (const [key, ref] of replacing) if (keys.has(dataKey(ref)) && gone.has(ref.id)) release(key, { state: "none" });
    // bytes the backend no longer has (evicted, a lost file): those keys look the icon up again, once
    if (gone.size) {
      for (const [key, e] of entries) {
        if (e.state !== "ref" || !gone.has(e.ref.id)) continue;
        if (refetched.has(key)) {
          setEntry(key, { state: "none" });
          continue;
        }
        refetched.add(key);
        setEntry(key, { state: "idle" });
        if (visible.has(key)) request(key);
      }
    }
  }

  /** An icon's bytes, stored with its fit: a replacement waiting on them is swapped in, and every key showing it redraws. */
  function landed(ref: IconRef, url: string, fit: IconFit, epoch: number): void {
    if (epoch !== generation) return;
    const k = dataKey(ref);
    putData(k, url, fit);
    for (const [key, r] of replacing) if (dataKey(r) === k) release(key, { state: "ref", ref: r });
    for (const [key, e] of entries) if (e.state === "ref" && dataKey(e.ref) === k) notify(key);
  }

  function measure(ref: IconRef, url: string, epoch: number): void {
    const k = dataKey(ref);
    if (measuring.has(k)) return;
    measuring.set(k, { ref, url, epoch });
    measureQueue.push(k);
    drainMeasures();
  }

  function drainMeasures(): void {
    while (measuringNow < MAX_MEASURING && measureQueue.length) {
      const k = measureQueue.shift()!;
      const job = measuring.get(k);
      if (!job) continue;
      measuringNow++;
      // measure never rejects: what it can't measure is the whole image as a mark (and a host's slip counts as that)
      void host
        .measure(job.url)
        .catch(() => WHOLE)
        .then((fit) => {
          measuringNow--;
          if (measuring.get(k) === job) measuring.delete(k);
          landed(job.ref, job.url, fit, job.epoch);
          drainMeasures();
        });
    }
  }

  /** Bytes not here and not on their way: asked for. */
  const wantData = (ref: IconRef): boolean => getData(ref) === undefined && !measuring.has(dataKey(ref));

  function request(key: string): void {
    wire();
    const e = entries.get(key);
    if (e && e.state !== "idle") {
      if (e.state === "ref" && wantData(e.ref)) {
        dataBatch.set(dataKey(e.ref), e.ref);
        schedule();
      }
      return;
    }
    batch.add(key);
    schedule();
  }

  return {
    request,
    setVisible(key, on) {
      if (on) visible.add(key);
      else visible.delete(key);
    },
    /** the last listener leaving drops its snapshot (an unmounted avatar keeps no image alive) */
    subscribe(key, cb) {
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(cb);
      return () => {
        set.delete(cb);
        if (set.size > 0) return;
        listeners.delete(key);
        snapshots.delete(key);
      };
    },
    shown(key) {
      if (snapshots.has(key)) return snapshots.get(key)!;
      const e = entries.get(key);
      const url = e?.state === "ref" ? getData(e.ref) : undefined;
      const s = e?.state === "ref" && url ? { ref: e.ref, url, fit: fits.get(dataKey(e.ref)) ?? WHOLE } : null;
      // (nothing to keep the same for "none", and one asked for and never subscribed to would stay: plan 580)
      if (s) snapshots.set(key, s);
      return s;
    },
    failed(key) {
      setEntry(key, { state: "none" });
    },
    internals: {
      entries,
      data,
      fits,
      visible,
      snapshots,
      measuring,
      get inflight() {
        return inflight;
      },
      reset: () => {
        [entries, data, fits, visible, batch, dataBatch, snapshots, listeners, refetched, held, replacing, measuring].forEach((m) => m.clear());
        dataBytes = 0;
      },
    },
  };
}
