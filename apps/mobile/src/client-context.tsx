import type { RpcLike } from "@terno/client/rpc";
import { createContext, useContext, type ReactNode } from "react";

/**
 * Plan 377 §1 (Neon, after plan 376 step 4): screens reach the engine through the client the root layout gives them, never
 * by importing the app's connection, so a test can give a screen a fake one.
 */
const ClientContext = createContext<RpcLike | null>(null);

export function ClientProvider({ client, children }: { client: RpcLike; children: ReactNode }) {
  return <ClientContext.Provider value={client}>{children}</ClientContext.Provider>;
}

/** The connection the root layout gave; a screen outside it is a bug, said at once */
export function useClient(): RpcLike {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useClient outside ClientProvider");
  return client;
}
