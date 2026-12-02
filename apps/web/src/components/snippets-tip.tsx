import { t } from "@terno/i18n";
import { Shortcut } from "@terno/ui/components/shortcut";
import { useEffect, useState } from "react";
import { emptyMessage, useDrafts, type LocalDraft } from "~/lib/drafts";
import { hasSnippetsQuietly } from "~/lib/snippets";
import { usePendingTip } from "~/lib/tips";
import { InlineTip } from "./inline-tip";

/**
 * Plan 331: in a draft that opened empty, once five messages have gone and there are no snippets yet: snippets, and ⌘;
 * to insert one. Above the draft's foot, so it moves nothing as you type.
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
      // the same draft, still empty, when the answer comes
      const now = useDrafts.getState().drafts[d.key];
      if (live && has === false && now && emptyMessage(now)) setNone(true);
    });
    return () => {
      live = false;
    };
  }, [due, fresh, d.key]);
  return (
    <InlineTip id="snippets" due={due && fresh && none} className="px-3.5 pt-1.5">
      {t("snippets.tip.text")}
      <Shortcut keys="mod+;" />
    </InlineTip>
  );
}
