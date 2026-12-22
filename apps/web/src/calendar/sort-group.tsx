// Plan 534: a group of the sidebar's calendars put in order by dragging, or ⌥↑ ⌥↓ on a focused row, as Mail's sidebar
// does it (plan 169). Its children are `[data-sort-id]`, each dragged by its `[data-sort-handle]`.
import { inSlots } from "@terno/core";
import { t } from "@terno/i18n";
import { cn } from "@terno/ui/lib/utils";
import { useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { installSortable, type Sortable, type SortableOptions } from "~/lib/sortable-install";
import { calendarGroups, type DisplayCalendar } from "./calendar-groups";
import { reorderCalendars } from "./calendar-preferences";

/** the keys that move a focused row, said where there's somewhere to go */
export const sortKeys = (rows: number) => (rows > 1 ? "Alt+ArrowUp Alt+ArrowDown" : undefined);

export function SortGroup({ ids, label, name, commit, className, children }: {
  ids: readonly number[]; label: string; name(id: number): string | undefined; commit(ids: number[]): void; className?: string; children: ReactNode;
}) {
  const now = useRef({ name, commit });
  const sortable = useRef<Sortable | null>(null);
  useLayoutEffect(() => { now.current = { name, commit }; });
  // bound once, as it mounts: a render never ends a drag
  const bind = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const options: SortableOptions = {
      commit: (next) => now.current.commit(next),
      announce(id, position, total) {
        const live = document.querySelector("[data-testid=calendar-reorder-live]");
        if (live) live.textContent = t("sidebar.reorder.moved", { name: now.current.name(id) ?? "", position, total });
      },
    };
    const bound = (sortable.current = installSortable(el, options));
    return () => {
      bound.dispose();
      sortable.current = null;
    };
  }, []);
  useLayoutEffect(() => sortable.current?.settle(), [ids.join()]);
  return <div ref={bind} role="group" aria-label={label} data-sort-group className={cn("flex flex-col gap-0.5", className)}>{children}</div>;
}

/** The accounts in a new order, their calendars with them. */
export const moveGroups = (calendars: readonly DisplayCalendar[], keys: readonly number[]) => {
  const groups = new Map(calendarGroups(calendars).map((g) => [g.key, g.calendars]));
  reorderCalendars(keys.flatMap((key) => (groups.get(key) ?? []).map((c) => c.id)));
};

/** Some of one account's calendars in a new order, in the places they had. */
export const moveCalendars = (calendars: readonly DisplayCalendar[], ids: readonly number[]) =>
  reorderCalendars(inSlots(calendars.map((c) => c.id), ids));
