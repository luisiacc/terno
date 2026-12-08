// The sign gate's real signing worker (plan 320, the post-quantum review A5): `@terno/sync`'s worker side in a Node
// worker thread, loaded by Node as it is (erasable TypeScript, nothing but noble behind it).
import { parentPort } from "node:worker_threads";
import { mlDsaWorkerMain } from "@terno/sync/ml-dsa-worker";

const port = parentPort!;
mlDsaWorkerMain({ postMessage: (value) => port.postMessage(value), addEventListener: (_type, listener) => port.on("message", (data) => listener({ data })) });
