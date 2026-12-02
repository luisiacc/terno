import type { Category, CategoryColor } from "@terno/core";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { t } from "@terno/i18n";
import { Forward, Inbox, NotepadText } from "@terno/ui/icons";
import { categoryNoteRead } from "~/lib/ai";
import { richT } from "~/lib/i18n";
import { useApp } from "~/state/app";
import { strong, Tip } from "./tip";
import { TipMenu, TipMenuItem, TipPicture, TipRightClick, TipRow } from "./tip-picture";

/**
 * Plan 331: mail taken out of a category a second time, while the AI files mail: beside that category, its note for the
 * AI (plan 319). The picture: the row, a right-click, and its menu with the note's item under the pointer.
 */
export default function CategoryAiNoteTip({ category }: { category: Category }) {
  // the AI stopped reading notes meanwhile (Settings, while it waited): nothing to teach (Codex code review #2)
  const read = useApp(categoryNoteRead);
  return (
    <Tip
      id="category-ai-note"
      anchor={`#app-sidebar [data-drop-target="${category.id}"]`}
      reveal={false}
      ended={!!category.aiNote || !read}
      title={t("category.noteTip.title", { category: category.name })}
      body={richT("category.noteTip.body", { category: category.name, item: t("category.aiNote.menu"), b: strong })}
      picture={
        <TipPicture className="h-[132px]">
          <TipRow icon={<Inbox className="size-3.5" />} label={t("view.inbox")} />
          <div className="flex items-center justify-between gap-2">
            <TipRow active className="w-36" icon={<CategoryDot color={category.color as CategoryColor} />} label={category.name} />
            <TipRightClick />
          </div>
          <TipMenu className="absolute top-[70px] left-16 w-48">
            <TipMenuItem icon={<Forward />} label={t("category.forward.menu")} />
            <TipMenuItem pointer icon={<NotepadText />} label={t("category.aiNote.menu")} />
          </TipMenu>
        </TipPicture>
      }
    />
  );
}
