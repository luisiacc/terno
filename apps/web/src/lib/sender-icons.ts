/**
 * Sender icons in the desktop's renderer (plan 22): the shared store (`@terno/client/sender-icons`, the phone's too since
 * plan 445) on this window's connection, measured on a canvas (plan 252), batched per animation frame. Avatars ask only
 * once they are on screen (one shared IntersectionObserver). Nothing happens while both sources are off.
 */
import { parseSearch } from "@terno/core";
import { iconKey, senderIconStore, type ShownIcon } from "@terno/client/sender-icons";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { measureIcon } from "~/lib/icon-fit";
import { client } from "~/rpc/connection";
import { useApp, type AppState } from "~/state/app";

export { iconKey, iconsAllowedForThread, type ShownIcon } from "@terno/client/sender-icons";

const store = senderIconStore({
  rpc: client,
  onAttach: (listener) => client.onAttach(listener),
  measure: measureIcon,
  schedule: (run) => {
    if (typeof requestAnimationFrame === "function" && document.visibilityState === "visible") requestAnimationFrame(run);
    else setTimeout(run, 16);
  },
});

/** Website icons, where the host can fetch them and the setting allows (plan 258 removed Google photos). */
export function iconsEnabled(s: AppState): boolean {
  return !!s.settings?.senderIcons && s.host?.capabilities.siteIcons === true;
}

/** Plan 328 revision 8: contacts' photos, their own gate: a source is installed and the switch is on (website icons or not). */
export function photosEnabled(s: AppState): boolean {
  return !!s.settings?.contactPhotos && s.host?.capabilities.contactPhotos === true;
}

// ───────────────────────────── visibility ─────────────────────────────

const observed = new Map<Element, string>();
const visibleEls = new Set<Element>();
let observer: IntersectionObserver | null = null;

/** An address is on screen while any of its avatars is. */
function recompute(email: string): void {
  store.setVisible(email, [...observed].some(([el, e]) => e === email && visibleEls.has(el)));
}

function observe(el: Element, email: string): () => void {
  observer ??= new IntersectionObserver((records) => {
    for (const r of records) {
      const who = observed.get(r.target);
      if (!who) continue;
      if (r.isIntersecting) visibleEls.add(r.target);
      else visibleEls.delete(r.target);
      recompute(who);
      if (r.isIntersecting) store.request(who);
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
export const subscribeIcon = (email: string, cb: () => void): (() => void) => store.subscribe(email, cb);

/** The icon an address shows now (cached until it changes, for useSyncExternalStore). */
export const shown = (email: string): ShownIcon | null => store.shown(email);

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
  store.failed(key);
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
  ...store.internals,
  request: store.request,
  get inflight() {
    return store.internals.inflight;
  },
};
