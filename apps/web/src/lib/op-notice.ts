import type { OpInfo } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { localized } from "~/lib/i18n";

export interface OpNotice {
  tone: "error" | "warning";
  title: string;
  description?: string;
}

/**
 * Plan 471: what an op that ended badly says. Only a send says "send": an archive the server refused is "Couldn’t
 * complete: Archive 3 messages", never "Couldn’t send", and an unclear one doesn't point at Sent.
 */
export function opNotice(op: OpInfo): OpNotice | null {
  if (op.state !== "failed" && op.state !== "unknown") return null;
  const summary = localized(op.summary, op.summaryI18n);
  const send = op.kind === "send";
  if (op.state === "unknown") return { tone: "warning", title: t(send ? "actions.send.unknown" : "actions.op.unknown", { summary }), description: op.nativeSmtp ? t("smtpSender.unknown") : t(send ? "actions.send.unknownHint" : "actions.op.unknownHint") };
  return { tone: "error", title: t(send ? "actions.send.failed" : "actions.op.failed", { summary }), description: localized(op.lastError, op.lastErrorI18n) ?? undefined };
}
