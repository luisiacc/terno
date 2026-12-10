import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { Empty } from "../../ui/empty";

export default function WhatMatters() {
  return (
    <>
      <Stack.Screen options={{ title: t("today.title") }} />
      <Empty text={t("today.empty")} />
    </>
  );
}
