import type { RpcLike } from "@terno/client/rpc";
import type { ScheduledElsewhere } from "@terno/core/rpc";
import { t } from "@terno/i18n";

/** Plan 371 (Neon's review, 8): sends another device scheduled for an account here, soonest first. */
export const elsewhereSoonest = (items: readonly ScheduledElsewhere[] | undefined): ScheduledElsewhere[] => [...(items ?? [])].sort((a, b) => a.sendAt - b.sendAt);

/**
 * What VoiceOver reads for another device's send: to whom and when (with its condition, plan 449), the subject, and, when the device that claimed it
 * went quiet, that it may not have been sent (Astra's review 15: the row says it too).
 */
export function elsewhereLabel(send: ScheduledElsewhere, when: string): string {
  const to = send.to.map((a) => a.name || a.email).join(", ");
  return [t(send.unlessReply ? "sendLater.elsewhereItemUnlessReply" : "sendLater.elsewhereItem", { recipients: to || t("compose.strip.none"), when }), send.subject || t("common.noSubject"), ...(send.unsure ? [t("sendLater.unsure")] : [])].join(", ");
}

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
