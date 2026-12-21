// Plan 529: a date and time typed in a new event's title, shown as a preview and never written to the draft until taken.
import type { Editing } from "@terno/client/calendar/editing";
import { useMemo } from "react";
import { useApp } from "~/state/app";
import { suggestionFor, useEventForm } from "./state";

export function useSuggestion(editing: Editing | null) {
  const minutes = useApp((s) => s.settings?.calendarDefaults?.duration);
  const timed = useEventForm((s) => s.timed);
  return useMemo(() => suggestionFor(editing, minutes, timed), [editing, minutes, timed]);
}
