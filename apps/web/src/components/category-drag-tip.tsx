import type { Category, CategoryColor } from "@terno/core";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { t } from "@terno/i18n";
import { Inbox, MousePointer } from "@terno/ui/icons";
import { richT } from "~/lib/i18n";
import { strong, Tip } from "./tip";
import { TipDrag, TipPicture, TipRow } from "./tip-picture";

/**
 * Plan 331: after a third Move to…, beside the category it went to: conversations can be dragged there. The picture: a
 * conversation lifted from the list onto the category's row, under the pointer.
 */
export default function CategoryDragTip({ category }: { category: Category }) {
  return (
    <Tip
      id="category-drag"
      anchor={`#app-sidebar [data-drop-target="${category.id}"]`}
      reveal={false}
      title={t("category.dragTip.title", { category: category.name })}
      body={richT("category.dragTip.body", { category: category.name, b: strong })}
      picture={
        <TipPicture className="h-[112px]">
          <TipRow icon={<Inbox className="size-3.5" />} label={t("view.inbox")} />
          <div className="flex items-center justify-between gap-2">
            <TipRow active className="w-36" icon={<CategoryDot color={category.color as CategoryColor} />} label={category.name} />
            <TipDrag />
          </div>
          {/* a conversation as it's carried: two lines of a row, lifted, the pointer holding it over the category */}
          <div className="absolute top-[58px] left-14 w-32 -rotate-2 rounded-md bg-background p-2 shadow-popover">
            <div className="h-1.5 w-14 rounded-full bg-foreground/70" />
            <div className="mt-1.5 h-1.5 w-24 rounded-full bg-muted-foreground/40" />
            <MousePointer className="absolute -right-1 -bottom-2 size-4 fill-background text-foreground" />
          </div>
        </TipPicture>
      }
    />
  );
}
