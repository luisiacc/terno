/** The backend without Node: what the web worker hosts (the Node entry adds node:sqlite, DNS, sockets). */
export * from "./core";
export * from "./attention";
export * from "./ai-service";
export * from "./settings";
export * from "./net-policy";
export * from "./identity";
export * from "./keychain";
export * from "./secret-cipher";
export { bakedCloud, type CloudSetup } from "./cloud/config";
// plan 445: website icons over a host's own sockets (the phone)
export { socketIconTransport, type ByteSocket, type IconSockets } from "./icons/socket-transport";
export type { AlertName, NoticeKeys, PhoneNoticePort } from "./sync/alerts";
export type { IconTransport } from "./icons/transport";
