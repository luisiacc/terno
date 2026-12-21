// Plan 529: a date and time typed in a new event's title, shown as a preview and never written to the draft until taken.
import type { Editing } from "@terno/client/calendar/editing";
import { quickEntry } from "@terno/client/calendar/quick-entry";
import { useMemo } from "react";
import { useApp } from "~/state/app";

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function useSuggestion(editing: Editing | null) {
  const minutes = useApp((s) => s.settings?.calendarDefaults?.duration);
  const draft = editing?.event ? null : editing?.draft;
  return useMemo(() => {
    if (!draft || draft.sourceMessageId || draft.location || draft.repeat || draft.title.length >= 300) return null;
    return quickEntry(draft.title, Date.now(), draft.start.kind === "zoned" ? draft.start.zone : deviceZone(), minutes);
  }, [draft, minutes]);
}
