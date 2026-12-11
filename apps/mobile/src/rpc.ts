import { RpcClient } from "@terno/core/rpc";
import { translate } from "@terno/i18n";
import { phoneMailboxFiles, phoneStart } from "./host/connect";
import { mailboxes } from "./host/mailbox";
import { putAwayForSwitch } from "./lib/put-away";

/**
 * The phone's mailboxes and the connection to the open one (plan 379 §1): each open gets a new typed client, as the
 * desktop's, errors the backend phrased as catalog messages in the phone's language (Astra's review, 12). Only the root
 * layout reads it: it boots the last one opened, gives the screens the open one's client (`ClientProvider`), and Welcome
 * and Settings switch between yours and the sample mail.
 */
export const mailbox = mailboxes({
  ...phoneMailboxFiles,
  makeClient: () => new RpcClient(undefined, { translate }),
  start: phoneStart,
  beforeSwitch: putAwayForSwitch,
  log: (message, error) => console.error(message, error),
});
