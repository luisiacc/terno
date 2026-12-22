import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Mail } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useState } from "react";
import { openedByKey } from "~/lib/input-way";
import { client } from "~/rpc/connection";
import { openInstance, useCalendar, useEditing, useInvitationCheck, useScopedCalendars } from "./state";

// Invitations belong to the whole series. Persist only IDs and recheck the
// current state in this space before showing any details.
const needsReview = (state?: string) => state === "unsent" || state === "changed";
type Pending = { id: number; calendarId: number };
const key = "terno.calendar.pendingUpdates";
function read(): Pending[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(ids)) return ids.filter((v) => Number.isSafeInteger(v?.id) && Number.isSafeInteger(v?.calendarId)).slice(0, 50);
  } catch { /* storage unavailable */ }
  return [];
}

export function PendingUpdates() {
  const [ids, setIds] = useState(read);
  const calendars = useScopedCalendars();
  const instances = useCalendar((s) => s.instances);
  const revision = useCalendar((s) => s.state.revision);
  const [verified, setVerified] = useState<(Pending & { title: string; unsent: boolean })[]>([]);
  // (one dragged with no card open keeps its row)
  const current = useEditing(({ editing: e }) => (e?.background ? undefined : e?.event?.seriesId ?? e?.event?.id));
  // Plan 536: a row opens its room as its event closes, and closes it as that opens; by a key, at once.
  const [turn, setTurn] = useState({ current, keyed: false });
  if (turn.current !== current) setTurn({ current, keyed: openedByKey() });
  // the ones left from before are there as the calendar opens
  const [here] = useState(() => new Set(ids.map((v) => v.id)));
  useEffect(() => {
    const reload = (e: StorageEvent) => { if (e.key === key) setIds(read()); };
    const track = ({ id, calendarId }: Pending, changed: boolean) => {
      setIds((old) => {
        if (old.some((v) => v.id === id) === changed) return old;
        return changed ? [{ id, calendarId }, ...old].slice(0, 50) : old.filter((v) => v.id !== id);
      });
    };
    window.addEventListener("storage", reload);
    const off = useEditing.subscribe(({ editing }, previous) => {
      const event = editing?.event;
      if (!event || event === previous.editing?.event) return;
      track({ id: event.seriesId ?? event.id, calendarId: event.calendarId }, needsReview(event.invites?.state));
    });
    const recheck = useInvitationCheck.subscribe((item) => { if (item) track(item, true); });
    return () => { recheck(); off(); window.removeEventListener("storage", reload); };
  }, []);
  useEffect(() => {
    try {
      if (JSON.stringify(ids) !== JSON.stringify(read())) localStorage.setItem(key, JSON.stringify(ids));
    } catch { /* keep the reminder for this session */ }
  }, [ids]);
  useEffect(() => {
    if (!ids.length) return;
    let active = true;
    const visible = ids.filter((v) => calendars.some((c) => c.id === v.calendarId && c.visible));
    void Promise.all(visible.map(async (v) => {
      const event = await client.call("calendar.event", { id: v.id });
      return event?.calendarId === v.calendarId && needsReview(event.invites?.state) ? { ...v, title: event.title, unsent: event.invites?.state === "unsent" } : null;
    })).then((result) => {
      if (active) setVerified(result.filter((v) => v !== null));
    }).catch(() => {});
    return () => { active = false; };
  }, [ids, calendars, revision]);
  if (!ids.length) return null;
  // (the space above a row is in its room, so what's under it moves once)
  return <div className={cn("-mt-4 flex flex-col", turn.keyed && "*:transition-none")}>{verified.map(({ id, calendarId, title, unsent }) => {
    if (!ids.some((v) => v.id === id) || !calendars.some((c) => c.id === calendarId && c.visible)) return null;
    const event = instances.find((i) => i.eventId === id) ?? { eventId: id, occurrenceKey: "", recurring: false };
    // Keep the keyboard opener mounted so closing the editor can return focus.
    return <div key={id} className={cn("grid grid-rows-[1fr] duration-base ease-motion",
      // (shown, it's there for the focus at once)
      current === id ? "invisible grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity,visibility]" : "transition-[grid-template-rows,opacity]", !here.has(id) && "starting:grid-rows-[0fr] starting:opacity-0")}>
      <div className="flex min-h-0 flex-col overflow-clip [overflow-clip-margin:3px]"><Button size="sm" variant="ghost" surface="sidebar" data-testid="calendar-pending-update"
      className="mt-4 h-auto justify-start px-2 py-1.5 text-start" onClick={(e) => void openInstance(event, { keyboard: !e.detail })}>
      <Mail aria-hidden className="size-[1.15em] shrink-0 text-sidebar-muted" />
      <span className="min-w-0 truncate">{title || t("calendar.untitled")}
        <span className="block truncate text-xs text-sidebar-muted">{t(unsent ? "calendar.reviewInvitation" : "calendar.reviewUpdate")}</span>
      </span>
    </Button></div></div>;
  })}</div>;
}
