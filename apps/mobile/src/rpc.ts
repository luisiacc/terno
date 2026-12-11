import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createDemoServer, type DemoSnapshot } from "./demo/server";
import snapshot from "./demo/snapshot.json";

/**
 * The phone's one connection (plan 375 §1): the same typed client as the desktop's, its other end the demo account's
 * server until the engine runs here (plan 370, Stage 1), when `BackendCore` takes its place and nothing else changes.
 */
const [clientSide, serverSide] = createMemoryTransportPair();
createDemoServer(snapshot as unknown as DemoSnapshot).connect(serverSide, { clientId: "phone", origin: "renderer" });

export const client = new RpcClient(clientSide);
