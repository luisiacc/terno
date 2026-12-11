import type { RpcLike } from "@terno/client/rpc";
import type { AppSettings, Bootstrap } from "@terno/core/rpc";

/**
 * Plan 377 §6: Settings' logic, apart from its screens. Who the account button and Settings' card show: the owner Terno
 * knows, else the first account (a demo has no owner); nobody when there's no account yet.
 */
export function whoAmI(boot: Pick<Bootstrap, "owner" | "accounts">): { name: string; email: string } | null {
  if (boot.owner) return { name: boot.owner.displayName || boot.owner.email, email: boot.owner.email };
  const first = boot.accounts[0];
  return first ? { name: first.senderName || first.displayName || first.email, email: first.email } : null;
}

export type SettingsPatch = Partial<Pick<AppSettings, "undoSend" | "undoSendSeconds" | "remoteImages" | "htmlMailAppearance">>;

/**
 * A change shows at once, then the engine's answer is laid over it; if the engine refuses, what was there comes back and
 * it says so (false). Only the keys it changed are put back, so another change made meanwhile stays.
 */
export async function changeSettings(client: RpcLike, current: AppSettings, patch: SettingsPatch, apply: (settings: AppSettings) => void, latest: () => AppSettings): Promise<boolean> {
  apply({ ...current, ...patch });
  try {
    apply(await client.call("settings.update", patch));
    return true;
  } catch {
    const back: Partial<AppSettings> = {};
    for (const key of Object.keys(patch) as (keyof SettingsPatch)[]) (back as Record<string, unknown>)[key] = current[key];
    apply({ ...latest(), ...back });
    return false;
  }
}
