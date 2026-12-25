import { t } from "@terno/i18n";
import * as Application from "expo-application";
import { Platform } from "react-native";
import { useClient } from "../client-context";
import { lifecycleNative } from "../host/lifecycle-native";
import { wakeRecord } from "../host/wake-record";
import { useBoot } from "../lib/boot";
import { useCopied } from "../lib/copy";
import { useDevicesState } from "../lib/pro";
import { wakeDetails } from "../lib/wake-log";
import { Row, Section } from "./grouped";

/**
 * Plan 540 stage 0: what iOS and Terno did about notifications lately, copied with one press for a report, as the
 * connection line's details (plan 451). Asked and read only when pressed.
 */
export function NotifyDetails() {
  const client = useClient();
  const boot = useBoot();
  const { state } = useDevicesState();
  const { said, copy, failed } = useCopied();
  const port = lifecycleNative();
  if (!boot || !port) return null;
  const press = async () => {
    const [permission, background, sync, accounts] = await Promise.all([
      port.permission().catch(() => null),
      port.backgroundStatus?.().catch(() => null) ?? null,
      client.call("sync.details", {}).catch(() => null),
      client.call("app.bootstrap", {}).then((b) => b.accounts, () => boot.accounts),
    ]);
    const s = boot.settings;
    copy(
      wakeDetails({
        now: Date.now(),
        app: `${Application.nativeApplicationVersion ?? "?"} (${Application.nativeBuildVersion ?? "?"})`,
        os: `${Platform.OS} ${Platform.Version}`,
        permission,
        background,
        settings: { notifications: s.notifications, preview: s.notificationPreview, fasterChecks: s.phoneMailPush },
        push: sync?.push ?? null,
        pro: boot.plan?.plan.tier === "pro",
        devices: state?.status ?? null,
        accounts: accounts.map((a) => ({ kind: a.kind, lastSyncAt: a.syncState.lastSyncAt })),
        wakes: wakeRecord.read(),
      }),
    );
  };
  return (
    <Section note={t("mobile.settings.notify.details.hint")}>
      <Row first label={said ?? t("mobile.settings.notify.details")} tone="accent" onPress={() => void press().catch(failed)} />
    </Section>
  );
}
