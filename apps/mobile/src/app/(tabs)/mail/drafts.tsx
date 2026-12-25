import { listDate, messageDate } from "@terno/client/format";
import type { Draft, ScheduledElsewhere, ScheduledInfo } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack } from "expo-router";
import { useClient } from "../../../client-context";
import { useBoot } from "../../../lib/boot";
import { useDay } from "../../../lib/use-day";
import { composer } from "../../../lib/composer";
import { draftToOpen } from "../../../lib/draft-open";
import { dontSendElsewhere, elsewhereLabel, elsewhereSoonest } from "../../../lib/scheduled-elsewhere";
import { ownSoonest, recipientsOf, scheduledLabel, scheduledNote, scheduledWhen, setScheduledUnlessReply } from "../../../lib/scheduled";
import { scheduledReply, useHeldBackTurn, useScheduledMenu } from "../../../ui/scheduled-menu";
import { HeaderActions } from "../../../ui/header-actions";
import { useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useMailScope } from "../../../lib/mail-scope";
import { useRpc } from "../../../lib/use-rpc";
import { metrics, usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { FailedLine } from "../../../ui/failed-line";
import { RowSurface } from "../../../ui/row-surface";
import { useOwnedMenu } from "../../../ui/menu-store";
import { snack } from "../../../ui/snack-store";
import { type } from "../../../ui/type";

const NONE = {};

type Row = { kind: "heading"; of: "own" | "elsewhere" } | { kind: "own"; send: ScheduledInfo } | { kind: "elsewhere"; send: ScheduledElsewhere } | { kind: "draft"; draft: Draft };

/**
 * The drafts (plan 397 §2), newest first: to whom, the subject and the start of what's written; one opens the composer.
 * Above them, this phone's own scheduled sends (plan 449 §4), soonest first, each with its menu (Send now, a new time,
 * Don't send if they reply, Edit message); then sends another device scheduled (plan 371), whose one act here is Don't send. The list stays
 * mounted from the start, its spinner inside it, and keeps its rows and place while it reads again as a composer closes
 * (plan 400, Astra's review 18): the same connection's list, filtered by the space shown now, never another's.
 */
export default function Drafts() {
  const p = usePalette();
  // the phone's own saves send no event: the list reads again as a composer closes (Astra's step 4 review, 5)
  const touched = useSyncExternalStore(composer.subscribe, composer.touched);
  const sched = useRpc("scheduled.list", NONE, ["scheduled"], 0, true);
  const scheduled = sched.data;
  // and as a draft is scheduled or comes back from it (Codex 7)
  const turn = useHeldBackTurn(scheduled);
  const { data, error, refresh } = useRpc("drafts.list", NONE, ["drafts", "changed"], touched + turn, true);
  // plan 419: the Mail scope's drafts (one account's, a Space's) (another device's sends, plan 371, are its accounts' too)
  const { ids, accountId } = useMailScope();
  const own = ownSoonest(scheduled, ids);
  const elsewhere = elsewhereSoonest(scheduled?.elsewhere).filter((s) => ids === null || ids.includes(s.accountId));
  const drafts = (data ?? []).filter((d) => ids === null || ids.includes(d.accountId)).sort((a, b) => b.updatedAt - a.updatedAt);
  const rows: Row[] = [
    ...(own.length ? [{ kind: "heading", of: "own" } as const] : []),
    ...own.map((send) => ({ kind: "own", send }) as const),
    ...(elsewhere.length ? [{ kind: "heading", of: "elsewhere" } as const] : []),
    ...elsewhere.map((send) => ({ kind: "elsewhere", send }) as const),
    ...drafts.map((draft) => ({ kind: "draft", draft }) as const),
  ];
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.drafts") }} />
      {/* a new message from here is from the scope's account, as the drafts shown are (Astra's review of plan 419, 3) */}
      <HeaderActions compose={{ accountId }} />
      <FlashList
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={styles.content}
        data={rows}
        keyExtractor={rowKey}
        getItemType={(r) => r.kind}
        // what's scheduled couldn't be read: said above the drafts, with Retry (Codex 7)
        ListHeaderComponent={sched.error && !error ? <FailedLine where="list" text={sched.error} onRetry={() => void sched.refresh()} /> : null}
        ListEmptyComponent={
          error ? (
            <FailedLine where="list" text={error} onRetry={() => void refresh()} />
          ) : !data ? (
            <View style={styles.wait}>
              <ActivityIndicator accessibilityLabel={t("mobile.drafts")} />
            </View>
          ) : (
            <Empty inList text={t("list.empty.title")} />
          )
        }
        renderItem={({ item, index }) =>
          item.kind === "heading" ? (
            <Text accessibilityRole="header" style={[type.footnote, styles.heading, { color: p.ink2 }]}>
              {t(item.of === "own" ? "mobile.drafts.scheduled" : "sendLater.elsewhere")}
            </Text>
          ) : item.kind === "own" ? (
            <ScheduledRow send={item.send} first={rows[index - 1]?.kind === "heading"} />
          ) : item.kind === "elsewhere" ? (
            <ElsewhereRow send={item.send} first={rows[index - 1]?.kind === "heading"} />
          ) : (
            <DraftRow draft={item.draft} first={index === 0 || rows[index - 1]?.kind !== "draft"} />
          )
        }
      />
    </>
  );
}

const rowKey = (r: Row): string => (r.kind === "heading" ? `h-${r.of}` : r.kind === "own" ? `s${r.send.draftId}` : r.kind === "elsewhere" ? `e${r.send.sendId}` : `d${r.draft.id}`);

