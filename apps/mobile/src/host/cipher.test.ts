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

  it("Astra's review of step 3 (1): two opens at once make one key, and what either sealed opens after a restart", async () => {
    const values = new Map<string, string>();
    let reads = 0;
    let release!: () => void;
    const bothAsked = new Promise<void>((resolve) => (release = resolve));
    const racing: KeyStore = {
      async get(name) {
        if (++reads === 2) release();
        await bothAsked;
        return values.get(name) ?? null;
      },
      set: async (name, value) => void values.set(name, value),
    };
    setTimeout(() => release(), 50); // with one read only (the fix), nothing else lets it go
    const [a, b] = await Promise.all([mobileCipher(racing), mobileCipher(racing)]);
    const sealed = [await a.encrypt("from a"), await b.encrypt("from b")];
    const restarted = await mobileCipher(memoryStore(Object.fromEntries(values)));
    expect(await restarted.decrypt(sealed[0]!)).toBe("from a");
    expect(await restarted.decrypt(sealed[1]!)).toBe("from b");
  });

  it("a key store that fails isn't remembered: the next open tries again", async () => {
    let fail = true;
    const store = memoryStore();
    const flaky: KeyStore = { get: async (n) => { if (fail) throw new Error("locked"); return store.get(n); }, set: store.set };
    await expect(mobileCipher(flaky)).rejects.toThrow("locked");
    fail = false;
    await expect(mobileCipher(flaky)).resolves.toBeDefined();
  });

  it("Astra's review of plan 384 (3): after a failed first write, the key is sealed under only once a write of it lands on disk", async () => {
    // Android's SharedPreferences: a write reaches memory before its disk commit, so a failed commit is still read back
    const disk = new Map<string, string>();
    const memory = new Map<string, string>();
    let commits = 0;
    let failCommits = 2;
    const prefs: KeyStore = {
      get: async (name) => memory.get(name) ?? null,
      set: async (name, value) => {
        memory.set(name, value);
        commits++;
        if (failCommits-- > 0) throw new Error("Could not save the value");
        disk.set(name, value);
      },
    };
    await expect(mobileCipher(prefs)).rejects.toThrow("Could not save");
    // the cached value alone isn't enough: the next open writes it again, and that write failing fails the open too
    await expect(mobileCipher(prefs)).rejects.toThrow("Could not save");
    const cipher = await mobileCipher(prefs);
    expect(commits).toBe(3);
    expect(disk.get(SECRET_KEY_NAME)).toBe(memory.get(SECRET_KEY_NAME));
    const sealed = await cipher.encrypt("refresh-token");
    const restarted = await mobileCipher(memoryStore(Object.fromEntries(disk)));
    expect(await restarted.decrypt(sealed)).toBe("refresh-token");
    // once it landed, later opens only read
    await mobileCipher(prefs);
    expect(commits).toBe(3);
  });
});
