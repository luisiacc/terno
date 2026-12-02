/**
 * Sender icons in the renderer (plan 22): a small store keyed by address,
 * with a listener set per address, so an icon arriving re-renders exactly the
 * avatars showing that sender (never a row). Avatars ask only once they are
 * on screen (one shared IntersectionObserver); what became visible in a frame
 * goes in one lookup (chunked at the contract's 200), and icons' bytes in one
 * data request (chunks of 50). Nothing happens while both sources are off.
 * Plan 328: an address shown as a person is its own key (`iconKey`), asked with
 * `icons.people` (their photo or initials, never a website's icon), so one
 * address can be a person in one place and a sender in another.
 */
import { parseSearch } from "@terno/core";
import type { IconAnswer, IconRef } from "@terno/core/rpc";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { measureIcon, WHOLE, type IconFit } from "~/lib/icon-fit";
import { client } from "~/rpc/connection";
import { useApp, type AppState } from "~/state/app";

export interface ShownIcon {
  ref: IconRef;
  url: string;
  /** how it sits in the disc (plan 252), measured when its bytes arrived */
  fit: IconFit;
}

type Entry = { state: "idle" } | { state: "asked" } | { state: "none" } | { state: "ref"; ref: IconRef };

const LOOKUP_CHUNK = 200;
const DATA_CHUNK = 50;
const MAX_ENTRIES = 3000;
const MAX_DATA = 400;
/** an address the backend dropped from a full queue asks again after this, if it's still on screen */
const AGAIN_MS = 1500;

const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
/** `${id}:${v}` → data: URL (LRU) */
const data = new Map<string, string>();
/** `${id}:${v}` → its measured fit, kept and evicted with its bytes (plan 252) */
const fits = new Map<string, IconFit>();
/** addresses on screen now (the observer's view) */
const visible = new Set<string>();
const batch = new Set<string>();
const dataBatch = new Map<string, IconRef>();
let flushQueued = false;
/** addresses that already looked up again after their icon's bytes were gone (once each) */
const refetched = new Set<string>();
let wired = false;
let generation = 0;
/**
 * After a reset, the on-screen addresses being asked again: each keeps drawing its icon until its new answer can be
 * drawn, so a reset never blanks the avatars on screen (they'd flash to initials and back).
 */
const held = new Set<string>();
/** A held address's new icon, drawn once its own bytes arrive (never on another request's answer). */
const replacing = new Map<string, IconRef>();

/** Done holding: the address shows what `entry` says from now on. */
function release(email: string, entry?: Entry): void {
  held.delete(email);
  replacing.delete(email);
  if (entry) setEntry(email, entry);
}
/** `shown` cache per address, so useSyncExternalStore sees the same object until something changes */
const snapshots = new Map<string, ShownIcon | null>();

/** Website icons, where the host can fetch them and the setting allows (plan 258 removed Google photos). */
export function iconsEnabled(s: AppState): boolean {
  return !!s.settings?.senderIcons && s.host?.capabilities.siteIcons === true;
}

/** Plan 328 revision 8: contacts' photos, their own gate: a source is installed and the switch is on (website icons or not). */
export function photosEnabled(s: AppState): boolean {
  return !!s.settings?.contactPhotos && s.host?.capabilities.contactPhotos === true;
}

/** a person's key: the address after a character no address holds */
const PERSON = "\u0000";

/** Plan 328 revision 9: the store's key for an avatar, by whether it shows a person or a sender. */
export function iconKey(email: string, person: boolean): string {
  return person ? PERSON + email : email;
}

/** Plan 22: spam's pictures are never asked for (the reader's and a person's menu's rule). */
export function iconsAllowedForThread(t: { inSpam: boolean; hasSpam?: boolean }): boolean {
  return !t.inSpam && !t.hasSpam;
}

/** a contact photo's id (the backend's PHOTO_ID), and so its bytes' key */
const PHOTO_PREFIX = "c:";

/** what a photo's bytes are drawn with: never measured as a logo (it fills the circle) */
const PHOTO_FIT: IconFit = WHOLE;

function notify(email: string): void {
  snapshots.delete(email);
  for (const l of listeners.get(email) ?? []) l();
}

function dataKey(ref: IconRef): string {
  return `${ref.id}:${ref.v}`;
}

