/**
 * Plan 320's test seam, for apps/cloud's two-device test against the real Worker: Macs with Devices on their own stores
 * (SQLite, IndexedDB) and secrets, test record kinds, and the engine's names. Tests only; nothing in the app imports it.
 * apps/cloud's type check covers it (it reaches IndexedDB's DOM types, which the backend's own check has none of).
 */
export { cleanup, memoryKind, openStore, testCipher, testMac, yieldTurn, type TestMacHost } from "./fixtures";
export { openIdbStore } from "./idb";
export { CloudClient } from "../../cloud/client";
export type { ShareAccess } from "../../cloud/pro";
export { rootName } from "../keys";
export { CallShareClient } from "../calls";
export { DEVICE_KIND, SEED_KIND, type KindAdapter, type MailAccountRef } from "../kinds";
export { choicesOn } from "./choices";
export { settingsOn } from "./settings";
export { threadsOn } from "./threads";
export { actsOn } from "./acts";
export { categoriesOn } from "./categories";
export { ForwardHomes, type ForwardHomesHost } from "../homes";
export { ForwardTakeover, mailAtAdapter, MAIL_AT_KIND } from "../takeover";
export type { JoinBox } from "../joining";
export { createMemoryJoinMailbox, type MemoryJoinBoxes } from "@terno/mail";
