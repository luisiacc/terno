import { CATEGORY_AI_NOTE_MAX, type Category } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Textarea } from "@terno/ui/components/textarea";
import { useId, useState } from "react";
import { openSettings } from "~/lib/settings-place";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";

/**
 * Plan 319: what the user tells the AI belongs in a category, in their own words. Opened from its right-click menu;
 * the AI reads it beside the category's name and samples when it places new mail (ai-assist). Saving empty clears it.
 */
export function CategoryAiNoteDialog({ category, open, onOpenChange }: { category: Category; open: boolean; onOpenChange: (open: boolean) => void }) {
  const askAi = useApp((s) => s.settings?.aiCategorize === true);
  const [value, setValue] = useState(category.aiNote ?? "");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const changed = value.trim() !== (category.aiNote ?? "");

  const save = async (note: string | null) => {
    setBusy(true);
    try {
      await client.call("categories.update", { id: category.id, aiNote: note });
    } catch (error) {
      snack.error(t("category.aiNote.failed", { category: category.name }), { description: error instanceof Error ? error.message : String(error) });
      return;
    } finally {
      setBusy(false);
    }
    onOpenChange(false);
    snack.success(t(note ? "category.aiNote.saved" : "category.aiNote.removed", { category: category.name }));
  };
  const submit = () => {
    if (!busy && changed) void save(value.trim() || null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent movable="category-ai-note" className="sm:max-w-md" data-testid="category-ai-note-dialog">
        <DialogHeader>
          <DialogTitle>{t("category.aiNote.title", { name: category.name })}</DialogTitle>
          <DialogDescription>{t("category.aiNote.description")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Textarea
            id={id}
            aria-label={t("category.aiNote.label")}
            aria-describedby={`${id}-hint`}
            data-testid="category-ai-note-text"
            value={value}
            maxLength={CATEGORY_AI_NOTE_MAX}
            placeholder={t("category.aiNote.placeholder")}
            className="min-h-24"
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("category.aiNote.hint")}</p>
          {!askAi && (
            <p className="text-xs text-muted-foreground" data-testid="category-ai-note-off">
              {t("category.aiNote.off")}{" "}
              <Button
                variant="link"
                className="text-xs"
                data-testid="category-ai-note-settings"
                onClick={() => {
                  onOpenChange(false);
                  openSettings("categories");
                }}
              >
                {t("category.aiNote.turnOn")}
              </Button>
            </p>
          )}
        </div>
        <DialogFooter>
          {category.aiNote && (
            <Button variant="ghost" className="mr-auto" disabled={busy} data-testid="category-ai-note-remove" onClick={() => void save(null)}>
              {t("category.aiNote.remove")}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={busy || !changed} data-testid="category-ai-note-save" onClick={submit}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
