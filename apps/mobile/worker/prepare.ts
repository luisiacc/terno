// Plan 376 step 5: body preparation on the phone, one session per body (the store ends its worker after each), on one runtime
import { bodyPreparationWorkerMain } from "@terno/store/body-preparation";
import { serve } from "./serve";

type Scope = Parameters<typeof bodyPreparationWorkerMain>[0] & {};
type Asked = { session: number; data?: { type: string; value?: Uint16Array }; close?: true };

serve((send) => {
  const sessions = new Map<number, Scope>();
  return {
    message(value) {
      const { session, data, close } = value as Asked;
      if (close) { sessions.delete(session); return; }
      let scope = sessions.get(session);
      if (!scope) {
        scope = { onmessage: null, postMessage: (reply) => send({ session, data: reply }) };
        bodyPreparationWorkerMain(scope);
        sessions.set(session, scope);
      }
      try { scope.onmessage?.({ data: data! }); } catch { sessions.delete(session); send({ session, data: { type: "fault" } }); }
    },
    fault: () => send({ fault: true }),
  };
});
