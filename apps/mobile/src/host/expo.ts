import type { RestoreMark } from "@terno/client/apple-purchase";
import type { Platform } from "@terno/store";
import { Directory, File } from "expo-file-system";
import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, getItemAsync, setItemAsync } from "expo-secure-store";
import { dismissAuthSession, openAuthSessionAsync } from "expo-web-browser";
import { Platform as System } from "react-native";
import type { KeyStore } from "./cipher";
import { platformFiles, type DirectoryEntry, type FileEntry, type FileSystem } from "./files";
import type { AuthBrowser } from "./sign-in-sheet";
import { nextTask } from "./yield";

/**
 * Plan 376 §4: the host's native pieces, each a thin adapter over an Expo module (their logic is in files.ts,
 * cipher.ts and yield.ts, tested under Node). Nothing here loads outside the app.
 */

/** A path's file URL, each segment encoded ("#" and "?" are a name's, not the URL's) */
export const fileUrl = (path: string) => `file://${path.split("/").map(encodeURIComponent).join("/")}`;

/** An absolute path from expo's directory URL (Paths.document's), without its last slash */
export const pathOf = (url: string) => decodeURIComponent(url.replace(/^file:\/\//, "")).replace(/\/$/, "");

/** expo-file-system's File, as the few calls the engine's caches need */
export function expoFileSystem(): FileSystem {
  return {
    file(path): FileEntry {
      const f = new File(fileUrl(path));
      return {
        path,
        get exists() {
          return f.exists;
        },
        bytes: () => f.bytes(),
        write: (bytes) => f.write(bytes),
        move: (to, options) => f.move(new File(fileUrl(to.path)), options),
        delete: () => f.delete(),
      };
    },
    makeDirectory(path) {
      new Directory(fileUrl(path)).create({ intermediates: true, idempotent: true });
    },
    listDirectory(path) {
      const d = new Directory(fileUrl(path));
      if (!d.exists) return [];
      const entries: DirectoryEntry[] = [];
      // expo-file-system's Directory.list() distinguishes directories from files (no lstat API)
      for (const item of d.list()) {
        if (!(item instanceof File)) continue;
        const p = pathOf(item.uri);
        const slash = p.lastIndexOf("/");
        entries.push({ name: slash >= 0 ? p.slice(slash + 1) : p, isFile: true });
      }
      return entries;
    },
    uuid: () => crypto.randomUUID(),
  };
}

/**
 * The install's key in the Keychain (iOS) or the Keystore (Android). Readable after the first unlock since a restart,
 * so a check in the background works while the phone is locked; never in a backup or on another device (a restored phone
 * signs in again: its sealed secrets can't be opened without this key).
 */
export const secureKeyStore: KeyStore = {
  get: (name) => getItemAsync(name, { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
  set: (name, value) => setItemAsync(name, value, { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
};

/** Plan 372 (Astra's review, 12): a Restore still owed an answer, kept across a quit for the root's next drain */
export const restoreMark: RestoreMark = {
  get: async () => (await secureKeyStore.get("terno.apple.restore")) === "1",
  set: (on) => secureKeyStore.set("terno.apple.restore", on ? "1" : "0"),
};

/**
 * The phone's Platform: ids from the device's CSPRNG, the RuntimeScheduler's low-priority tasks, cache files beside the
 * database. Bodies are prepared by the SQLite driver's worker (`jsiSqliteDriver`), not here.
 */
export function mobilePlatform(): Platform {
  return {
    uuid: () => crypto.randomUUID(),
    yield: nextTask,
    files: platformFiles(expoFileSystem()),
  };
}

/** iOS's sign-in sheet (ASWebAuthenticationSession), sharing Safari's sign-ins: not ephemeral (plan 379 §4) */
export const systemAuthBrowser: AuthBrowser = {
  open: (url, returnTo) => openAuthSessionAsync(url, returnTo, { preferEphemeralSession: false }),
  // Android has no session to dismiss (a Custom Tab): expo-web-browser's call is iOS's only (plan 384, Neon 10)
  dismiss: () => {
    if (System.OS === "ios") dismissAuthSession();
  },
};
