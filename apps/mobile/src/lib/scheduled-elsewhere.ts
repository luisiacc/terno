import type { RpcLike } from "@terno/client/rpc";
import type { ScheduledElsewhere } from "@terno/core/rpc";
import { t } from "@terno/i18n";

/** Plan 371 (Neon's review, 8): sends another device scheduled for an account here, soonest first. */
export const elsewhereSoonest = (items: readonly ScheduledElsewhere[] | undefined): ScheduledElsewhere[] => [...(items ?? [])].sort((a, b) => a.sendAt - b.sendAt);

/**
 * Don't send, the one thing the phone may do to another device's send (editing stays where it was scheduled). What to
 * say after: nothing when it was cancelled (its row goes with the next `scheduled` event), that it had already gone, or
 * why it couldn't be cancelled.
 */
export async function dontSendElsewhere(rpc: RpcLike, sendId: string): Promise<{ text: string; error?: true } | null> {
  try {
    const { ok } = await rpc.call("scheduled.cancelElsewhere", { sendId });
    return ok ? null : { text: t("sendLater.alreadyGone") };
  } catch (error) {
    return { text: t("sendLater.dontSendFailed", { error: error instanceof Error ? error.message : String(error) }), error: true };
  }
}
