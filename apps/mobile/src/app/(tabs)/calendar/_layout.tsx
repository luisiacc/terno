import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect } from "react";
import { useClient } from "../../../client-context";
import { useBoot } from "../../../lib/boot";
import { calendarRunning } from "../../../lib/calendar";
import { useSpace } from "../../../lib/space";
import { useCalendar } from "../../../lib/use-calendar";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { ROOT_FIRST, TabStack } from "../../../ui/stack";

export const unstable_settings = ROOT_FIRST;

/**
 * Plan 475 stage 5: the Calendar tab's stack, and what runs while the tab is in front (its event sheet included): the
 * engine reads and listens, and the backend keeps connected calendars up to date (`calendar.showing`). Nothing of it runs
 * on the other tabs, or while Calendar is off here (the tab isn't shown then; one in front when it's turned off goes).
 * The event is a sheet over the tab (iOS's page sheet), never a push.
 */
export default function CalendarStack() {
  const client = useClient();
  const calendar = useCalendar();
  const router = useRouter();
  const on = useBoot()?.settings.calendarEnabled === true;
  const reduced = useReduceMotion();
  const space = useSpace();
  useEffect(() => calendar.setScope(space.ids), [calendar, space.ids]);
  useFocusEffect(
    useCallback(() => {
      if (!on) {
        router.navigate("/");
        return;
      }
      return calendarRunning(client, calendar);
    }, [on, client, calendar, router]),
  );
  return (
    <TabStack>
      <Stack.Screen name="event" options={{ presentation: "modal", ...(reduced ? { animation: "none" } : {}) }} />
    </TabStack>
  );
}