function getData(ref: IconRef): string | undefined {
  const k = dataKey(ref);
  const url = data.get(k);
  if (url !== undefined) {
    data.delete(k);
    data.set(k, url);
  }
  return url;
}

function putData(k: string, url: string, fit: IconFit): void {
  data.set(k, url);
  fits.set(k, fit);
  // a mounted <img> keeps its own src: evicting only costs a refetch on the next mount
  while (data.size > MAX_DATA) {
    const old = data.keys().next().value!;
    data.delete(old);
    fits.delete(old);
  }
}

function setEntry(email: string, e: Entry): void {
  entries.delete(email);
  entries.set(email, e);
  if (entries.size > MAX_ENTRIES) {
    for (const k of entries.keys()) {
      if (entries.size <= MAX_ENTRIES) break;
      if (!listeners.get(k)?.size) {
        entries.delete(k);
        snapshots.delete(k);
      }
    }
  }
  notify(email);
}

function apply(answers: Record<string, IconAnswer>): void {
  const epoch = generation;
  for (const [email, a] of Object.entries(answers)) {
    // a held icon stays until its replacement's bytes are here; the same icon (or none) settles it now
    if (held.has(email) && a === "again") {
      // the backend is busy: still drawn, asked again shortly
      setTimeout(() => {
        if (epoch !== generation || !visible.has(email)) return;
        batch.add(email);
        schedule();
      }, AGAIN_MS);
      continue;
    }
    const now = entries.get(email);
    if (held.has(email) && a !== null && a !== "again" && getData(a) === undefined && !(now?.state === "ref" && dataKey(now.ref) === dataKey(a))) {
      replacing.set(email, a);
      if (wantData(a)) dataBatch.set(dataKey(a), a);
      continue;
    }
    release(email);
    if (a === "again") {
      setEntry(email, { state: "idle" });
      setTimeout(() => epoch === generation && visible.has(email) && request(email), AGAIN_MS);
    } else if (a === null) setEntry(email, { state: "none" });
    else {
      setEntry(email, { state: "ref", ref: a });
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
    for (const k of data.keys()) {
      if (!k.startsWith(PHOTO_PREFIX)) continue;
      data.delete(k);
      fits.delete(k);
    }
  }
  for (const email of entries.keys()) {
    if (visible.has(email)) continue;
    entries.delete(email);
    snapshots.delete(email);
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
  for (const email of visible) {
    if (entries.get(email)?.state === "ref") held.add(email);
    batch.add(email);
  }
  schedule();
}

function wire(): void {
  if (wired) return;
  wired = true;
  client.on("icons", ({ icons, reset: all, photosGone }) => {
    if (all) reset(photosGone === true);
    apply(icons);
  });
  // a new engine (the backend restarted) may have listed the photos before this window was back: ask again
  client.onAttach(() => reset(false));
}

/** requests in flight at once (lookups and data alike): a busy backend doesn't pile them up */
const MAX_INFLIGHT = 2;
let inflight = 0;

function schedule(): void {
  if (flushQueued || inflight >= MAX_INFLIGHT || (batch.size === 0 && dataBatch.size === 0)) return;
  flushQueued = true;
  const run = () => {
    flushQueued = false;
    pump();
  };
  if (typeof requestAnimationFrame === "function" && document.visibilityState === "visible") requestAnimationFrame(run);
  else setTimeout(run, 16);
}

/** Starts requests up to MAX_INFLIGHT: lookups first (what's on screen now), then icons' bytes; each finishing starts the next. */
function pump(): void {
  while (inflight < MAX_INFLIGHT && (batch.size > 0 || dataBatch.size > 0)) {
    let job: Promise<void>;
    if (batch.size > 0) {
      // only what is still on screen; the rest is dropped (it asks again when it comes back)
      const emails: string[] = [];
      for (const e of batch) {
        batch.delete(e);
        if (!visible.has(e)) continue;
        emails.push(e);
        if (emails.length === LOOKUP_CHUNK) break;
      }
      if (emails.length === 0) continue;
      job = lookup(emails);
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
    sites.length ? client.call("icons.lookup", { emails: sites }) : none,
    people.length ? client.call("icons.people", { emails: people }) : none,
  ]);
  const out: Record<string, IconAnswer> = { ...siteAnswers };
  for (const [email, a] of Object.entries(peopleAnswers)) out[PERSON + email] = a;
  return out;
}

async function lookup(emails: string[]): Promise<void> {
  const epoch = generation;
  // asked: but an icon on screen stays drawn while it's asked again
  for (const e of emails) if (entries.get(e)?.state !== "ref") entries.set(e, { state: "asked" });
  try {
    const answers = await ask(emails);
    if (epoch !== generation) return;
    apply(answers);
  } catch {
    if (epoch !== generation) return;
    // the initials stay (a held icon too); a later mount or scroll asks again
    for (const e of emails) {
      release(e);
      if (entries.get(e)?.state === "asked") entries.delete(e);
    }
  }
}

async function fetchData(refs: IconRef[]): Promise<void> {
  const epoch = generation;
  let got: Record<string, string | null>;
  try {
    got = await client.call("icons.data", { ids: [...new Set(refs.map((r) => r.id))] });
  } catch {
    if (epoch !== generation) return;
    // a replacement whose bytes didn't come: its address looks up again (never stuck on the old icon)
    const keys = new Set(refs.map(dataKey));
    for (const [email, ref] of replacing) {
      if (!keys.has(dataKey(ref))) continue;
      release(email, { state: "idle" });
      if (visible.has(email)) request(email);
    }
    return;
  }
  if (epoch !== generation) return;
  const gone = new Set<string>();
  for (const ref of refs) {
    const url = got[ref.id];
    if (!url) gone.add(ref.id);
    // plan 328: a photo fills the circle: nothing to measure
    else if (ref.photo) landed(ref, url, PHOTO_FIT, epoch);
    // measured first (plan 252), off this request's slot: it lands at its own size
    else measure(ref, url, epoch);
  }
  // replacements whose bytes are gone: initials (one whose bytes came is swapped in when they land)
  const keys = new Set(refs.map(dataKey));
  for (const [email, ref] of replacing) if (keys.has(dataKey(ref)) && gone.has(ref.id)) release(email, { state: "none" });
  // bytes the backend no longer has (evicted, a lost file): those addresses look the icon up again, once
  if (gone.size) {
    for (const [email, e] of entries) {
      if (e.state !== "ref" || !gone.has(e.ref.id)) continue;
      if (refetched.has(email)) {
        setEntry(email, { state: "none" });
        continue;
      }
      refetched.add(email);
      setEntry(email, { state: "idle" });
      if (visible.has(email)) request(email);
    }
  }
}

/** An icon's bytes, stored with its fit: a replacement waiting on them is swapped in, and every address showing it redraws. */
function landed(ref: IconRef, url: string, fit: IconFit, epoch: number): void {
  if (epoch !== generation) return;
  const k = dataKey(ref);
  putData(k, url, fit);
  for (const [email, r] of replacing) if (dataKey(r) === k) release(email, { state: "ref", ref: r });
  for (const [email, e] of entries) if (e.state === "ref" && dataKey(e.ref) === k) notify(email);
}

/** icons measured at once: a page of new senders decodes a few at a time, never fifty */
const MAX_MEASURING = 4;
/** `${id}:${v}` → bytes being measured: on their way, not asked for again */
const measuring = new Map<string, { ref: IconRef; url: string; epoch: number }>();
const measureQueue: string[] = [];
let measuringNow = 0;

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
    // measureIcon never rejects: what it can't measure is the whole image as a mark
    void measureIcon(job.url).then((fit) => {
      measuringNow--;
      if (measuring.get(k) === job) measuring.delete(k);
      landed(job.ref, job.url, fit, job.epoch);
      drainMeasures();
    });
  }
}

