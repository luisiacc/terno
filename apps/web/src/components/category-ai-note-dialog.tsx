import { CATEGORY_AI_NOTE_MAX, type Category } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Textarea } from "@terno/ui/components/textarea";
import { useEffect, useId, useState } from "react";
import { aiHidden, categoryNoteOffered } from "~/lib/ai";
import { openSettings } from "~/lib/settings-place";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { retireTip } from "~/lib/tips";
import { useApp } from "~/state/app";

/** Why the AI wouldn't read the note now, and where in Settings that changes (null: it would). */
type Off = { text: "category.aiNote.off.noAi"; tab: "ai" } | { text: "category.aiNote.off.smart" | "category.aiNote.off.askAi"; tab: "categories" } | null;
const useOff = (): Off =>
  useApp((s) => {
    // plan 505: hidden, nothing here offers to connect it
    if (aiHidden(s)) return null;
    if (!categoryNoteOffered(s)) return OFF_NO_AI;
    if (s.settings?.autoCategorize === "off") return OFF_SMART;
    return s.settings?.aiCategorize === true ? null : OFF_ASK_AI;
  });
const OFF_NO_AI: Off = { text: "category.aiNote.off.noAi", tab: "ai" };
const OFF_SMART: Off = { text: "category.aiNote.off.smart", tab: "categories" };
const OFF_ASK_AI: Off = { text: "category.aiNote.off.askAi", tab: "categories" };

/**
 * Plan 319: what the user tells the AI belongs in a category, in their own words. Opened from its right-click menu;
 * the AI reads it beside the category's name and samples when it places new mail (ai-assist). Saving empty clears it.
 */
export function CategoryAiNoteDialog({ category, open, onOpenChange }: { category: Category; open: boolean; onOpenChange: (open: boolean) => void }) {
  const off = useOff();
  // what it opened with: a note saved elsewhere meanwhile never makes the untouched text look like an edit
  const [initial] = useState(category.aiNote ?? "");
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const id = useId();
  const changed = value.trim() !== initial;
  // plan 505: AI hidden from another device closes it, unless there's something typed to keep or drop
  const closes = useApp(aiHidden) && open && !changed && !busy;
  useEffect(() => {
    if (closes) onOpenChange(false);
  }, [closes, onOpenChange]);

  /** true once it's saved; the dialog stays, with what was typed, when it isn't */
  const save = async (note: string | null): Promise<boolean> => {
    setBusy(true);
    setFailed(null);
    try {
      await client.call("categories.update", { id: category.id, aiNote: note });
    } catch (error) {
      // said here, in the dialog that holds the text, not behind it
      setFailed(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
    snack.success(t(note ? "category.aiNote.saved" : "category.aiNote.removed", { category: category.name }));
    // plan 333: a note written: its tip has nothing left to teach
    if (note) retireTip("category-ai-note");
    return true;
  };
  const submit = async () => {
    if (!busy && changed && (await save(value.trim() || null))) onOpenChange(false);
  };
  // the way to the switch keeps what was typed: a changed note is saved on the way
  const toSettings = async (tab: "ai" | "categories") => {
    if (changed && !(await save(value.trim() || null))) return;
    onOpenChange(false);
    openSettings(tab);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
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
            readOnly={busy}
            maxLength={CATEGORY_AI_NOTE_MAX}
            placeholder={t("category.aiNote.placeholder")}
            className="max-h-48 min-h-24 overflow-y-auto"
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("category.aiNote.hint")}</p>
          {failed !== null && (
            <p role="alert" className="text-xs text-destructive-ink" data-testid="category-ai-note-error">
              {t("category.aiNote.failed", { category: category.name })} {failed}
            </p>
          )}
          {off && (
            <p className="text-xs text-muted-foreground" data-testid="category-ai-note-off">
              {t(off.text)}{" "}
              <Button variant="link" className="text-xs" disabled={busy} data-testid="category-ai-note-settings" onClick={() => void toSettings(off.tab)}>
                {t(off.tab === "ai" ? "category.aiNote.connect" : "category.aiNote.turnOn")}
              </Button>
            </p>
          )}
        </div>
        <DialogFooter>
          {category.aiNote && (
            <Button variant="ghost" className="mr-auto" disabled={busy} data-testid="category-ai-note-remove" onClick={() => void save(null).then((saved) => saved && onOpenChange(false))}>
              {t("category.aiNote.remove")}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={busy || !changed} data-testid="category-ai-note-save" onClick={() => void submit()}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
