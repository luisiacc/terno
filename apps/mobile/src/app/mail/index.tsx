import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { ThreadList } from "../../ui/thread-list";

const INBOX = { list: { view: "inbox" as const } };

/** The Inbox (design 02-inbox), a page at a time and kept current by the backend's events. */
export default function Inbox() {
  return (
    <>
      <Stack.Screen options={{ title: t("view.inbox") }} />
      <ThreadList source={INBOX} tab="mail" label={t("view.inbox")} empty={t("list.empty.inboxTitle")} />
    </>
  );
}
