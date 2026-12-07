/**
 * Plan 320's test seam, for apps/cloud's two-device test against the real Worker: Macs with Devices on their own stores
 * (SQLite, IndexedDB) and secrets, test record kinds, and the engine's names. Tests only; nothing in the app imports it.
 */
export { cleanup, memoryKind, openIdbStore, openStore, testCipher, testMac, yieldTurn, type TestMacHost } from "./fixtures";
export { CloudClient } from "../../cloud/client";
export type { ShareAccess } from "../../cloud/pro";
export { rootName } from "../keys";
export { DEVICE_KIND, SEED_KIND, type KindAdapter, type MailAccountRef } from "../kinds";
