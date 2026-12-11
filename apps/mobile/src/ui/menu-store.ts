import type { IconName } from "./icon";

/**
 * Plan 377 (Neon's review, 8): a row's menu where the system has none to give (Android's long press, a swipe's More on
 * either system), shown by one sheet at the root rather than one per row: recycled rows never carry a sheet's state, and
 * a list mounts no modal per row. iOS's long press keeps its own menu over a preview (`Link.Menu`).
 */
export interface MenuEntry {
  key: string;
  label: string;
  icon?: IconName;
  subtitle?: string;
  destructive?: boolean;
  onPress?: () => void;
  /** a submenu (Later's choices, Move's places), opened in place */
  choices?: MenuEntry[];
}

export interface MenuShown {
  id: number;
  entries: MenuEntry[];
  title?: string;
}

let current: MenuShown | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const publish = (m: MenuShown | null) => {
  current = m;
  for (const l of listeners) l();
};

export const menuSheet = {
  /** shows it; the id closes it when what opened it is gone (Astra's review, 8) */
  open(entries: MenuEntry[], title?: string): number | null {
    if (!entries.length) return null;
    const id = nextId++;
    publish({ id, entries, ...(title ? { title } : {}) });
    return id;
  },
  close(id: number): void {
    if (current?.id === id) publish(null);
  },
  current: (): MenuShown | null => current,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
