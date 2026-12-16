import type { Watched } from "@terno/client/autosaved-list";
import { weekStartFor } from "@terno/client/calendar/view";
import type { RpcLike } from "@terno/client/rpc";
import { localeTag } from "@terno/i18n";
import { useSyncExternalStore } from "react";
import { useClient } from "../client-context";
import { snack } from "../ui/snack-store";
import { phoneCalendar, type PhoneCalendar } from "./calendar";
import { haptic } from "./haptics";

/** each connection's Calendar (`lib/calendar`): a mailbox opened again starts its own */
const models = new WeakMap<object, PhoneCalendar>();

export function calendarFor(client: RpcLike): PhoneCalendar {
  let model = models.get(client);
  if (!model) {
    model = phoneCalendar(client, {
      said: (text, undo) => {
        // a change made (a save, a delete) is felt as the neighbours' acts are (plan 437)
        if (undo !== undefined) haptic.act();
        snack.show(text, undo ?? null);
      },
      error: (text) => void snack.error(text),
      zone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      weekStart: () => weekStartFor(localeTag()),
    });
    models.set(client, model);
  }
  return model;
}

/** the open connection's Calendar */
export const useCalendar = (): PhoneCalendar => calendarFor(useClient());

/** a cell's value, drawn again when it changes */
export const useCell = <T>(c: Watched<T>): T => useSyncExternalStore(c.subscribe, c.get);
