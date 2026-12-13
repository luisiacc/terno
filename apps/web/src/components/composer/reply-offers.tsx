import type { Address } from "@terno/core";
import { useLayoutEffect, useState } from "react";
import type { SentFileOffer } from "~/lib/sent-file-offer";
import { CcOthers } from "./cc-others";
import { SentFileOfferLine } from "./sent-file-offer";

/**
 * Plans 353 and 434: what a reply offers on the quote's line, at its far end, on one right edge (the row's). They
 * are the quote row's own items, not a group: where there's no room for both, the file offer stays on the quote's line
 * and "Add … to Cc" wraps under it, still at the far end (the owner; the row is justify-end). Always the same places:
 * one offer coming or going never remounts the other, so a focused "Add Bob to Cc" keeps its focus (Codex code review).
 *
 * Side by side, a wider gap and a hairline part them, so the file offer's × is plainly its own (the UI rating). The
 * hairline is drawn outside the layout (it can't change what wraps), and only while the two share a line: the row
 * is watched for a change of size, which a wrap always is.
 */
export function ReplyOffers({ draftKey, accountId, ccAdds, sentFile }: { draftKey: string; accountId: number; ccAdds: readonly Address[]; sentFile: SentFileOffer | null }) {
  // the elements themselves, not refs: "Add … to Cc" becomes another element when its tooltip comes or goes (Codex's
  // code review), and the measuring follows it
  const [file, setFile] = useState<HTMLDivElement | null>(null);
  const [cc, setCc] = useState<HTMLButtonElement | null>(null);
  const [beside, setBeside] = useState(false);
  const both = !!sentFile && ccAdds.length > 0;
  useLayoutEffect(() => {
    const row = file?.parentElement;
    if (!both || !file || !cc || !row) {
      setBeside(false);
      return;
    }
    const look = () => {
      const f = file.getBoundingClientRect(), c = cc.getBoundingClientRect();
      setBeside(c.top + c.height / 2 < f.bottom);
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(row);
    return () => watch.disconnect();
  }, [both, file, cc]);
  return (
    <>
      {sentFile ? <SentFileOfferLine ref={setFile} draftKey={draftKey} accountId={accountId} offer={sentFile} /> : null}
      {/* after the file offer, no auto margin of its own: the two would share the free space and part */}
      {ccAdds.length ? <CcOthers ref={setCc} draftKey={draftKey} adds={ccAdds} beside={both && beside} className={sentFile ? "ml-3" : undefined} /> : null}
    </>
  );
}
