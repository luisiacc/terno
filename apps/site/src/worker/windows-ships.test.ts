/**
 * Plan 367: the Worker once Windows ships (`WINDOWS_STORE` set; it's null until the owner has the Store's product ID):
 * Windows' clicks go to the Store's web installer and the waitlist is closed. The pages' side is ../windows-ships.test.ts.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../windows", async (original) => ({ ...(await original<typeof import("../windows")>()), WINDOWS_STORE: { productId: "9NTERNOTEST1", since: "2026-12-20" } }));

const { default: worker } = await import("./index");

describe("plan 367: the Worker once Windows ships", () => {
  it("the Worker sends Windows' clicks to the Store and closes the waitlist: its page and form lead to the downloads, storing nothing", async () => {
    // D1 as the Worker uses it: the waitlist's writes (run) and the download tallies (batch) each kept
    let stored = 0;
    const tallies: string[] = [];
    const DB = {
      prepare: () => ({ bind: (...args: unknown[]) => ({ args, run: async () => (stored++, { meta: { changes: 1 } }), first: async () => null }) }),
      batch: async (statements: { args: unknown[] }[]) => void tallies.push(...statements.map((s) => s.args.slice(1).join(" "))),
    } as unknown as D1Database;
    const env = { DB, ASSETS: { fetch: async () => new Response("asset") } } as never;
    const work: Promise<unknown>[] = [];
    const ctx = { waitUntil: (w: Promise<unknown>) => void work.push(w), passThroughOnException: () => {} } as unknown as ExecutionContext;
    const get = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://terno.app${path}`, init), env, ctx);
    const edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
    const download = await get("/download/windows", { headers: { "user-agent": edge, referer: "https://terno.app/" } });
    expect([download.status, download.headers.get("location"), download.headers.get("cache-control")]).toEqual([302, "https://get.microsoft.com/installer/download/9NTERNOTEST1", "no-store"]);
    // counted after the response as the Store's (plan 363's four tallies; Codex review: the wiring, not only the report)
    await Promise.all(work);
    expect(tallies.sort()).toEqual(["microsoft-store agent browser", "microsoft-store country XX", "microsoft-store from /", "microsoft-store os windows"]);
    for (const [path, to] of [
      ["/waitlist/", "https://terno.app/#download"],
      ["/es/waitlist/", "https://terno.app/es/#download"],
    ]) {
      const res = await get(path);
      // never cached, so a browser can't keep skipping the waitlist's page if the ID were unset again
      expect([res.status, res.headers.get("location"), res.headers.get("cache-control")], path).toEqual([301, to, "no-store"]);
    }
    const form = (body: string, type: string) => get("/api/waitlist", { method: "POST", body, headers: { "content-type": type } });
    const es = await form("email=a%40b.co&platform=windows&lang=es", "application/x-www-form-urlencoded");
    expect([es.status, es.headers.get("location"), es.headers.get("cache-control")]).toEqual([303, "https://terno.app/es/#download", "no-store"]);
    const en = await form("email=a%40b.co&platform=windows&lang=en", "application/x-www-form-urlencoded");
    expect(en.headers.get("location")).toBe("https://terno.app/#download");
    // a body too big to read its language from still lands on the downloads, in English
    const big = await form(`lang=es&pad=${"x".repeat(3000)}`, "application/x-www-form-urlencoded");
    expect(big.headers.get("location")).toBe("https://terno.app/#download");
    // the old page's script asks in JSON and reads JSON: "full" is its own "The list is full for now. Check back soon."
    const js = await form(JSON.stringify({ email: "a@b.co", platform: "windows" }), "application/json");
    expect([js.status, await js.json()]).toEqual([410, { ok: false, error: "full" }]);
    expect(stored).toBe(0);
  });
});
