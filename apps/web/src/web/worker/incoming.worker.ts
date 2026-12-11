/// <reference lib="webworker" />
import type { IncomingWorkerRequest } from "@terno/mail/incoming-processing";
import { incomingWorkerServer } from "@terno/mail/incoming-processing-worker";

declare const self: DedicatedWorkerGlobalScope;
const server = incomingWorkerServer((reply, transfer) => (transfer ? self.postMessage(reply, transfer) : self.postMessage(reply)));
self.addEventListener("error", (event) => { event.preventDefault(); server.failure(); self.close(); });
self.addEventListener("unhandledrejection", (event) => { event.preventDefault(); server.failure(); self.close(); });
self.addEventListener("messageerror", () => { server.failure(); self.close(); });
self.onmessage = (event: MessageEvent<IncomingWorkerRequest>) => server.message(event.data);
