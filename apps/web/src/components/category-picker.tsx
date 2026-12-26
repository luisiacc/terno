import { normalizeText, type CategoryColor } from "@terno/core";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@terno/ui/components/command";
import { Dialog, DialogContent, DialogTitle } from "@terno/ui/components/dialog";
import { t } from "@terno/i18n";
import { Check, Inbox, Plus } from "@terno/ui/icons";
import { useState } from "react";
import { snack } from "~/lib/snack";
import { offerTip } from "~/lib/tips";
import { addScopeToCategory, addToCategory, isExclusivelyIn, moveToCategory, removeFromCategory } from "~/lib/categorize";
import { currentTargets } from "~/lib/select";
import { act, movesToInbox } from "~/lib/actions";
import { backToInbox, placedItems } from "~/lib/put-away";
import { client } from "~/rpc/connection";
import { getApp, setApp, useApp } from "~/state/app";
import { listRow } from "~/state/list";

/** Creates a category (the backend picks the next color, plan 237) and adds it to the sidebar right away. */
export async function createCategory(name: string): Promise<number> {
  const c = await client.call("categories.create", { name });
  setApp({ categories: [...getApp().categories.filter((x) => x.id !== c.id), c] });
  if (!c.showInInbox) offerTip("category-inbox", c.id);
  return c.id;
}

/**
 * "l": toggle categories on the selection (adding one offers the snackbar's
 * bulk actions). "v" / "Move to…": move the selection to one category,
 * exclusively, like a drop. On a "select all N" scope, toggling adds the
 * whole scope (moves stay per thread).
 */
export function CategoryPicker() {
  const open = useApp((s) => s.dialog === "categoryPicker");
  const mode = useApp((s) => s.pickerMode);
  const categories = useApp((s) => s.categories);
  const [search, setSearch] = useState("");
  const target = currentTargets();
  const targets = "ids" in target ? target.ids : [];
  // (plan 323: listRow, so a folded To sort row's threads count too)
  const current = new Set(targets.flatMap((id) => listRow(id)?.categoryIds ?? []));
  const close = () => {
    setSearch("");
    // a move is asked for each time (v, "Move to…"): whatever opens the picker next toggles unless it says otherwise
    setApp({ dialog: null, pickerMode: "toggle" });
  };

  const apply = async (categoryId: number, on: boolean) => {
    close();
    if ("scope" in target) {
      if (mode === "move") snack(t("category.picker.moveScope", { max: 5000 }));
      else await addScopeToCategory(categoryId, target.scope);
      return;
    }
    if (mode === "move") await moveToCategory(categoryId, targets, { source: "picker" });
    else if (on) await addToCategory(categoryId, targets, { source: "picker" });
    else await removeFromCategory(categoryId, targets);
  };

  const create = async () => {
    const name = search.trim();
    if (!name) return;
    await apply(await createCategory(name), true);
  };

  const exact = categories.some((c) => normalizeText(c.name) === normalizeText(search.trim()));
  // plan 282 (the QA panel): "Inbox" is a place, not a category to make: Move to… offers the Inbox itself (Back to Inbox in
  // Put away), and no category takes its name
  const inboxNamed = !!search.trim() && [t("view.inbox"), "Inbox"].some((n) => normalizeText(n) === normalizeText(search.trim()));
  const toInbox = async () => {
    close();
    // a whole view's selection goes as the bar's Move to Inbox does (a scope action, sliced, with its Undo)
    if ("scope" in target) return void (await act("moveToInbox"));
    if (getApp().putAway) await backToInbox(placedItems(targets));
    else await act("moveToInbox", targets);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      {/* plan 460: a palette, as ⌘K's is: there at once (l and v open it, many times a day) */}
      <DialogContent still className="top-[20%] translate-y-0 overflow-hidden rounded-palette p-0 sm:max-w-sm" showCloseButton={false} data-testid="category-picker" data-mode={mode}>
        <DialogTitle className="sr-only">{mode === "move" ? t("category.picker.moveTitle") : t("category.picker.title")}</DialogTitle>
        <Command>
          <CommandInput placeholder={mode === "move" ? t("actions.moveTo") : t("category.picker.placeholder")} value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>{t("category.picker.empty")}</CommandEmpty>
            <CommandGroup>
              {categories.map((c) => (
                <CommandItem
                  key={c.id}
                  value={c.name}
                  disabled={mode === "move" && targets.length > 0 && isExclusivelyIn(c.id, targets)}
                  onSelect={() => apply(c.id, !current.has(c.id))}
                  data-testid={`pick-category-${c.id}`}
                >
                  <CategoryDot color={c.color as CategoryColor} />
                  {c.name}
                  {current.has(c.id) && <Check className="ml-auto size-4 text-primary" />}
                  {/* plan 188: the check is a picture; what it means, and what choosing it does here, is said */}
                  {current.has(c.id) && <span className="sr-only">{t(mode === "move" ? "category.picker.applied.sr" : "category.picker.remove.sr")}</span>}
                </CommandItem>
              ))}
              {inboxNamed && mode === "move" && !("scope" in target && !movesToInbox(target.scope.scope)) && (
                <CommandItem value={`__inbox ${search}`} onSelect={toInbox} data-testid="pick-inbox">
                  <Inbox className="size-4" /> {getApp().putAway ? t("putAway.action.back") : t("actions.moveToInbox")}
                </CommandItem>
              )}
              {search.trim() && !exact && !inboxNamed && (
                <CommandItem value={`__create ${search}`} onSelect={create} data-testid="create-category">
                  <Plus className="size-4" /> {mode === "move" ? t("category.picker.createAndMove", { name: search.trim() }) : t("category.picker.create", { name: search.trim() })}
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
