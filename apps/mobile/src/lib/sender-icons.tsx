import { classify, FIT_PX, WHOLE, type IconFit } from "@terno/client/icon-fit";
import type { RpcLike } from "@terno/client/rpc";
import { senderIconStore, type SenderIconStore, type ShownIcon } from "@terno/client/sender-icons";
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { ternoImage, type TernoImageNative } from "../../modules/terno-image";
import { useClient } from "../client-context";
import { useBoot } from "./boot";
import { SightContext } from "../ui/list-sight";
import { useShown } from "./use-shown";

/**
 * Plan 445: website icons on the phone, on the store the desktop uses (`@terno/client/sender-icons`). One store per client:
 * the phone makes a new client for each mailbox it opens, so the sample mail's icons and yours never mix, and a switch
 * subscribes the avatars to the new one. An avatar counts as on screen while it's mounted and its screen is shown (a
 * frozen tab's rows stop asking); FlashList keeps only a window around the screen mounted. Measured (plan 252) from the
 * pixels terno-image draws; an SVG, or a build without the module, is a mark. The phone has no Contacts photos, so a
 * person's avatar asks for nothing.
 */

/** the phone holds fewer icons' bytes than the desktop (Codex's plan review, 10) */
const PHONE_DATA = { count: 150, bytes: 4 * 1024 * 1024 };

/** An icon's fit from its `data:` URL, by the native pixels; what can't be measured is the whole image as a mark. */
export function phoneMeasure(native: TernoImageNative | null): (url: string) => Promise<IconFit> {
  return async (url) => {
    const comma = url.indexOf(",");
    if (!native || comma < 0 || !url.slice(0, comma).endsWith(";base64") || url.startsWith("data:image/svg")) return WHOLE;
    const rgba = await native.pixels(url.slice(comma + 1), FIT_PX).catch(() => null);
    return rgba && rgba.length === FIT_PX * FIT_PX * 4 ? classify(rgba, FIT_PX) : WHOLE;
  };
}

interface PhoneIcons {
  store: SenderIconStore;
  /** how many mounted avatars show each key */
  shown: Map<string, number>;
}

const stores = new WeakMap<RpcLike, PhoneIcons>();

/** The client's own store, made the first time an avatar under it asks. */
export function phoneIconsFor(rpc: RpcLike, native: TernoImageNative | null = ternoImage): PhoneIcons {
  let icons = stores.get(rpc);
  if (!icons) {
    icons = {
      store: senderIconStore({ rpc, measure: phoneMeasure(native), schedule: (run) => setTimeout(run, 16), data: PHONE_DATA }),
      shown: new Map(),
    };
    stores.set(rpc, icons);
  }
  return icons;
}

/** One more (or one fewer) mounted avatar on screen for `key`: visible while any is. */
export function countShown(icons: PhoneIcons, key: string, delta: 1 | -1): void {
  const n = (icons.shown.get(key) ?? 0) + delta;
  if (n > 0) icons.shown.set(key, n);
  else icons.shown.delete(key);
  icons.store.setVisible(key, n > 0);
  if (delta === 1) icons.store.request(key);
}

const IconsContext = createContext<PhoneIcons | null>(null);

/**
 * Under the boot (it reads the settings and the host): the open mailbox's store while website icons are on and the phone
 * can fetch them (`siteIcons`), none otherwise. Avatars re-render only when that changes.
 */
export function SenderIconsProvider({ children }: { children: ReactNode }) {
  const client = useClient();
  const boot = useBoot();
  const on = !!boot?.settings.senderIcons && boot.host.capabilities.siteIcons === true;
  const icons = useMemo(() => (on ? phoneIconsFor(client) : null), [on, client]);
  return <IconsContext.Provider value={icons}>{children}</IconsContext.Provider>;
}

const NONE = () => () => {};
const NOTHING = () => null;

/**
 * The website icon for a sender's address, while its avatar is mounted on a shown screen (and in the list shown, where it's in one): null until there is one, while
 * icons are off, and where `allowed` is false (spam). Re-renders only when this address's icon changes.
 */
export function useSenderIcon(email: string, allowed: boolean): ShownIcon | null {
  const icons = useContext(IconsContext);
  const screen = useShown();
  // a pill not chosen freezes its list (nothing renders), so its rows hear the list's sight instead (Codex's review, 8)
  const sight = useContext(SightContext);
  const key = email.trim().toLowerCase();
  const live = icons !== null && allowed && key.includes("@");
  const subscribe = useCallback((cb: () => void) => (live ? icons.store.subscribe(key, cb) : NONE()), [live, icons, key]);
  const icon = useSyncExternalStore(subscribe, live ? () => icons.store.shown(key) : NOTHING);
  useEffect(() => {
    if (!live || !screen) return;
    let counted = false;
    const follow = () => {
      if (sight.shown() === counted) return;
      counted = !counted;
      countShown(icons, key, counted ? 1 : -1);
    };
    follow();
    const off = sight.on(follow);
    return () => {
      off();
      if (counted) countShown(icons, key, -1);
    };
  }, [live, screen, sight, icons, key]);
  return icon;
}

/** an image that didn't decode: initials for that address from now on (in the store it came from) */
export function useIconFailed(): (email: string) => void {
  const icons = useContext(IconsContext);
  return useCallback((email: string) => icons?.store.failed(email.trim().toLowerCase()), [icons]);
}
