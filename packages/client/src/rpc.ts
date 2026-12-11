import type { RpcClient } from "@terno/core/rpc";

/**
 * Plan 375 (Neon's review, 5): what shared client code needs of a connection, so each host passes its own (the desktop's
 * renderer, the web's worker, the phone's) and a test passes a fake.
 */
export type RpcLike = Pick<RpcClient, "call" | "on">;
