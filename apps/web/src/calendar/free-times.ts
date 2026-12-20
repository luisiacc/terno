// Plan 475 §6.3: "Insert free times…" in a draft. The palette's page lists the user's free stretches over the coming
// week (`@terno/client/calendar/availability`), and a pick goes into the draft at the caret as plain text: the user's to
// edit, never sent by itself. Read each time the page opens, so it's never an old answer.

import { freeTimes, type FreeTimes, type SlotRequest, type Stretch } from "@terno/client/calendar/availability";
import { useEffect, useMemo, useState } from "react";
import { controllerFor } from "~/components/composer/controller";
import { useDrafts } from "~/lib/drafts";
import { spaceKey, windowAccounts } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import type { WorkDay } from "@terno/core";
import { getApp, useApp, type AppState } from "~/state/app";
import { timesText } from "@terno/client/scheduling";
import type { LocaleId } from "@terno/i18n";

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What the page shows: the stretches, why there are none, or that the calendar couldn't be read. */
export type FreeTimesShown = (FreeTimes & { refreshing?: boolean }) | { kind: "failed" };

/**
 * The free stretches, read while `active` (the palette on its page), and again whenever the calendar changes (an event
 * here or in another window, a calendar hidden, Calendar off) or the window's space does, so a row is never an old answer
 * (Astra's review #4). Null until the read is back.
 */
export function useFreeTimes(active: boolean, request?: SlotRequest, override = false): FreeTimesShown | null {
  const workDays = useWorkingDays(active && !override);
  const [loaded, loadedRequest] = useState({ request, workDays });
  const [found, setFound] = useState<FreeTimesShown | null>(null);
  const space = useApp((s) => active ? spaceKey(s) : null);
  useEffect(() => {
    if (!active) return setFound(null);
    loadedRequest({ request, workDays });
    let asked = 0;
    const read = () => {
      const ask = ++asked;
      // Preserve cmdk's highlighted slot through a same-space refresh, but don't act on it until confirmed.
      if (ask === 1) setFound(null);
      else setFound((last) => last?.kind === "free" ? { ...last, refreshing: true } : null);
      freeTimes(client, { now: Date.now(), zone: zone(), scope: windowAccounts(), request, workDays, explain: !!request }).then(
        (r) => ask === asked && setFound(r),
        () => ask === asked && setFound({ kind: "failed" }),
      );
    };
    read();
    const off = client.on("calendar", read);
    return () => {
      asked = -1;
      off();
    };
  }, [active, space, request, workDays]);
  return loaded.request === request && loaded.workDays === workDays ? found : null;
}

export function useWorkingDays(active = true) {
  // Settings arrive as full snapshots. Unrelated changes must not rerun an availability query.
  const select = useMemo(() => {
    let previous: WorkDay[] | undefined;
    return (s: AppState) => {
      const hours = active && s.settings?.calendarWorkHours;
      const days = hours && hours.enabled ? hours.days : undefined;
      if (days !== previous && JSON.stringify(days) !== JSON.stringify(previous)) previous = days;
      return previous;
    };
  }, [active]);
  return useApp(select);
}

/** Times as text, a line each, with the zone they're in. `language`: the email's they answer. */
export const freeTimesText = (slots: readonly Stretch[], language?: LocaleId): Promise<string> => timesText(slots, zone(), language);

/** Puts the stretches into a draft on screen, on lines of their own where its caret is. False when it can't take them now (gone, sending, no editor). */
export async function insertFreeTimes(key: string, slots: readonly Stretch[], asked?: { intro?: string; language?: LocaleId } | null): Promise<boolean> {
  if (!slots.length) return false;
  const text = await freeTimesText(slots, asked?.language);
  // Calendar turned off while the page was open: its rows no longer say anything (Astra's review #4)
  if (getApp().settings?.calendarEnabled !== true) return false;
  const d = useDrafts.getState().drafts[key];
  const c = controllerFor(key);
  if (!d || d.sending || !c) return false;
  return c.insertSnippet("", (asked?.intro ? asked.intro + "\n" : "") + text, {}, { ownLines: true }) !== null;
}
