import { t } from "@terno/i18n";
import { useSyncExternalStore } from "react";
import { notifyRecord } from "../host/notify-record";
import type { Permission } from "../host/lifecycle-native";
import { snack } from "../ui/snack-store";
import { useBoot, useChangeSettings } from "./boot";
import { useMailbox } from "./mailbox-context";
import { asksInSetup, fasterOffered, type Ask } from "./notify-ask";
import { useNotifyPermission } from "./notify-permission";
import { useDevicesState } from "./pro";

/** Plan 540 stage 1: what Turn On Notifications does, on the pop-up and in setup alike; `faster` is whether faster checks can be offered now */
export function useNotifyTurnOn(): { permission: Permission | null; faster: boolean; turnOn(ask: Ask, faster: boolean): Promise<void> } {
  const boot = useBoot();
  const save = useChangeSettings();
  const { state } = useDevicesState();
  const { permission, request } = useNotifyPermission();
  const faster = !!boot && fasterOffered({ push: state?.pushEligible === true, on: boot.settings.phoneMailPush, accounts: boot.accounts });
  const change = async (patch: Parameters<typeof save>[0]) => {
    if (!(await save(patch))) snack.error(t("mobile.settings.saveFailed"));
  };
  const turnOn = async (ask: Ask, withFaster: boolean) => {
    if (ask === "faster") {
      notifyRecord.note({ fasterAnswered: true });
      return change({ phoneMailPush: true });
    }
    const answer = await request();
    // no answer (the module failed): asked again another launch
    if (answer === null || answer === "notDetermined") return;
    const allowed = answer === "granted" || answer === "provisional";
    notifyRecord.note({ answered: true, ...(allowed && withFaster && { fasterAnswered: true }) });
    if (allowed) await change({ notifications: true, ...(withFaster && { phoneMailPush: true }) });
  };
  return { permission, faster, turnOn };
}

/** Whether setup's way to Add your mail goes by the notifications step (`asksInSetup`) */
export function useSetupAsks(preview: boolean): boolean {
  const { which } = useMailbox();
  const { permission } = useNotifyPermission();
  const record = useSyncExternalStore(notifyRecord.subscribe, notifyRecord.read);
  return asksInSetup({ preview, sample: which === "demo", permission, record });
}