/**
 * This phone's own scheduled send (plan 449 §4): to whom and when (the accent's ink; the danger's after a try that
 * failed), the subject, then one quiet line when something is true of it. A tap opens its menu; its acts are the row's
 * accessibility actions too.
 */
function ScheduledRow({ send, first }: { send: ScheduledInfo; first: boolean }) {
  const p = usePalette();
  const client = useClient();
  const { ids } = useMailScope();
  const menu = useScheduledMenu(send.draftId, ids);
  const to = recipientsOf(send);
  const subject = send.subject || t("common.noSubject");
  const note = scheduledNote(send);
  const acts = send.cancelling
    ? []
    : [
        { name: "sendNow", label: t("sendLater.now") },
        ...(scheduledReply(send) ? [{ name: "unlessReply", label: t("sendLater.unlessReply") }] : []),
        { name: "edit", label: t("sendLater.edit") },
        { name: "menu", label: t("threadMenu.more") },
      ];
  return (
    <RowSurface
      style={styles.row}
      first={first}
      onPress={() => menu.open(send)}
      label={scheduledLabel(send)}
      actions={acts}
      onAction={(e) => {
        const name = e.nativeEvent.actionName;
        if (name === "sendNow") menu.sendNow(send);
        else if (name === "edit") menu.edit(send);
        else if (name === "unlessReply") void setScheduledUnlessReply(client, send.draftId, !send.unlessReply).then((error) => error && snack.error(error));
        else if (name === "menu") menu.open(send);
      }}
    >
      <View style={styles.l1}>
        <Text numberOfLines={1} style={[type.headline, styles.to, { color: p.ink }]}>
          {to || subject}
        </Text>
        <Text style={[type.subhead, { color: send.error || send.unsure ? p.danger : p.accent }]}>{scheduledWhen(send)}</Text>
      </View>
      {to ? (
        <Text numberOfLines={1} style={[type.subhead, { color: p.inkRead }]}>
          {subject}
        </Text>
      ) : null}
      {note ? <Text style={[type.subhead, { color: note.danger ? p.danger : p.ink2 }]}>{note.text}</Text> : null}
    </RowSurface>
  );
}

/** Another device's send: to whom, when, the subject; a tap offers Don't send, the only thing done to it from here. */
function ElsewhereRow({ send, first }: { send: ScheduledElsewhere; first: boolean }) {
  const p = usePalette();
  const client = useClient();
  const menu = useOwnedMenu(send.sendId);
  const to = send.to.map((a) => a.name || a.email).join(", ");
  const subject = send.subject || t("common.noSubject");
  const when = messageDate(send.sendAt);
  const dontSend = async () => {
    const said = await dontSendElsewhere(client, send.sendId);
    if (said?.error) snack.error(said.text);
    else if (said) snack.show(said.text);
  };
  const offer = () => menu([{ key: "dontSend", label: t("sendLater.dontSend"), icon: "close", destructive: true, onPress: () => void dontSend() }], subject);
  return (
    <RowSurface
      style={styles.row}
      first={first}
      onPress={offer}
      label={elsewhereLabel(send, when)}
      actions={[{ name: "dontSend", label: t("sendLater.dontSend") }]}
      onAction={(e) => e.nativeEvent.actionName === "dontSend" && void dontSend()}
    >
      <View style={styles.l1}>
        <Text numberOfLines={1} style={[type.headline, styles.to, { color: p.ink }]}>
          {to || subject}
        </Text>
        <Text style={[type.subhead, { color: p.ink2 }]}>{when}</Text>
      </View>
      {to ? (
        <Text numberOfLines={1} style={[type.subhead, { color: p.inkRead }]}>
          {subject}
        </Text>
      ) : null}
      {/* the device that claimed it went quiet (Astra's review 15) */}
      {send.unsure ? <Text style={[type.subhead, { color: p.danger }]}>{t("sendLater.unsure")}</Text> : null}
    </RowSurface>
  );
}

function DraftRow({ draft, first }: { draft: Draft; first: boolean }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const day = useDay();
  const { ids } = useMailScope();
  // as stored now: the row may be older than a save made since, or one kept while the list read again (draft-open)
  const open = async () => {
    const next = draftToOpen(await client.call("drafts.list", {}).catch(() => null), draft.id);
    if (next.kind === "open") void composer.open(client, { kind: "draft", draft: next.draft }, boot?.accounts ?? [], ids);
    else snack.error(t(next.kind === "gone" ? "mobile.drafts.gone" : "mobile.drafts.openFailed"));
  };
  const to = draft.to.map((a) => a.name || a.email).join(", ");
  const subject = draft.subject || t("common.noSubject");
  return (
    <RowSurface style={styles.row} first={first} onPress={() => void open()} label={[to, subject, draft.bodyText.slice(0, 120)].filter(Boolean).join(", ")}>
      <View style={styles.l1}>
        <Text numberOfLines={1} style={[type.headline, styles.to, { color: p.ink }]}>
          {to || subject}
        </Text>
        <Text style={[type.subhead, { color: p.ink2 }]}>{listDate(draft.updatedAt, day)}</Text>
      </View>
      {to ? (
        <Text numberOfLines={1} style={[type.subhead, { color: p.inkRead }]}>
          {subject}
        </Text>
      ) : null}
      <Text numberOfLines={2} style={[type.subhead, { color: p.ink2 }]}>
        {draft.bodyText.trim()}
      </Text>
    </RowSurface>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 80 },
  heading: { paddingHorizontal: metrics.gutter, paddingTop: 12, paddingBottom: 6 },
  row: { paddingHorizontal: metrics.gutter, paddingVertical: 12, gap: 1 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  to: { flex: 1 },
});
