import type { AiOffer } from "@terno/client/ai-offer";
import type { Bootstrap } from "@terno/core/rpc";

/**
 * Plan 380 §2: what the AI features' gates (`@terno/client/ai-offer`) read of the phone's boot. Dev mode's variables are
 * a local desktop build's, never the phone's: none (`null`) unless the backend says otherwise.
 */
export const aiOffer = (boot: Pick<Bootstrap, "settings" | "accounts" | "devAi">): AiOffer => ({ devAi: boot.devAi ?? null, settings: boot.settings, accounts: boot.accounts });
