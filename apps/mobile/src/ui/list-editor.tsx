import { newItemId, type Item } from "@terno/client/autosaved-list";
import type { Undo } from "@terno/client/undo";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { EditedValue, type Later } from "../lib/edited-value";
import { snack } from "./snack-store";

/** what an editor needs of the shared list (`autosavedList`) */
interface EditedList<T, F> {
  beginEdit(id: string, base: number | null): void;
  unsavedContent(id: string): F | null;
  queueSave(id: string, fields: F): void;
  flushSave(id: string): void;
  loadTheirs(id: string): Promise<T | null>;
  remove(item: T): Promise<Undo | null>;
  discard(id: string): void;
}

/**
 * Plan 382 §4–§5: an autosaved item's editor on the phone (a signature, a snippet): it opens on what this session wrote
 * and didn't store, else the stored item, else nothing (a new one, made only once something is typed: `prefix` its id);
 * each change saves after a pause, and leaving saves what waits. Delete takes the page back and offers its Undo.
 * Plan 385 §5: a change merges into the value as it is now, and `later` gives a change that finishes after an await (a
 * signature's picture) to this editing session only (`EditedValue`).
 */
export function useListEditor<T extends Item, F, V>(o: { list: EditedList<T, F>; items: readonly T[] | null; param: string | undefined; prefix: string; empty: V; view: (f: F | T) => V; fields: (v: V) => F }) {
  const router = useRouter();
  const [id] = useState(() => o.param ?? newItemId(o.prefix));
  const stored = o.items?.find((x) => x.id === id) ?? null;
  const [edited] = useState(() => {
    const unsaved = o.list.unsavedContent(id);
    return new EditedValue<V>(unsaved ? o.view(unsaved) : stored ? o.view(stored) : o.empty);
  });
  const [value, setValue] = useState<V>(edited.current);
  useEffect(() => {
    o.list.beginEdit(id, stored?.updatedAt ?? null);
    return () => {
      edited.end();
      o.list.flushSave(id);
    };
    // one editing session per page
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const saved = (next: V) => {
    setValue(next);
    o.list.queueSave(id, o.fields(next));
  };
  const change = (patch: Partial<V>) => saved(edited.change(patch));
  /** a change that finishes later, made to the value as it is then; nothing done (false) once this session ended */
  const later = (): Later<V> => {
    const asked = edited.later();
    return {
      live: asked.live,
      apply: (patch) => {
        const next = asked.apply(patch);
        if (next !== false) saved(next);
        return next;
      },
    };
  };
  const loadTheirs = async () => {
    const theirs = await o.list.loadTheirs(id);
    if (theirs) {
      edited.replace(o.view(theirs));
      setValue(edited.current);
    } else if (router.canGoBack()) router.back();
  };
  const remove = async (said: string) => {
    if (router.canGoBack()) router.back();
    if (!stored) return;
    const undo = await o.list.remove(stored);
    if (undo) snack.offer(said, undo);
  };
  /** what couldn't be saved let go (Astra's review, 6): back to the list, the stored item (if any) as it was */
  const discard = () => {
    o.list.discard(id);
    if (router.canGoBack()) router.back();
  };
  /** the value as it is now (a render's copy may be older) */
  const now = () => edited.current;
  return { id, stored, value, now, change, later, loadTheirs, remove, discard };
}
