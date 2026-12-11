// Plan 376 step 5: the incoming processor's worker on the phone (the web's and the desktop's run the same server)
import type { IncomingWorkerRequest } from "@terno/mail/incoming-processing";
import { incomingWorkerServer } from "@terno/mail/incoming-processing-worker";
import { serve } from "./serve";

serve((send) => {
  const server = incomingWorkerServer((reply) => send(reply));
  return { message: (request) => server.message(request as IncomingWorkerRequest), fault: () => server.failure() };
});
