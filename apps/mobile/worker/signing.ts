// Plan 376 step 5: ML-DSA-65 signing on the phone, on a runtime of its own (a parse never holds a signature up)
import { mlDsaWorkerMain } from "@terno/sync/ml-dsa-worker";
import { serve } from "./serve";

serve((send) => {
  const listeners: ((event: { data: unknown }) => void)[] = [];
  mlDsaWorkerMain({ postMessage: send, addEventListener: (_type, listener) => void listeners.push(listener) });
  return { message: (data) => { for (const listener of listeners) listener({ data }); }, fault: () => send({ fault: true }) };
});
