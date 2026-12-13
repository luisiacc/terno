import type { Address } from "@terno/core";
import type { SentFileOffer } from "~/lib/sent-file-offer";
import { CcOthers } from "./cc-others";
import { SentFileOfferLine } from "./sent-file-offer";

/**
 * Plans 353 and 434: what a reply offers on the quote's line, at its far end, one right edge (mr-1.5) for one offer or
 * both; both wrap together, right-aligned, when there's no room. Always the same frame, the Cc offer in the same place:
 * one offer coming or going never remounts the other, so a focused "Add Bob to Cc" keeps its focus (Codex code review).
 */
export function ReplyOffers({ draftKey, accountId, ccAdds, sentFile }: { draftKey: string; accountId: number; ccAdds: readonly Address[]; sentFile: SentFileOffer | null }) {
  return (
    <div data-testid="compose-offers" className="mr-1.5 ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-x-3 [&>*]:mr-0 [&>*]:ml-0">
      {sentFile ? <SentFileOfferLine draftKey={draftKey} accountId={accountId} offer={sentFile} /> : null}
      {ccAdds.length ? <CcOthers draftKey={draftKey} adds={ccAdds} /> : null}
    </div>
  );
}
