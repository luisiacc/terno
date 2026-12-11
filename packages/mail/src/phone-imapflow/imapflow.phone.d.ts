// Plan 387: the types of imapflow.phone.js, the generated phone build of imapflow (build.ts): imapflow's own, and the
// Buffer bound inside it (the `buffer` package's: Node's API, typed as Node's), which is what imapflow's APPEND takes.
export { ImapFlow, createStreamsTransport } from "imapflow";
export declare const Buffer: { from(buffer: ArrayBufferLike, byteOffset?: number, length?: number): globalThis.Buffer };
