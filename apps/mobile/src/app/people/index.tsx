import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { Empty } from "../../ui/empty";

export default function People() {
  return (
    <>
      <Stack.Screen options={{ title: t("people.title") }} />
      <Empty text={t("people.empty")} />
    </>
  );
}
