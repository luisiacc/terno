import type { CalendarInfo } from "@terno/core";
import type { ParamsOf } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { client } from "~/rpc/connection";
import { snack } from "~/lib/snack";
import { actBegan } from "./calendar-act";
import { calendar } from "./state";

const failed = () => snack.error(t("calendar.preferenceFailed"));

export function updateCalendar(id: number, patch: { color?: string; visible?: boolean }) {
  if (patch.visible !== undefined) actBegan();
  void client.call("calendar.updateCalendar", { id, ...patch }).catch(failed);
}

/** The calendars this window shows, in their new order: shown at once, and back as it was should it not be saved. */
export function reorderCalendars(ids: readonly number[]) {
  const order = calendar.previewOrder(ids);
  void client.call("calendar.reorder", { ids: [...ids] }).then(() => order.finish(true), () => {
    order.finish(false);
    snack.error(t("sidebar.reorder.failed"));
  });
}

export type CalendarSelection = ParamsOf<"calendar.setVisibility">["only"];

export function setCalendarVisibility(calendars: readonly CalendarInfo[], only: CalendarSelection) {
  actBegan();
  void client.call("calendar.setVisibility", { ids: calendars.map((c) => c.id), only }).catch(failed);
}
