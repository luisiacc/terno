import type { Bootstrap } from "@terno/core/rpc";

/**
 * Plan 377 §6: Settings' logic, apart from its screens. Who the account button and Settings' card show: the owner Terno
 * knows, else the first account (a demo has no owner); nobody when there's no account yet.
 */
export function whoAmI(boot: Pick<Bootstrap, "owner" | "accounts">): { name: string; email: string } | null {
  if (boot.owner) return { name: boot.owner.displayName || boot.owner.email, email: boot.owner.email };
  const first = boot.accounts[0];
  return first ? { name: first.senderName || first.displayName || first.email, email: first.email } : null;
}
