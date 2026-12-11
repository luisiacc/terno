import { validRecipients, type DraftFields } from "@terno/client/draft-fields";
import type { RpcLike } from "@terno/client/rpc";
import type { Draft } from "@terno/core/rpc";

/**
 * Plan 377 §4: a message held for its Undo window (plan 158, `compose.hold`), one at a time on the phone: a newer send
 * takes the pill's place (the older one still goes at its time). The pill (ui/held-send) drains its border over the
 * window (owner: countdown = pill border, never "Sending in Xs") and goes when it ends.
 */
export interface HeldSend {
  draftId: number;
  goesAt: number;
  windowMs: number;
  /** who it went to, as the pill says it: the first one's first name, and how many more */
  to: string;
  others: number;
}

/** The first recipient's first name (else the address), and how many others it went to (Cc and Bcc too) */
export function sentTo(d: Pick<DraftFields, "toText" | "ccText" | "bccText">): { to: string; others: number } {
  const all = [...validRecipients(d.toText), ...validRecipients(d.ccText), ...validRecipients(d.bccText)];
  const first = all[0];
  return { to: first ? first.name.trim().split(/\s+/)[0] || first.email : "", others: Math.max(0, all.length - 1) };
}

let current: HeldSend | null = null;
const listeners = new Set<() => void>();
const publish = (h: HeldSend | null) => {
  current = h;
  for (const l of listeners) l();
};

export const heldSend = {
  show(h: HeldSend): void {
    publish(h);
  },
  /** its window ended, or it was taken back: the pill goes (a newer one stays) */
  done(draftId: number): void {
    if (current?.draftId === draftId) publish(null);
  },
  current: (): HeldSend | null => current,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/**
 * Undo send: cancels the backend's hold. Won: the draft is back as it was saved, and `reopen` gets it ("reopened"; "kept"
 * when it can't be read back now, or `reopen` declines because the user has moved on: it's in Drafts). Lost
 * (`NOT_FOUND`): it had already gone ("tooLate"). Anything else throws, for the Undo's retry.
 */
export async function undoHeldSend(rpc: RpcLike, draftId: number, reopen: (draft: Draft) => boolean): Promise<"reopened" | "kept" | "tooLate"> {
  try {
    await rpc.call("scheduled.cancel", { draftId });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "NOT_FOUND") return "tooLate";
    throw error;
  }
  try {
    const draft = (await rpc.call("drafts.list", {})).find((d) => d.id === draftId);
    if (!draft) return "kept";
    return reopen(draft) ? "reopened" : "kept";
  } catch {
    return "kept";
  }
}
