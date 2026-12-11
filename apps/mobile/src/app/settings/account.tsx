import { accountStatus, accountTroubled, needsSignIn, serviceLabel } from "@terno/client/account-status";
import { aiFeaturesOffered } from "@terno/client/ai-offer";
import { signInMethod } from "@terno/core";
import { t } from "@terno/i18n";
import { windowLabel } from "@terno/client/sync-window";
import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, Linking, ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { useBoot } from "../../lib/boot";
import { haptic } from "../../lib/haptics";
import { useMailbox } from "../../lib/mailbox-context";
import { accountEdits, type AccountEdit } from "../../lib/account-edits";
import { aiOffer } from "../../lib/offer";
import { accountRows } from "../../lib/settings";
import { connectAccount, GOOGLE_PERMISSIONS, removeAccount } from "../../lib/sign-in";
import { markOf, usePalette } from "../../theme";
import { SavedField } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → Accounts → an account (plan 379 §6): its diamond, address, service and how it's doing; Sign In Again when
 * it needs it (the system's sheet, as Welcome); Remove Account after the system's confirm. One act at a time; an account
 * that goes while shown takes the page back with it, and the last one's removal brings Welcome (Neon 11). Where the AI
 * features are offered, its Use AI and Show in “What matters” switches (plan 211, plan 380 §7).
 * Plan 383 §3: the desktop's parts as sections: its name, sender name and color; how much mail it downloads and whether
 * it's in the all-accounts Inbox; its AI (with follow-ups); its connection. Each change shows at once (`accountEdits`).
 */
export default function AccountPage() {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const { which } = useMailbox();
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = boot?.accounts.find((a) => String(a.id) === id) ?? null;
  const [busy, setBusy] = useState<"signIn" | "remove" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // every change shows at once, the newest per field, until the backend has it (Neon's review, 6)
  const [edits] = useState(() => accountEdits((accountId, patch) => client.call("accounts.update", { id: accountId, ...patch })));
  useSyncExternalStore(edits.subscribe, edits.version);

  // gone (removed here or elsewhere): back to the list, or out of Settings when it was the last
  const gone = boot !== null && account === null;
  const last = boot?.accounts.length === 0;
  useEffect(() => {
    if (!gone) return;
    if (last) router.dismissAll();
    else if (router.canGoBack()) router.back();
  }, [gone, last, router]);

  if (!boot || !account) return <Loading label={t("settings.tab.accounts")} />;
  const shown = edits.shown(account);
  const sample = which === "demo";
  const method = signInMethod(account.kind);

  const signIn = async () => {
    if (method === "password") return;
    setBusy("signIn");
    setProblem(null);
    const result = await connectAccount(client, method, account.id);
    setBusy(null);
    // confirmed, as the first connection is (plan 400, Astra's review, 23); a sign-in closed or refused is silent
    if (result.kind === "connected") {
      haptic.success();
      snack.show(t("account.reconnected", { email: account.email }));
    } else if (result.kind === "failed") setProblem(result.error.message);
  };

  const remove = async () => {
    setBusy("remove");
    const result = await removeAccount(client, account.id);
    if (result.kind === "failed") {
      setBusy(null);
      return snack.error(t("mobile.account.removeFailed", { email: account.email, error: result.error.message }));
    }
    // the system's alert, as it outlives this page and the last account's Welcome alike
    if (result.googleFailed)
      Alert.alert(t("account.removed"), t("account.removed.googleFailedHint"), [
        { text: t("mobile.ok"), style: "cancel" },
        { text: t("account.removed.googleOpen"), onPress: () => void Linking.openURL(GOOGLE_PERMISSIONS) },
      ]);
    else snack.show(t("account.removed"));
  };

  // plan 211's per-account switches, where the AI features are offered at all (plan 380 §7)
  const rows = accountRows(shown, boot.accounts.length, aiFeaturesOffered(aiOffer(boot)));
  /** saved, or said why not (a snack: it outlives the page) */
  const save = async (patch: AccountEdit, setting: string): Promise<boolean> => {
    const error = await edits.edit(account.id, patch);
    if (error) snack.error(t("mobile.account.saveFailed", { setting, error: error.message || t("mobile.settings.saveFailed") }));
    return error === null;
  };
  const saveName = async (text: string) => {
    if (!text.trim()) {
      snack.error(t("settings.nameEmpty"));
      return false;
    }
    return save({ displayName: text.trim() }, t("account.name"));
  };

  const confirmRemove = () =>
    Alert.alert(t("account.remove.title", { email: account.email }), t(account.kind === "gmail" ? "mobile.account.removeBodyGoogle" : "mobile.account.removeBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("account.remove.confirm"), style: "destructive", onPress: () => void remove() },
    ]);

  return (
    <>
      <Stack.Screen options={{ title: account.displayName || account.email }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section>
          <Row
            first
            lead={<View style={[styles.diamond, { backgroundColor: markOf(p, account.color) }]} />}
            label={account.email}
            lines={[{ text: serviceLabel(account.kind) }, { text: problem ?? accountStatus(account, Date.now()), danger: problem !== null || accountTroubled(account) }]}
          />
        </Section>
        <Section note={t("account.sender.hint")}>
          <SavedField first label={t("account.name")} hint={t("mobile.account.nameHint")} value={shown.displayName} save={saveName} autoCapitalize="words" />
          <SavedField first={false} label={t("account.sender")} value={shown.senderName} save={(text) => save({ senderName: text.trim() }, t("account.sender"))} autoCapitalize="words" textContentType="name" />
          <Row first={false} label={t("settings.color")} lead={<View style={[styles.diamond, { backgroundColor: markOf(p, shown.color) }]} />} accessory={{ kind: "next" }} onPress={() => router.push({ pathname: "/settings/account-color", params: { id } } as Href)} />
        </Section>
        <Section title={t("account.part.mailbox")} note={rows.allInbox ? t("account.allInbox.hint") : undefined}>
          <Row first label={t("account.window.label")} value={shown.syncWindowDays === null ? t("mobile.window.general") : windowLabel(shown.syncWindowDays)} accessory={{ kind: "next" }} onPress={() => router.push({ pathname: "/settings/sync-window", params: { account: id } } as Href)} />
          {rows.allInbox && <Row first={false} label={t("account.allInbox")} accessory={{ kind: "switch", on: shown.unified !== false, onChange: (unified) => void save({ unified }, t("account.allInbox")) }} />}
        </Section>
        {rows.ai && (
          <Section title={t("account.part.ai")} note={t("mobile.ai.accountNote")}>
            <Row first label={t("account.ai")} accessory={{ kind: "switch", on: shown.ai !== false, onChange: (on) => void save({ ai: on }, t("account.ai")) }} />
            <Row first={false} label={t("account.feed")} accessory={{ kind: "switch", on: shown.feed !== false, onChange: (on) => void save({ feed: on }, t("account.feed")) }} />
            {rows.followups && <Row first={false} label={t("account.followups")} lines={[{ text: t("account.followups.hint") }]} accessory={{ kind: "switch", on: shown.followups !== false, onChange: (on) => void save({ followups: on }, t("account.followups")) }} />}
          </Section>
        )}
        {sample ? (
          <Section note={t("mobile.account.sample")} />
        ) : (
          <>
            {needsSignIn(account) && (method !== "password" || boot.host.capabilities.imap) && (
              <Section>
                {/* plan 387: a password account types its password again on its own page (the account and its queue stay) */}
                <Row first label={t("account.signInAgain")} value={busy === "signIn" ? "…" : undefined} accessory={{ kind: "next" }} disabled={busy !== null} onPress={method === "password" ? () => router.push({ pathname: "/settings/add-account-imap", params: { account: id } } as Href) : () => void signIn()} />
              </Section>
            )}
            <Section>
              <Row first label={t("account.remove")} tone="danger" value={busy === "remove" ? "…" : undefined} disabled={busy !== null} onPress={confirmRemove} />
            </Section>
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  diamond: { width: 10, height: 10, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
});
