import { describe, expect, it } from "vitest";
import { mobileCipher, SECRET_KEY_NAME, type KeyStore } from "./cipher";

function memoryStore(initial: Record<string, string> = {}): KeyStore & { values: Map<string, string>; sets: number } {
  const values = new Map(Object.entries(initial));
  const store = {
    values,
    sets: 0,
    get: async (name: string) => values.get(name) ?? null,
    set: async (name: string, value: string) => {
      store.sets++;
      values.set(name, value);
    },
  };
  return store;
}

describe("plan 376: the phone's secrets", () => {
  it("makes its key once and keeps it: a secret sealed before a restart opens after", async () => {
    const store = memoryStore();
    const sealed = await (await mobileCipher(store)).encrypt("refresh-token ñ");
    expect(store.values.get(SECRET_KEY_NAME)).toMatch(/^[0-9a-f]{64}$/);
    expect(await (await mobileCipher(store)).decrypt(sealed)).toBe("refresh-token ñ");
    expect(store.sets).toBe(1);
  });

  it("a different key opens nothing, and a stored value that isn't a key is never replaced", async () => {
    const sealed = await (await mobileCipher(memoryStore())).encrypt("x");
    await expect((await mobileCipher(memoryStore())).decrypt(sealed)).rejects.toThrow();
    const odd = memoryStore({ [SECRET_KEY_NAME]: "not a key" });
    await expect(mobileCipher(odd)).rejects.toThrow("not one Terno made");
    expect(odd.values.get(SECRET_KEY_NAME)).toBe("not a key");
  });
});
