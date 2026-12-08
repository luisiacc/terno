import type { Address } from "@terno/core";
import { formatList, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { useEffect, useMemo } from "react";
import { ccOthers } from "~/lib/compose";
import { replyAllAdds } from "~/lib/compose-fields";
import type { LocalDraft } from "~/lib/drafts";
import { useApp } from "~/state/app";
import { loadThread, useThreads } from "~/state/threads";

const NONE: Address[] = [];
const full = (a: Address) => a.name || a.email;
const first = (a: Address) => full(a).split(/\s+/)[0]!;

/**
 * Plan 353: the people a reply leaves out that Reply all would Cc. Recomputed only when the draft's recipients, the
 * message it answers or the conversation change, never per keystroke in the body. `threadId`: the conversation it's
 * shown for (the reader's, or the one the pinned card came from). `load`: the pinned card can outlive that conversation
 * in the reader's cache, so it asks for it (cached and current: no request); the reader's composer reads what's there.
 */
export function useReplyAllAdds(d: LocalDraft | undefined, threadId: number | null, load = false): Address[] {
  const id = d?.mode === "reply" ? threadId : null;
  const detail = useThreads((s) => (id === null ? undefined : s.details.get(id)));
  const accounts = useApp((s) => s.accounts);
  const to = d?.toText ?? "", cc = d?.ccText ?? "", bcc = d?.bccText ?? "", source = d?.inReplyToMessageId ?? null, busy = !!d?.sending || !!d?.recovery;
  useEffect(() => {
    if (load && id !== null && !busy) void loadThread(id).catch(() => {});
  }, [load, id, detail, busy]);
  return useMemo(() => {
    if (id === null || busy || !detail) return NONE;
    const adds = replyAllAdds({ mode: "reply", toText: to, ccText: cc, bccText: bcc, inReplyToMessageId: source }, detail, accounts.map((a) => a.email));
    return adds.length ? adds : NONE;
  }, [id, to, cc, bcc, source, busy, detail, accounts]);
}

/** Who the label names: first names, the whole name where two share one ("Ana Ruiz and Ana Gómez"). One pass. */
function names(adds: readonly Address[]): string[] {
  const firsts = adds.map((a) => first(a));
  const count = new Map<string, number>();
  for (const f of firsts) count.set(f.toLowerCase(), (count.get(f.toLowerCase()) ?? 0) + 1);
  return adds.map((a, i) => (count.get(firsts[i]!.toLowerCase())! > 1 ? full(a) : firsts[i]!));
}

/** "Add Ana and Ben to Cc", on the quote's line at the far end: the people go in Cc, and nothing else changes. */
export function CcOthers({ draftKey, adds }: { draftKey: string; adds: readonly Address[] }) {
  // the composer renders per keystroke: the words are worked out again only when the people change
  const { label, everyone } = useMemo(() => {
    const named = names(adds);
    return {
      label: adds.length <= 2 ? t("compose.ccOthers.some", { names: formatList(named) }) : t("compose.ccOthers.many", { a: named[0]!, count: adds.length - 1 }),
      everyone: adds.length <= 2 ? "" : formatList(adds.map(full)),
    };
  }, [adds]);
  // mr-1.5: its right edge on the fields' and the foot's ("from …", "Save and close"), not the body's padding
  const button = (
    <Button type="button" variant="link-secondary" size="xs" onClick={() => ccOthers(draftKey, adds)} data-testid="compose-cc-others" className="mr-1.5 ml-auto h-6 max-w-full min-w-0 shrink font-normal text-foreground-soft hover:text-foreground hover:no-underline">
      <span className="truncate">{label}</span>
    </Button>
  );
  // the people folded into "2 others", by name; with one or two, the label already says who
  if (!everyone) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent>{everyone}</TooltipContent>
    </Tooltip>
  );
}
