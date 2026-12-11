import { RpcClient } from "@terno/core/rpc";
import { translate } from "@terno/i18n";
import { openEngine } from "./host/connect";

/**
 * The phone's one connection, to its engine: the same typed client as the desktop's, errors the backend phrased as
 * catalog messages in the phone's language (Astra's review, 12). It attaches the engine's end once that's made, and again
 * on a retry after a failed open.
 */
export const client = new RpcClient(undefined, { translate });

/** Opens the engine (the first time, and again from the failure screen's Try Again). */
export const connect = () => openEngine((transport) => client.attach(transport));
connect();
