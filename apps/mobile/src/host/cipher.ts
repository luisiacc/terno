import { aesGcmSecretCipher, type SecretCipher } from "@terno/backend/portable";

/** Where the install's key lives: the Keychain on iOS, the Keystore on Android (expo-secure-store), a map in tests. */
export interface KeyStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
}

export const SECRET_KEY_NAME = "terno.secrets-v1";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (h) => parseInt(h, 16));

/** The key each store is giving, made or read once a run: two opens at once get the same one. */
const installing = new WeakMap<KeyStore, Promise<string>>();

/**
 * Stores whose key write failed this run. Android's SharedPreferences takes a value into memory before its disk commit,
 * so after a failed first write the next read gives that value back though the disk never got it: sealing under it
 * would orphan the secrets at the next launch (Astra's review of plan 384, 3). Such a store must write what it holds
 * again, and succeed, before its key is used.
 */
const unsaved = new WeakSet<KeyStore>();

/**
 * The install's key, made on first launch. One read and at most one write per store a run, shared by every caller: two
 * opens that both found none would otherwise each make one, and the second write would orphan what the first sealed
 * (Astra's review of step 3, 1). A failure isn't kept, so a later open tries again.
 */
function installKey(store: KeyStore): Promise<string> {
  let pending = installing.get(store);
  if (!pending) {
    pending = (async () => {
      const stored = await store.get(SECRET_KEY_NAME);
      if (stored !== null && !unsaved.has(store)) return stored;
      const key = stored ?? hex(crypto.getRandomValues(new Uint8Array(32)));
      try {
        await store.set(SECRET_KEY_NAME, key);
      } catch (error) {
        unsaved.add(store);
        throw error;
      }
      unsaved.delete(store);
      return key;
    })();
    installing.set(store, pending);
    pending.catch(() => installing.delete(store));
  }
  return pending;
}

/**
 * Plan 376 §4: the phone's secrets at rest (Gmail and Outlook sessions, AI keys), in the web's format
 * (aesGcmSecretCipher) under a 256-bit key made on first launch and kept in the system's key store. The key never
 * reaches the database or its backups; a store that holds something else than a key is a failure, never replaced: that
 * would make every sealed secret unreadable.
 */
export async function mobileCipher(store: KeyStore): Promise<SecretCipher> {
  const stored = await installKey(store);
  if (!/^[0-9a-f]{64}$/.test(stored)) throw new Error("The secret key in the system's key store is not one Terno made");
  const key = await crypto.subtle.importKey("raw", unhex(stored), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return aesGcmSecretCipher(key);
}
