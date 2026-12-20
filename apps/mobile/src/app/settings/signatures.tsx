import { usedFor } from "@terno/client/signature-list";
import { sameSender, senderChoices, signaturePreview, type AccountPatch, type Signature } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { Fragment } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useClient } from "../../client-context";
import { useBoot } from "../../lib/boot";
import { useWatched, useWriting } from "../../lib/use-writing";
import { notStored } from "../../lib/writing-edit";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { menuSheet, type MenuEntry } from "../../ui/menu-store";
import { snack } from "../../ui/snack-store";

/**
 * Settings → Signatures (plan 382 §4): yours, each with where it's used and its own page, New Signature; then each
 * address's choice (an account's own and its aliases': plan 504) for new messages and for replies and forwards, as
 * Settings → Accounts has it on the desktop.
 */
export default function Signatures() {
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const lists = useWriting();
  const list = useWatched(lists.signatureCells.list);
  // a new one whose first save failed stays here, to open and fix or discard (Astra's review, 6)
  const unsaved = notStored(list, useWatched(lists.signatureCells.unsaved));
  if (!boot || !list) return <Loading label={t("settings.tab.signatures")} />;
  const open = (id: string | null) => router.push({ pathname: "/settings/signature", params: id ? { id } : {} } as Href);
  const nameOf = (id: string | null) => (id === null ? t("account.signature.none") : (list.find((s) => s.id === id)?.name || t("signatures.untitled")));
  const choose = (accountId: number, mode: "new" | "reply", current: string | null, patch: (id: string | null) => Pick<AccountPatch, "signatureNew" | "signatureReply" | "aliasSignature">) =>
    menuSheet.open(
      [null, ...list].map(
        (s: Signature | null): MenuEntry => ({
          key: s?.id ?? "none",
          label: s ? s.name || t("signatures.untitled") : t("account.signature.none"),
          checked: current === (s?.id ?? null),
          onPress: () => void client.call("accounts.update", { id: accountId, ...patch(s?.id ?? null) }).catch((e: unknown) => snack.error(t("mobile.categories.saveFailed", { error: e instanceof Error ? e.message : String(e) }))),
        }),
      ),
      t(mode === "new" ? "account.signatureNew" : "account.signatureReply"),
    );
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.signatures") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section title={t("signatures.yours")} note={list.length || unsaved.length ? undefined : t("signatures.empty")}>
          {list.map((s, i) => (
            <Row key={s.id} first={i === 0} label={s.name || t("signatures.untitled")} lines={[signaturePreview(s), usedFor(s, boot.accounts)].filter((x): x is string => !!x).map((text) => ({ text }))} accessory={{ kind: "next" }} hint={t("signatures.edit", { name: s.name || t("signatures.untitled") })} onPress={() => open(s.id)} />
          ))}
          {unsaved.map((u, i) => (
            <Row key={u.id} first={list.length === 0 && i === 0} label={u.name || t("signatures.untitled")} lines={[{ text: t("snippets.status.failed") }]} tone="danger" accessory={{ kind: "next" }} hint={t("signatures.edit", { name: u.name || t("signatures.untitled") })} onPress={() => open(u.id)} />
          ))}
          <Row first={list.length === 0 && unsaved.length === 0} label={t("signatures.new")} tone="accent" onPress={() => open(null)} />
        </Section>
        {list.length > 0 &&
          boot.accounts.map((a) => (
            <Fragment key={a.id}>
              <Section title={a.email}>
                <Row first label={t("account.signatureNew")} value={nameOf(a.signatureNew)} accessory={{ kind: "next" }} onPress={() => choose(a.id, "new", a.signatureNew, (id) => ({ signatureNew: id }))} />
                <Row first={false} label={t("account.signatureReply")} value={nameOf(a.signatureReply)} accessory={{ kind: "next" }} onPress={() => choose(a.id, "reply", a.signatureReply, (id) => ({ signatureReply: id }))} />
              </Section>
              {senderChoices(a).map((alias) => (
                <Section key={alias.ref} title={alias.email}>
                  {(["new", "reply"] as const).map((mode, i) => {
                    const current = a.aliasSignatures?.find((s) => sameSender(s.email, alias.ref) && s.mode === mode)?.id ?? null;
                    return <Row key={mode} first={i === 0} label={t(mode === "new" ? "account.signatureNew" : "account.signatureReply")} value={nameOf(current)} accessory={{ kind: "next" }} onPress={() => choose(a.id, mode, current, (id) => ({ aliasSignature: { email: alias.ref, mode, id } }))} />;
                  })}
                </Section>
              ))}
            </Fragment>
          ))}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
