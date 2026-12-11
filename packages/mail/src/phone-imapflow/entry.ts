// Plan 387 (spike): what the phone takes from imapflow. Bundled with its dependencies and the shims in build.ts into one
// module with no imports, so the Node it expects (Buffer, streams, events) is the bundle's own and nothing global changes.
export { ImapFlow, createStreamsTransport } from "imapflow";
export { Buffer } from "buffer";
