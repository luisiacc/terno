import { t } from "@terno/i18n";
import { usePathname } from "expo-router";
import { useEffect, useRef } from "react";
import { notifyRecord } from "../host/notify-record";
import { useBoot } from "../lib/boot";
import { onAList, shouldOffer } from "../lib/notify-ask";
import { useNotifyPermission } from "../lib/notify-permission";
import { snack } from "./snack-store";

/**
 * Plan 381 §5: the offer to notify, at a calm moment (`shouldOffer`), as a snack with Turn On: iOS's own prompt follows.
 * Yours only (the root layout mounts it there); shown at most once a launch, and kept on this phone.
 */
export function NotifyAsk() {
  const boot = useBoot();
  const path = usePathname();
  const { permission, request } = useNotifyPermission();
  const offered = useRef(false);
  const synced = boot?.accounts.some((a) => a.syncState.lastSyncAt !== null) ?? false;
  useEffect(() => {
    const record = notifyRecord.read();
    if (!shouldOffer({ record, permission, synced, onList: onAList(path), offeredThisLaunch: offered.current })) return;
    offered.current = true;
    notifyRecord.write({ ...record, offers: record.offers + 1 });
    snack.showWith(t("mobile.notify.ask"), t("mobile.notify.turnOn"), async () => {
      notifyRecord.write({ offers: record.offers + 1, answered: true });
      await request();
    });
  }, [permission, synced, path, request]);
  return null;
}
