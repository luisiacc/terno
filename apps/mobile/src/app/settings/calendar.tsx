import { calendarColor } from "@terno/client/calendar/format";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { useBoot, useChangeSettings } from "../../lib/boot";
import { providerName } from "../../lib/calendar";
import { useRpc } from "../../lib/use-rpc";
import { calendarMark, usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → Calendar on the phone (plan 475 stage 5): Use Calendar, this device's own (the Calendar tab shows while it's
 * on), and while it's on the calendars, each shown in the tab or not (`calendar.updateCalendar`), with the provider it
 * mirrors or Read only under its name. Connecting an account's calendars, naming one and importing are the desktop's.
 */
export default function CalendarSettings() {
  const p = usePalette();
  const boot = useBoot();
  const save = useChangeSettings();
  const client = useClient();
  const on = boot?.settings.calendarEnabled === true;
  const { data: state, refresh } = useRpc("calendar.state", on ? {} : null, ["calendar"]);
  if (!boot) return <Loading label={t("settings.tab.calendar")} />;
  const turn = (calendarEnabled: boolean) => void save({ calendarEnabled }).then((ok) => ok || snack.error(t("mobile.settings.saveFailed")));
  const show = (id: number, visible: boolean) =>
    void client.call("calendar.updateCalendar", { id, visible }).then(
      () => refresh(),
      (e: unknown) => snack.error(e instanceof Error ? e.message : String(e)),
    );
  const calendars = on ? (state?.calendars ?? []) : [];
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.calendar") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section note={t("mobile.calendar.hint")}>
          <Row first label={t("settings.calendar.use")} accessory={{ kind: "switch", on, onChange: turn }} />
        </Section>
        {calendars.length > 0 && (
          <Section title={t("settings.calendar.calendars")}>
            {calendars.map((c, i) => {
              // the provider it mirrors, and Read only where Terno can't change it
              const under = [providerName(c), c.writable ? null : t("mobile.calendar.readonly")].filter(Boolean).join(" · ");
              return (
                <Row
                  key={c.id}
                  first={i === 0}
                  label={c.name}
                  name={t("settings.calendar.show", { name: c.name })}
                  lead={<View style={[styles.dot, { backgroundColor: calendarMark(p, calendarColor(c, boot.accounts)) }]} />}
                  lines={under ? [{ text: under }] : []}
                  accessory={{ kind: "switch", on: c.visible, onChange: (visible) => show(c.id, visible) }}
                />
              );
            })}
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  dot: { width: 12, height: 12, borderRadius: 6 },
});
