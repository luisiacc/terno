import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Mail } from "@terno/ui/icons";
import { useEffect, useState } from "react";
import { client } from "~/rpc/connection";
import { openInstance, useCalendar, useEditing } from "./state";

// Remember only IDs. The visible range supplies the title and occurrence. A fresh
// read checks whether an Undo, delivery or another window already resolved it.
const key = "terno.calendar.pendingUpdates";
function read(): number[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(ids)) return ids.filter(Number.isSafeInteger).slice(0, 50);
  } catch { /* storage unavailable */ }
  return [];
}

export function PendingUpdates() {
  const [ids, setIds] = useState(read);
  const instances = useCalendar((s) => s.instances);
  const [verified, setVerified] = useState<number[]>([]);
  const current = useEditing((s) => s.editing?.event?.id);
  useEffect(() => {
    const reload = (e: StorageEvent) => { if (e.key === key) setIds(read()); };
    window.addEventListener("storage", reload);
    const off = useEditing.subscribe(({ editing }, previous) => {
      const event = editing?.event;
      if (!event || event === previous.editing?.event) return;
      const changed = event.invites?.state === "changed";
      setIds((old) => {
        if (old.includes(event.id) === changed) return old;
        return changed ? [event.id, ...old].slice(0, 50) : old.filter((id) => id !== event.id);
      });
    });
    return () => { off(); window.removeEventListener("storage", reload); };
  }, []);
  useEffect(() => {
    try {
      if (JSON.stringify(ids) !== JSON.stringify(read())) localStorage.setItem(key, JSON.stringify(ids));
    } catch { /* keep the reminder for this session */ }
    if (!ids.length) return;
    let active = true;
    const visible = new Set(instances.map((i) => i.eventId));
    const check = ids.filter((id) => visible.has(id));
    void Promise.all(check.map(async (id) => {
      const event = await client.call("calendar.event", { id });
      return event?.invites?.state === "changed" ? id : null;
    })).then((result) => {
      if (active) setVerified(result.filter((id) => id !== null));
    }).catch(() => {});
    return () => { active = false; };
  }, [ids, instances]);
  if (!ids.length) return null;
  const pending = new Set(verified.filter((id) => ids.includes(id) && id !== current));
  const shown = new Set<number>();
  return instances.map((i) => {
    if (!pending.has(i.eventId) || shown.has(i.eventId)) return null;
    shown.add(i.eventId);
    return <Button key={i.eventId} size="sm" variant="ghost" surface="sidebar" data-testid="calendar-pending-update"
      className="h-auto justify-start px-2 py-1.5 text-start" onClick={(e) => void openInstance(i, { keyboard: !e.detail })}>
      <Mail aria-hidden className="size-[1.15em] shrink-0 text-sidebar-muted" />
      <span className="min-w-0 truncate">{i.title || t("calendar.untitled")}
        <span className="block truncate text-xs text-sidebar-muted">{t("calendar.reviewUpdate")}</span>
      </span>
    </Button>;
  });
}