/** Bytes not here and not on their way: asked for. */
function wantData(ref: IconRef): boolean {
  return getData(ref) === undefined && !measuring.has(dataKey(ref));
}

function request(email: string): void {
  wire();
  const e = entries.get(email);
  if (e && e.state !== "idle") {
    if (e.state === "ref" && wantData(e.ref)) {
      dataBatch.set(dataKey(e.ref), e.ref);
      schedule();
    }
    return;
  }
  batch.add(email);
  schedule();
}

// ───────────────────────────── visibility ─────────────────────────────

const observed = new Map<Element, string>();
const visibleEls = new Set<Element>();
let observer: IntersectionObserver | null = null;

/** An address is on screen while any of its avatars is. */
function recompute(email: string): void {
  if ([...observed].some(([el, e]) => e === email && visibleEls.has(el))) visible.add(email);
  else visible.delete(email);
}

function observe(el: Element, email: string): () => void {
  observer ??= new IntersectionObserver((records) => {
    for (const r of records) {
      const who = observed.get(r.target);
      if (!who) continue;
      if (r.isIntersecting) visibleEls.add(r.target);
      else visibleEls.delete(r.target);
      recompute(who);
      if (r.isIntersecting) request(who);
    }
  });
  observed.set(el, email);
  observer.observe(el);
  return () => {
    observer?.unobserve(el);
    observed.delete(el);
    visibleEls.delete(el);
    recompute(email);
  };
}

