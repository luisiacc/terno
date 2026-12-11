import { RpcClient } from "@terno/core/rpc";
import { translate } from "@terno/i18n";
import { connectBackend } from "./host/connect";

/**
 * The phone's one connection: the same typed client as the desktop's, errors the backend phrased as catalog messages in
 * the phone's language (Astra's review, 12).
 */
export const client = new RpcClient(connectBackend(), { translate });
