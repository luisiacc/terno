import { createMemoryTransportPair, type Transport } from "@terno/core/rpc";
import { createDemoServer, type DemoSnapshot } from "../demo/server";
import snapshot from "../demo/snapshot.json";

/**
 * The phone's end of its one connection (plan 375 §1): the demo account's server until the engine runs here (plan 370,
 * Stage 1), when this connects `BackendCore` instead and nothing else changes. The demo lives behind this one call.
 */
export function connectBackend(): Transport {
  const [clientSide, serverSide] = createMemoryTransportPair();
  createDemoServer(snapshot as unknown as DemoSnapshot).connect(serverSide, { clientId: "phone", origin: "renderer" });
  return clientSide;
}