/** Listens to one address; the last listener leaving drops its snapshot (an unmounted avatar keeps no image alive). */
export function subscribeIcon(email: string, cb: () => void): () => void {
  let set = listeners.get(email);
  if (!set) listeners.set(email, (set = new Set()));
  set.add(cb);
  return () => {
    set.delete(cb);
    if (set.size > 0) return;
    listeners.delete(email);
    snapshots.delete(email);
  };
}

/** The icon an address shows now (cached until it changes, for useSyncExternalStore). */
export function shown(email: string): ShownIcon | null {
  if (snapshots.has(email)) return snapshots.get(email)!;
  const e = entries.get(email);
  const url = e?.state === "ref" ? getData(e.ref) : undefined;
  const s = e?.state === "ref" && url ? { ref: e.ref, url, fit: fits.get(dataKey(e.ref)) ?? WHOLE } : null;
  snapshots.set(email, s);
  return s;
}

/**
 * The icon for an address, once its avatar is on screen: null until there is one (and while the
 * sources are off). Re-renders only when this address's icon changes. A person's (plan 328) is
 * their photo, asked only while photos are on; a sender's is a photo or a website's icon.
 */
export function useSenderIcon(email: string, el: React.RefObject<Element | null>, active: boolean, person = false): ShownIcon | null {
  const enabled = useApp((s) => (person ? photosEnabled(s) : iconsEnabled(s) || photosEnabled(s))) && active;
  const key = iconKey(email, person);
  const subscribe = useCallback((cb: () => void) => subscribeIcon(key, cb), [key]);
  const icon = useSyncExternalStore(subscribe, () => (enabled ? shown(key) : null));
  useEffect(() => {
    const node = el.current;
    if (!enabled || !node || typeof IntersectionObserver === "undefined") return;
    return observe(node, key);
  }, [key, enabled]);
  return icon;
}

/** An <img> that failed to decode: initials for that avatar's key from now on. */
export function iconFailed(key: string): void {
  setEntry(key, { state: "none" });
}

/**
 * Plan 22: never icons in spam (no request to a spammer's site, no borrowed logo on a phish): the
 * Spam view, or a search that is in it (`in:spam`, `en:spam`, `in:"spam"`, the parser's aliases).
 */
export function iconsAllowed(view: string, query: string): boolean {
  if (view === "spam") return false;
  return !query.trim() || parseSearch(query).view !== "spam";
}

/**
 * The same for the rows on screen, by the key they were loaded for (`[view, account, category,
 * review, filter, (folder,) (Gmail tab,) query]`, the query always last): leaving Spam, its rows stay until the next results replace them.
 */
export function iconsAllowedForList(itemsKey: string | null): boolean {
  if (!itemsKey) return false;
  try {
    const key = JSON.parse(itemsKey) as unknown[];
    // the query is the key's last element (plan 68 puts a folder before it, Codex R2)
    const query = key.at(-1);
    return iconsAllowed(String(key[0] ?? ""), typeof query === "string" ? query : "");
  } catch {
    return false;
  }
}

/** tests */
export const __senderIconsForTests = {
  entries,
  data,
  fits,
  visible,
  snapshots,
  request,
  get inflight() {
    return inflight;
  },
  measuring,
  reset: () => [entries, data, fits, visible, batch, dataBatch, snapshots, listeners, refetched, held, replacing, measuring].forEach((m) => m.clear()),
};
