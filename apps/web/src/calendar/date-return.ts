import type { CalendarView } from "@terno/client/calendar/view";
import { create } from "zustand";

interface DateReturn {
  go: (() => void) | null;
  restore?: { view: CalendarView; anchor: number; scroll: number };
}

export const useDateReturn = create<DateReturn>(() => ({ go: null }));
