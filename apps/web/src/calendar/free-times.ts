// Plan 475 §6.3: "Insert free times…" in a draft. The palette's page lists the user's free stretches over the coming
// week (`@terno/client/calendar/availability`), and a pick goes into the draft at the caret as plain text: the user's to
// edit, never sent by itself. Read each time the page opens, so it's never an old answer.

import { freeTimes, type FreeTimes, type Stretch } from "@terno/client/calendar/availability";
import { t } from "@terno/i18n";
import { useEffect, useState } from "react";
import { controllerFor } from "~/components/composer/controller";
import { useDrafts } from "~/lib/drafts";
import { snack } from "~/lib/snack";
import { windowAccounts } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { freeTimeText } from "./format";

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The free stretches, read while `active` (the palette on its page); null until the read is back. */
export function useFreeTimes(active: boolean): FreeTimes | null {
  const [found, setFound] = useState<FreeTimes | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setFound(null);
    freeTimes(client, { now: Date.now(), zone: zone(), scope: windowAccounts() }).then(
      (r) => live && setFound(r),
      () => {
        if (!live) return;
        setFound({ kind: "free", slots: [] });
        snack.error(t("palette.freeTimes.failed"));
      },
    );
    return () => {
      live = false;
    };
  }, [active]);
  return found;
}

/** The text a pick puts in the draft: one stretch a line. */
export const freeTimesText = (slots: readonly Stretch[]): string => slots.map(freeTimeText).join("\n");

/** Puts the stretches into a draft on screen at its caret. False when it can't take them now (gone, sending, no editor). */
export function insertFreeTimes(key: string, slots: readonly Stretch[]): boolean {
  const d = useDrafts.getState().drafts[key];
  const c = controllerFor(key);
  if (!d || d.sending || !c || !slots.length) return false;
  return c.insertSnippet("", freeTimesText(slots), {}) !== null;
}
