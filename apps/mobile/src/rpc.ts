import { RpcClient } from "@terno/core/rpc";
import { translate } from "@terno/i18n";
import { openEngine } from "./host/connect";

/**
 * The phone's one connection, to its engine: the same typed client as the desktop's, errors the backend phrased as
 * catalog messages in the phone's language (Astra's review, 12). Only the root layout imports it: it opens the engine when
 * it mounts (`connect`, again from the failure screen's Try Again) and gives screens the client (`ClientProvider`).
 */
export const client = new RpcClient(undefined, { translate });

/** Opens the engine (the first time, and again from the failure screen's Try Again); while it's open or opening, nothing. */
export const connect = () => openEngine((transport) => client.attach(transport));
