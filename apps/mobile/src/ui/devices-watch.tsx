import { deviceWhen, joinNeedsYou } from "@terno/client/devices";
import { t } from "@terno/i18n";
import { usePathname, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { useClient } from "../client-context";
import { useDevicesFeed, useDevicesState } from "../lib/pro";
import { snack } from "./snack-store";

const MY_ACCOUNT = "/settings/my-account";

/**
 * Plan 380 §3 (Neon's review, 12; Astra's, 2): what the account's devices ask of the person, said wherever they are, as
 * the desktop's main window does. Another device asking to join brings My Account forward with the code to type there
 * (it's on screen only while the phone is in front, and runs out in 5 minutes); a device added, one Terno couldn't
 * confirm, and this phone's own join needing the person are said once each, with Open Devices.
 */
export function DevicesWatch() {
  useDevicesFeed();
  const client = useClient();
  const { state } = useDevicesState();
  const router = useRouter();
  const path = usePathname();
  /** what was already brought forward or said, for this mailbox */
  const said = useRef<{ client: object; keys: Set<string> }>({ client, keys: new Set() });
  if (said.current.client !== client) said.current = { client, keys: new Set() };

  useEffect(() => {
    if (!state) return;
    const keys = said.current.keys;
    const open = async () => router.push(MY_ACCOUNT as Href);
    const once = (key: string, then: () => void) => {
      if (keys.has(key)) return;
      keys.add(key);
      then();
    };
    const pairing = state.pairing;
    if (pairing?.role === "opener" && pairing.phase === "showing" && pairing.code) once(`code:${pairing.code}`, () => path !== MY_ACCOUNT && void open());
    for (const a of state.added) once(`added:${a.installId}:${a.at}`, () => path !== MY_ACCOUNT && snack.showWith(a.name ? t("devices.addedNotice", { device: a.name, when: deviceWhen(a.at) }) : t("devices.addedNotice.unnamed", { when: deviceWhen(a.at) }), t("devices.joining.open"), open));
    if (state.suspected) once("suspected", () => path !== MY_ACCOUNT && snack.showWith(t("devices.suspected"), t("devices.joining.open"), open));
    else keys.delete("suspected");
    if (joinNeedsYou(state)) once(`join:${state.joining?.phase}`, () => path !== MY_ACCOUNT && snack.showWith(t("devices.joining.needsYou"), t("devices.joining.open"), open));
  }, [state, path, router]);
  return null;
}
