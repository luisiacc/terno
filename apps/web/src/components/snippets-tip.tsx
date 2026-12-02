import { t } from "@terno/i18n";
import { Shortcut, shortcutText } from "@terno/ui/components/shortcut";
import { useEffect, useState } from "react";
import { emptyMessage, materialize, type LocalDraft } from "~/lib/drafts";
import { hasSnippetsQuietly } from "~/lib/snippets";
import { usePendingTip } from "~/lib/tips";
import { InlineTip } from "./inline-tip";

/**
 * Plan 333: in a draft that opened empty, once five messages have gone and there are no snippets yet: snippets, and ⌘;
 * to insert one. Above the draft's foot, so it moves nothing as you type. Its composers key it by the draft (another
 * draft in the same composer is another moment).
 */
export function SnippetsTip({ d }: { d: LocalDraft }) {
  const due = usePendingTip("snippets") !== null;
  // what the draft was when it opened: a draft already written in isn't the moment
  const [fresh] = useState(() => emptyMessage(d));
  const [none, setNone] = useState(false);
  useEffect(() => {
    if (!due || !fresh) return;
    let live = true;
    void hasSnippetsQuietly().then((has) => {
      // the same draft, still empty in its editor (not only as last saved), when the answer comes (Codex code review #9)
      if (live && has === false && writtenNothing(d.key)) setNone(true);
    });
    return () => {
      live = false;
    };
  }, [due, fresh, d.key]);
  return (
    <InlineTip id="snippets" due={due && fresh && none} said={t("snippets.tip.said", { keys: shortcutText("mod+;") })} className="px-3.5 pt-1.5">
      {t("snippets.tip.text")}
      <Shortcut keys="mod+;" />
    </InlineTip>
  );
}

/** The draft as its editor has it now has no message; one that can't be read counts as written (no tip over it). */
function writtenNothing(key: string): boolean {
  try {
    const now = materialize(key);
    return now !== undefined && emptyMessage(now);
  } catch {
    return false;
  }
}
