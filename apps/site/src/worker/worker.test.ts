import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { deploySteps, PLANS_URL, priceProblem, pricesAt, runSteps } from "../deploy-steps.mjs";
import { downloadsQuery, formatReport, githubCounts, sinceDay } from "../downloads-report.mjs";
import { csvCell, rowsFromWrangler, toCsv, waitlistQuery } from "../waitlist-csv.mjs";
import { countable, countDownload, fromOf, isBot, osOf, talliesOf } from "./download-counts";
import { handleDownload, isTarget, KEEP_FAILED_S, KEEP_FOUND_S, pickAssets, TARGETS } from "./download";
import { isStoreId, STORE_FILE, storeInstallerUrl, WINDOWS_STORE } from "../windows";
import { secure } from "./headers";
import worker, { type Env } from "./index";
import { MAX_ROWS, closedWaitlist, handleWaitlist, parseFields, validEmail } from "./waitlist";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
/**
 * D1 on a real SQLite (node:sqlite) with every migration in order, so the SQL the Worker runs is the SQL tested.
 * `fail` makes every statement throw, as a D1 outage would.
 */
function fakeDb(o: { fail?: boolean } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
  let queue: Promise<unknown> = Promise.resolve();
  const keys = () => (sqlite.prepare("SELECT email, platform FROM waitlist ORDER BY email, platform").all() as { email: string; platform: string }[]).map((r) => `${r.email}|${r.platform}`);
  const db = {
    sqlite,
    keys,
    prepare(sql: string) {
      let args: SQLInputValue[] = [];
      const stmt = {
        bind: (...a: SQLInputValue[]) => ((args = a), stmt),
        first: async () => {
          if (o.fail) throw new Error("D1 down");
          return sqlite.prepare(sql).get(...args) ?? null;
        },
        run: async () => {
          if (o.fail) throw new Error("D1 down");
          return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
        },
      };
      return stmt;
    },
    /** D1's batch: every statement or none, one batch at a time as D1 runs them */
    batch(stmts: { run: () => Promise<unknown> }[]) {
      const run = queue.then(async () => {
        if (o.fail) throw new Error("D1 down");
        sqlite.exec("BEGIN");
        try {
          const out = [];
          for (const s of stmts) out.push(await s.run());
          sqlite.exec("COMMIT");
          return out;
        } catch (e) {
          sqlite.exec("ROLLBACK");
          throw e;
        }
      });
      queue = run.catch(() => {});
      return run;
    },
    /** the download tallies, as "file dimension=value count" */
    counts: () =>
      (sqlite.prepare("SELECT day, file, dimension, value, count FROM download_counts ORDER BY file, dimension, value").all() as { day: string; file: string; dimension: string; value: string; count: number }[]).map(
        (r) => `${r.file} ${r.dimension}=${r.value} ${r.count}`,
      ),
  };
  return db as unknown as D1Database & { keys: () => string[]; counts: () => string[]; sqlite: DatabaseSync };
}
/** n rows from other people */
function fill(db: { sqlite: DatabaseSync }, n: number) {
  const insert = db.sqlite.prepare("INSERT INTO waitlist (email, platform, created_at) VALUES (?, 'linux', 0)");
  for (let i = 0; i < n; i++) insert.run(`p${i}@example.com`);
}
const limiter = (ok: boolean) => ({ limit: async () => ({ success: ok }) }) as unknown as RateLimit;
const post = (body: string, type = "application/json", headers: Record<string, string> = {}) =>
  new Request("https://terno.app/api/waitlist", { method: "POST", body, headers: { "content-type": type, ...headers } });

describe("waitlist", () => {
  it("stores a valid email once per platform, lowercased; a repeat is a quiet success", async () => {
    const DB = fakeDb();
    for (const email of ["Ana@Example.com", "ana@example.com"]) {
      const res = await handleWaitlist(post(JSON.stringify({ email, platform: "linux" })), { DB });
      expect(await res.json()).toEqual({ ok: true });
    }
    await handleWaitlist(post(JSON.stringify({ email: "ana@example.com", platform: "windows" })), { DB });
    expect(DB.keys()).toEqual(["ana@example.com|linux", "ana@example.com|windows"]);
  });

  it("refuses bad emails, unknown platforms, malformed JSON, non-strings and repeated form fields", async () => {
    const DB = fakeDb();
    const cases = [
      post(JSON.stringify({ email: "nope", platform: "linux" })),
      post(JSON.stringify({ email: "a@b.co", platform: "beos" })),
      post("{not json"),
      post(JSON.stringify(["a@b.co"])),
      post(JSON.stringify({ email: ["a@b.co"], platform: "linux" })),
    ];
    for (const req of cases) {
      const res = await handleWaitlist(req, { DB });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error: "invalid" });
    }
    const form = await handleWaitlist(post("email=a%40b.co&email=c%40d.co&platform=linux", "application/x-www-form-urlencoded"), { DB });
    expect(form.headers.get("location")).toBe("/waitlist/#invalid");
    expect(DB.keys().length).toBe(0);
  });

  it("refuses an unknown content type and a body over 2 KB whatever Content-Length says", async () => {
    const DB = fakeDb();
    expect((await handleWaitlist(post("email=a@b.co", "text/plain"), { DB })).status).toBe(415);
    const big = JSON.stringify({ email: "a@b.co", platform: "linux", pad: "x".repeat(3000) });
    const res = await handleWaitlist(post(big, "application/json", { "content-length": "10" }), { DB });
    expect(res.status).toBe(413);
    expect(DB.keys().length).toBe(0);
  });

  it("without JS answers 303 to the waitlist page's outcome, in the form's language", async () => {
    const DB = fakeDb();
    const ok = await handleWaitlist(post("email=a%40b.co&platform=windows&lang=es", "application/x-www-form-urlencoded"), { DB });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/es/waitlist/#thanks");
    const bad = await handleWaitlist(post("email=x&platform=windows&lang=en", "application/x-www-form-urlencoded"), { DB });
    expect(bad.headers.get("location")).toBe("/waitlist/#invalid");
  });

  it("thanks a bot that fills the honeypot and stores nothing", async () => {
    const DB = fakeDb();
    const res = await handleWaitlist(post(JSON.stringify({ email: "bot@spam.co", platform: "linux", website: "http://spam" })), { DB });
    expect(await res.json()).toEqual({ ok: true });
    expect(DB.keys().length).toBe(0);
  });

  it("says busy when rate limited, full at the cap, error when D1 fails", async () => {
    const body = JSON.stringify({ email: "a@b.co", platform: "linux" });
    expect(await (await handleWaitlist(post(body), { DB: fakeDb(), WAITLIST_LIMIT: limiter(false) })).json()).toEqual({ ok: false, error: "busy" });
    expect(await (await handleWaitlist(post(body), { DB: fakeDb({ fail: true }) })).json()).toEqual({ ok: false, error: "error" });
  });

  it("holds the cap in one statement: at the boundary only one of two sign-ups gets in; a repeat is still thanked when full", async () => {
    const DB = fakeDb();
    fill(DB, 9);
    const [a, b] = await Promise.all(["a@x.co", "b@x.co"].map((email) => handleWaitlist(post(JSON.stringify({ email, platform: "windows" })), { DB }, 10).then((r) => r.json())));
    expect([a, b]).toContainEqual({ ok: true });
    expect([a, b]).toContainEqual({ ok: false, error: "full" });
    expect(DB.keys()).toHaveLength(10);
    const winner = (a as { ok: boolean }).ok ? "a@x.co" : "b@x.co";
    expect(await (await handleWaitlist(post(JSON.stringify({ email: winner, platform: "windows" })), { DB }, 10)).json()).toEqual({ ok: true });
    expect(DB.keys()).toHaveLength(10);
    expect(MAX_ROWS).toBe(50_000);
  });

  it("keeps the first Apple-silicon build's list apart from Intel Macs", async () => {
    const DB = fakeDb();
    for (const platform of ["mac", "mac-intel"]) await handleWaitlist(post(JSON.stringify({ email: "m@x.co", platform })), { DB });
    expect(DB.keys()).toEqual(["m@x.co|mac", "m@x.co|mac-intel"]);
  });

  it("refuses control characters and invalid domains without storing them", async () => {
    const DB = fakeDb();
    for (const email of ["a\u0000@b.co", "a@-bad-.example", "a@b.c0", "a\t@b.co"]) {
      const res = await handleWaitlist(post(`{"email":"${email}","platform":"linux"}`), { DB });
      expect(await res.json(), email).toEqual({ ok: false, error: "invalid" });
    }
    expect(DB.keys()).toEqual([]);
  });

  it("plan 367: closed, it answers only the waitlist's page and form, storing nothing", async () => {
    const at = (path: string, init?: RequestInit) => {
      const req = new Request(`https://terno.app${path}`, init);
      return closedWaitlist(req, new URL(req.url));
    };
    for (const [path, to] of [
      ["/waitlist/", "https://terno.app/#download"],
      ["/waitlist", "https://terno.app/#download"],
      ["/es/waitlist/", "https://terno.app/es/#download"],
    ]) {
      const res = (await at(path))!;
      expect([res.status, res.headers.get("location"), res.headers.get("cache-control")], path).toEqual([301, to, "no-store"]);
    }
    const form = (body: string, type = "application/x-www-form-urlencoded") => at("/api/waitlist", { method: "POST", body, headers: { "content-type": type } });
    expect((await form("email=a%40b.co&platform=windows&lang=es"))!.headers.get("location")).toBe("https://terno.app/es/#download");
    expect((await form("email=a%40b.co&platform=windows&lang=es", "multipart/form-data; boundary=x"))!.status).toBe(303);
    // too big to read: English
    expect((await form(`lang=es&pad=${"x".repeat(3000)}`))!.headers.get("location")).toBe("https://terno.app/#download");
    const js = (await form(JSON.stringify({ email: "a@b.co", platform: "windows" }), "application/json; charset=utf-8"))!;
    expect([js.status, await js.json()]).toEqual([410, { ok: false, error: "full" }]);
    for (const [path, init] of [["/api/waitlist", undefined], ["/waitlists/", undefined], ["/es/waitlist/x", undefined], ["/api/other", { method: "POST", body: "" }]] as const) expect(await at(path, init), path).toBeNull();
  });

  it("validates emails plainly", () => {
    expect(validEmail("a@b.co")).toBe(true);
    expect(validEmail("first.last+tag@mail.example-site.com")).toBe(true);
    for (const e of ["a@b", "a b@c.co", "@b.co", "a@.co", "a@b..co", `${"a".repeat(65)}@b.co`, "a@b@c.co", "a@b-.co", "a\u007f@b.co"]) expect(validEmail(e), e).toBe(false);
    expect(parseFields("", "application/json")).toBeNull();
  });
});

/** a release as GitHub's API gives it, holding these files */
const release = (o: { draft?: boolean; prerelease?: boolean; files: string[]; host?: string }) => ({
  draft: o.draft ?? false,
  prerelease: o.prerelease ?? false,
  assets: o.files.map((name) => ({ name, browser_download_url: `${o.host ?? "https://github.com/luisiacc/terno/releases/download/v1"}/${name}` })),
});
const ALL = ["Terno-1.2.0-arm64.dmg", "Terno-1.2.0-arm64-mac.zip", "Terno-1.2.0-x64.dmg", "Terno-1.2.0-x64-mac.zip", "Terno-1.2.0-linux-amd64.deb", "Terno-1.2.0-linux-arm64.deb", "Terno-1.2.0-linux-x86_64.rpm", "Terno-1.2.0-linux-aarch64.rpm"];
const latest = (r: ReturnType<typeof release> | null) => async (url: string | URL | Request) => {
  expect(String(url)).toBe("https://api.github.com/repos/luisiacc/terno/releases/latest");
  return r ? Response.json(r) : new Response("Not Found", { status: 404 });
};
/** the Cache API, enough for one key: an entry lasts its `max-age` on this clock, as Cloudflare's does */
const memoryCache = (clock = { now: 0 }) => {
  const m = new Map<string, { res: Response; until: number }>();
  return {
    match: async (r: Request) => {
      const e = m.get(r.url);
      return e && clock.now < e.until ? e.res.clone() : undefined;
    },
    put: async (r: Request, res: Response) => void m.set(r.url, { res, until: clock.now + Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")![1]) * 1000 }),
  } as unknown as Cache;
};

describe("download", () => {
  it("names each target's own file in the latest release: each Mac's DMG and the four Linux packages", () => {
    expect(pickAssets(release({ files: ALL }))).toEqual({
      "/download/mac": { url: "https://github.com/luisiacc/terno/releases/download/v1/Terno-1.2.0-arm64.dmg", name: "Terno-1.2.0-arm64.dmg" },
      "/download/mac-intel": { url: "https://github.com/luisiacc/terno/releases/download/v1/Terno-1.2.0-x64.dmg", name: "Terno-1.2.0-x64.dmg" },
      "/download/linux/deb": { url: "https://github.com/luisiacc/terno/releases/download/v1/Terno-1.2.0-linux-amd64.deb", name: "Terno-1.2.0-linux-amd64.deb" },
      "/download/linux/deb-arm64": { url: "https://github.com/luisiacc/terno/releases/download/v1/Terno-1.2.0-linux-arm64.deb", name: "Terno-1.2.0-linux-arm64.deb" },
      "/download/linux/rpm": { url: "https://github.com/luisiacc/terno/releases/download/v1/Terno-1.2.0-linux-x86_64.rpm", name: "Terno-1.2.0-linux-x86_64.rpm" },
      "/download/linux/rpm-arm64": { url: "https://github.com/luisiacc/terno/releases/download/v1/Terno-1.2.0-linux-aarch64.rpm", name: "Terno-1.2.0-linux-aarch64.rpm" },
    });
    // a release with only some files names only those; a draft or prerelease (never "latest", but checked) none
    expect(pickAssets(release({ files: ["Terno-1.2.0-arm64.dmg"] }))).toEqual({ "/download/mac": { url: expect.stringMatching(/arm64\.dmg$/), name: "Terno-1.2.0-arm64.dmg" } });
    // plan 359: each Mac only its own DMG, never the other's in its place
    expect(pickAssets(release({ files: ["Terno-1.2.0-x64.dmg"] }))).toEqual({ "/download/mac-intel": { url: expect.stringMatching(/x64\.dmg$/), name: "Terno-1.2.0-x64.dmg" } });
    expect(pickAssets(release({ draft: true, files: ALL }))).toEqual({});
    // the guard itself, with files whose names would pass (Codex review: nightly names alone never reached it)
    expect(pickAssets(release({ prerelease: true, files: ALL }))).toEqual({});
    // a nightly's file name never passes for a stable one, and nothing is followed off GitHub's download host
    expect(pickAssets(release({ files: ["Terno-1.3.0-nightly.2-linux-amd64.deb"] }))).toEqual({});
    expect(pickAssets(release({ files: ALL, host: "https://evil.example" }))).toEqual({});
    expect(pickAssets(null)).toEqual({});
  });

  it("a release from before plan 359 (Apple silicon only): the Intel download says where else, the Mac's still downloads", async () => {
    const fetcher = latest(release({ files: ["Terno-1.2.0-arm64.dmg"] }));
    expect((await handleDownload(new Request("https://terno.app/download/mac-intel"), { fetcher, cache: null })).headers.get("location")).toBe("https://terno.app/download/");
    expect((await handleDownload(new Request("https://terno.app/download/mac"), { fetcher, cache: null })).headers.get("location")).toMatch(/arm64\.dmg$/);
  });

  it("redirects every target to its file; without one, to the page that says where else, in the visitor's language", async () => {
    for (const target of Object.keys(TARGETS)) {
      const found = await handleDownload(new Request(`https://terno.app${target}`), { fetcher: latest(release({ files: ALL })), cache: null });
      expect(found.status, target).toBe(302);
      expect(found.headers.get("location"), target).toBe(pickAssets(release({ files: ALL }))[target as keyof typeof TARGETS]!.url);
    }
    for (const fetcher of [latest(null), latest(release({ files: [] })), async () => new Response("rate limited", { status: 403 }), async () => { throw new Error("offline"); }]) {
      expect((await handleDownload(new Request("https://terno.app/download/mac"), { fetcher, cache: null })).headers.get("location")).toBe("https://terno.app/download/");
      expect((await handleDownload(new Request("https://terno.app/download/mac?lang=es"), { fetcher, cache: null })).headers.get("location")).toBe("https://terno.app/es/download/");
      // plan 359: the Intel Mac's falls back as the Mac's does, never to the Linux page
      expect((await handleDownload(new Request("https://terno.app/download/mac-intel?lang=es"), { fetcher, cache: null })).headers.get("location")).toBe("https://terno.app/es/download/");
      expect((await handleDownload(new Request("https://terno.app/download/linux/rpm-arm64"), { fetcher, cache: null })).headers.get("location")).toBe("https://terno.app/download/linux/#unavailable");
      expect((await handleDownload(new Request("https://terno.app/download/linux/deb?lang=es"), { fetcher, cache: null })).headers.get("location")).toBe("https://terno.app/es/download/linux/#unavailable");
    }
  });

  it("knows only its own paths", () => {
    expect(isTarget("/download/linux/deb")).toBe(true);
    for (const p of ["/download/linux/", "/download/linux", "/download/linux/snap", "/download/", "/download/linux/toString", "/download/mac/"]) expect(isTarget(p), p).toBe(false);
  });

  it("plan 367: Windows' download is the Store's web installer once its ID is set; until then /download/, in the visitor's language; never a GitHub lookup", async () => {
    let lookups = 0;
    const fetcher = async () => (lookups++, new Response("{}"));
    const sent: (string | null)[] = [];
    const served = (file: string | null) => void sent.push(file);
    const store = { productId: "9NTERNOTEST1", since: "2026-12-20" };
    const set = await handleDownload(new Request("https://terno.app/download/windows?lang=es"), { fetcher, cache: null, served, store });
    expect([set.status, set.headers.get("location")]).toEqual([302, "https://get.microsoft.com/installer/download/9NTERNOTEST1"]);
    for (const [path, to] of [
      ["/download/windows", "https://terno.app/download/"],
      ["/download/windows?lang=es", "https://terno.app/es/download/"],
    ]) {
      const unset = await handleDownload(new Request(`https://terno.app${path}`), { fetcher, cache: null, served, store: null });
      expect([unset.status, unset.headers.get("location")], path).toEqual([302, to]);
    }
    // counted as the Store's when it was sent there, by its path when it wasn't (plan 363)
    expect(sent).toEqual([STORE_FILE, null, null]);
    expect(lookups).toBe(0);
    expect(isTarget("/download/windows")).toBe(true);
    for (const p of ["/download/windows/", "/download/win", "/download/windows/x64", "/download/windows-arm64"]) expect(isTarget(p), p).toBe(false);
  });

  it("plan 367: a Store ID has the Store's shape; the one in the code, once set, is one, with a real day", () => {
    // an MSIX package's (9 and 11 more): the Store signs only those; a Win32 listing's XP… isn't one (Codex review)
    expect(isStoreId("9NBLGGH4NNS1")).toBe(true);
    for (const bad of ["", "XP9KHM4BK9FZ7Q", "9nblggh4nns1", "9NBLGGH4NNS", "9NBLGGH4NNS12", "8NBLGGH4NNS1", "9NBLGG/../NS1", " 9NBLGGH4NNS1"]) expect(isStoreId(bad), bad).toBe(false);
    expect(storeInstallerUrl({ productId: "9NBLGGH4NNS1", since: "2026-12-20" })).toBe("https://get.microsoft.com/installer/download/9NBLGGH4NNS1");
    if (WINDOWS_STORE) {
      expect(isStoreId(WINDOWS_STORE.productId)).toBe(true);
      expect(new Date(`${WINDOWS_STORE.since}T00:00:00Z`).toISOString().slice(0, 10)).toBe(WINDOWS_STORE.since);
    }
  });
});

describe("download cache", () => {
  it("asks GitHub once for every target, and once for a rush of clicks on a cold cache", async () => {
    let calls = 0;
    const counting = async (url: string | URL | Request) => (calls++, latest(release({ files: ALL }))(url));
    const cache = memoryCache();
    const rush = await Promise.all(Object.keys(TARGETS).flatMap((t) => [1, 2].map(() => handleDownload(new Request(`https://terno.app${t}`), { fetcher: counting, cache }))));
    expect(rush.every((r) => r.status === 302 && r.headers.get("location")!.startsWith("https://github.com/"))).toBe(true);
    expect(calls).toBe(1);
    for (const t of Object.keys(TARGETS)) await handleDownload(new Request(`https://terno.app${t}`), { fetcher: counting, cache });
    expect(calls).toBe(1);
  });

  it("hands the shared lookup to the Worker to finish, so a cancelled first click can't strand the rest", async () => {
    let resolveFetch: ((r: Response) => void) | null = null;
    const slow = () => new Promise<Response>((r) => (resolveFetch = r));
    const handed: Promise<unknown>[] = [];
    const first = handleDownload(new Request("https://terno.app/download/mac"), { fetcher: slow, cache: null, waitUntil: (w) => handed.push(w) });
    const second = handleDownload(new Request("https://terno.app/download/linux/deb"), { fetcher: slow, cache: null, waitUntil: (w) => handed.push(w) });
    // one lookup, handed over once, by the click that began it
    expect(handed).toHaveLength(1);
    // GitHub is asked a moment later (after the cache is looked at), then answers
    while (!resolveFetch) await new Promise((r) => setTimeout(r, 0));
    resolveFetch(Response.json(release({ files: ALL })));
    await handed[0];
    expect((await first).headers.get("location")).toMatch(/arm64\.dmg$/);
    expect((await second).headers.get("location")).toMatch(/linux-amd64\.deb$/);
  });

  it("keeps a found release for ten minutes and a failure for one, then asks again", async () => {
    expect([KEEP_FOUND_S, KEEP_FAILED_S]).toEqual([600, 60]);
    const clock = { now: 0 };
    let calls = 0;
    let up = false;
    const github = async (url: string | URL | Request) => (calls++, up ? latest(release({ files: ALL }))(url) : new Response("rate limited", { status: 403 }));
    const cache = memoryCache(clock);
    const click = () => handleDownload(new Request("https://terno.app/download/linux/deb"), { fetcher: github, cache });
    expect((await click()).headers.get("location")).toBe("https://terno.app/download/linux/#unavailable");
    up = true;
    clock.now = 59_000;
    await click();
    expect(calls).toBe(1);
    clock.now = 61_000;
    expect((await click()).headers.get("location")).toMatch(/linux-amd64\.deb$/);
    expect(calls).toBe(2);
    clock.now = 61_000 + 599_000;
    await click();
    expect(calls).toBe(2);
    clock.now = 61_000 + 601_000;
    await click();
    expect(calls).toBe(3);
  });

  it("remembers a failed lookup too, so an outage isn't hit on every click", async () => {
    const req = new Request("https://terno.app/download/linux/deb");
    let offline = 0;
    const cache = memoryCache();
    for (let i = 0; i < 3; i++) await handleDownload(req, { fetcher: async () => { offline++; throw new Error("offline"); }, cache });
    expect(offline).toBe(1);
  });
});

const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
/** a click on a download path, as Cloudflare hands it over */
const click = (path: string, o: { ua?: string; referer?: string; country?: string; method?: string; headers?: Record<string, string> } = {}) => {
  const req = new Request(`https://terno.app${path}`, {
    method: o.method ?? "GET",
    headers: { "user-agent": o.ua ?? SAFARI, "cf-connecting-ip": "203.0.113.9", ...(o.referer ? { referer: o.referer } : {}), ...o.headers },
  });
  Object.defineProperty(req, "cf", { value: { country: o.country ?? "ES" }, configurable: true });
  return req;
};
const DAY0 = Date.UTC(2026, 11, 8, 12);

describe("download counts", () => {
  it("reads the system from the agent: iPhones and Android before the systems they name, ChromeOS apart", () => {
    const cases: [string, string][] = [
      [SAFARI, "mac"],
      ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "windows"],
      [FIREFOX_LINUX, "linux"],
      ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", "ios"],
      ["Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", "android"],
      ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "chromeos"],
      ["Something/1.0", "other"],
    ];
    for (const [ua, os] of cases) expect(osOf(ua), ua).toBe(os);
  });

  it("counts agents that name themselves, and none at all, as bots; browsers as browsers", () => {
    for (const ua of ["", "  ", "curl/8.7.1", "Wget/1.24", "python-requests/2.32", "Go-http-client/2.0", "Mozilla/5.0 (compatible; Googlebot/2.1)", "Mozilla/5.0 (compatible; bingbot/2.0)", "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/131.0", "Slackbot-LinkExpanding 1.0", "node-fetch", "undici"]) expect(isBot(ua), ua).toBe(true);
    for (const ua of [SAFARI, FIREFOX_LINUX]) expect(isBot(ua), ua).toBe(false);
  });

  it("keeps where a click came from to a closed set: own pages by path, known sources by name, never an address", () => {
    expect(fromOf(null, "terno.app")).toBe("none");
    expect(fromOf("https://terno.app/", "terno.app")).toBe("/");
    expect(fromOf("https://terno.app/es/download/linux/?x=1#y", "terno.app")).toBe("/es/download/linux/");
    // a forged own path (an email in it) is only "terno.app"
    expect(fromOf("https://terno.app/ana@example.com/", "terno.app")).toBe("terno.app");
    // the blog, its index and every post, is one label; a forged post path is still only that
    expect(fromOf("https://terno.app/blog/", "terno.app")).toBe("/blog/");
    expect(fromOf("https://terno.app/blog/some-guide/?ref=x", "terno.app")).toBe("/blog/");
    expect(fromOf("https://terno.app/blog/ana@example.com/", "terno.app")).toBe("/blog/");
    // a page outside the fixed ones (a design preview) is only "terno.app"
    expect(fromOf("https://terno.app/designs/lumen/", "terno.app")).toBe("terno.app");
    expect(fromOf("https://www.google.com/", "terno.app")).toBe("google");
    expect(fromOf("https://www.google.co.uk/", "terno.app")).toBe("google");
    expect(fromOf("https://news.ycombinator.com/item?id=1", "terno.app")).toBe("hackernews");
    expect(fromOf("https://t.co/abc", "terno.app")).toBe("x");
    expect(fromOf("https://old.reddit.com/r/linux/", "terno.app")).toBe("reddit");
    expect(fromOf("https://github.com/luisiacc/terno", "terno.app")).toBe("github");
    // an IP, a company's own host, a look-alike, junk: "other", never their names
    for (const ref of ["http://192.168.1.20/", "https://mail.acme-corp.example/", "https://google.evil.example/", "https://notgithub.com/", "not a url", "ftp://github.com/"]) expect(fromOf(ref, "terno.app"), ref).toBe("other");
    // the preview Worker's own host is its own
    expect(fromOf("https://terno-site-preview.x.workers.dev/download/", "terno-site-preview.x.workers.dev")).toBe("/download/");
  });

  it("counts only a GET that isn't a prefetch", () => {
    expect(countable(click("/download/mac"))).toBe(true);
    for (const method of ["HEAD", "POST", "OPTIONS"]) expect(countable(click("/download/mac", { method })), method).toBe(false);
    for (const headers of [{ "sec-purpose": "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { purpose: "prefetch" }, { "x-moz": "prefetch" }]) expect(countable(click("/download/mac", { headers })), JSON.stringify(headers)).toBe(false);
  });

  it("tallies a browser four ways, apart; a bot only as a bot; a click with no file only as what it was", () => {
    expect(talliesOf(click("/download/mac", { referer: "https://terno.app/", country: "US" }), true)).toEqual([
      { dimension: "agent", value: "browser" },
      { dimension: "country", value: "US" },
      { dimension: "from", value: "/" },
      { dimension: "os", value: "mac" },
    ]);
    expect(talliesOf(click("/download/mac", { ua: "curl/8" }), true)).toEqual([{ dimension: "agent", value: "bot" }]);
    expect(talliesOf(click("/download/mac"), false)).toEqual([{ dimension: "agent", value: "browser" }]);
    // Cloudflare's country or XX, nothing else
    const odd = click("/download/mac");
    Object.defineProperty(odd, "cf", { value: { country: "<script>" } });
    expect(talliesOf(odd, true)[1]).toEqual({ dimension: "country", value: "XX" });
  });

  it("adds one per tally per day: the first makes the rows, the same again adds, another day its own", async () => {
    const DB = fakeDb();
    await countDownload(click("/download/linux/deb", { ua: FIREFOX_LINUX, referer: "https://terno.app/download/linux/" }), "Terno-1.0.2-linux-amd64.deb", true, { DB }, DAY0);
    await countDownload(click("/download/linux/deb", { ua: FIREFOX_LINUX, referer: "https://www.google.com/", country: "DE" }), "Terno-1.0.2-linux-amd64.deb", true, { DB }, DAY0);
    await countDownload(click("/download/linux/deb", { ua: "curl/8" }), "Terno-1.0.2-linux-amd64.deb", true, { DB }, DAY0);
    expect(DB.counts()).toEqual([
      "Terno-1.0.2-linux-amd64.deb agent=bot 1",
      "Terno-1.0.2-linux-amd64.deb agent=browser 2",
      "Terno-1.0.2-linux-amd64.deb country=DE 1",
      "Terno-1.0.2-linux-amd64.deb country=ES 1",
      "Terno-1.0.2-linux-amd64.deb from=/download/linux/ 1",
      "Terno-1.0.2-linux-amd64.deb from=google 1",
      "Terno-1.0.2-linux-amd64.deb os=linux 2",
    ]);
    await countDownload(click("/download/linux/deb", { ua: "curl/8" }), "Terno-1.0.2-linux-amd64.deb", true, { DB }, DAY0 + 86_400_000);
    expect((DB as unknown as { sqlite: DatabaseSync }).sqlite.prepare("SELECT day, count FROM download_counts WHERE value = 'bot' ORDER BY day").all()).toEqual([
      { day: "2026-12-08", count: 1 },
      { day: "2026-12-09", count: 1 },
    ]);
    // nothing that tells people apart is stored: no IP, no agent string, no address
    const stored = JSON.stringify((DB as unknown as { sqlite: DatabaseSync }).sqlite.prepare("SELECT * FROM download_counts").all());
    for (const leak of ["203.0.113.9", "Firefox", "google.com", "curl"]) expect(stored).not.toContain(leak);
  });

  it("never throws: a rate-limited click, a failing limiter or a D1 outage just isn't counted", async () => {
    const DB = fakeDb();
    await countDownload(click("/download/mac"), "Terno-1.0.2-arm64.dmg", true, { DB, DOWNLOAD_LIMIT: limiter(false) }, DAY0);
    await countDownload(click("/download/mac"), "Terno-1.0.2-arm64.dmg", true, { DB, DOWNLOAD_LIMIT: { limit: async () => { throw new Error("limiter down"); } } as unknown as RateLimit }, DAY0);
    expect(DB.counts()).toEqual([]);
    await expect(countDownload(click("/download/mac"), "Terno-1.0.2-arm64.dmg", true, { DB: fakeDb({ fail: true }) }, DAY0)).resolves.toBeUndefined();
    await countDownload(click("/download/mac"), "Terno-1.0.2-arm64.dmg", true, { DB, DOWNLOAD_LIMIT: limiter(true) }, DAY0);
    expect(DB.counts()).toContain("Terno-1.0.2-arm64.dmg agent=browser 1");
  });
});

describe("downloads report", () => {
  it("takes whole days from 1 (today, UTC) to ten years, and builds its query only from a day", () => {
    expect(sinceDay(1, DAY0)).toBe("2026-12-08");
    expect(sinceDay(30, DAY0)).toBe("2026-11-09");
    for (const bad of [0, -1, 1.5, Number.NaN, 3651]) expect(() => sinceDay(bad, DAY0), String(bad)).toThrow(/whole number/);
    // both ends: a click after midnight stays out of a report begun before it
    expect(downloadsQuery("2026-11-09", "2026-12-08")).toContain("WHERE day BETWEEN '2026-11-09' AND '2026-12-08'");
    expect(() => downloadsQuery("2026-12-08' OR 1=1 --", "2026-12-08")).toThrow(/not a day/);
    expect(() => downloadsQuery("2026-12-08", "x")).toThrow(/not a day/);
  });

  it("reads GitHub's count of every file of every release from gh's lines", () => {
    expect(githubCounts("a.dmg\t3\nb.deb\t0\n\nbroken line\nc.rpm\tx\n")).toEqual(
      new Map([
        ["a.dmg", 3],
        ["b.deb", 0],
      ]),
    );
  });

  const rows = [
    { file: "Terno-1.0.1-arm64.dmg", dimension: "agent", value: "browser", count: 2 },
    { file: "Terno-1.0.2-linux-amd64.deb", dimension: "agent", value: "bot", count: 5 },
    { file: "Terno-1.0.2-linux-amd64.deb", dimension: "agent", value: "browser", count: 1 },
    { file: "Terno-1.0.2-arm64.dmg", dimension: "agent", value: "browser", count: 3 },
    { file: "Terno-1.0.2-arm64.dmg", dimension: "country", value: "US", count: 3 },
    { file: "Terno-1.0.2-linux-amd64.deb", dimension: "country", value: "US", count: 1 },
    { file: "Terno-1.0.2-arm64.dmg", dimension: "from", value: "/", count: 2 },
    { file: "Terno-1.0.2-arm64.dmg", dimension: "from", value: "hackernews", count: 1 },
    { file: "Terno-1.0.2-arm64.dmg", dimension: "os", value: "plan9", count: 3 },
    { file: "Terno-1.0.2-linux-amd64.deb", dimension: "os", value: "linux", count: 1 },
    { file: "/download/mac-intel", dimension: "agent", value: "browser", count: 4 },
  ];

  it("lists versions newest first, each file's browsers and bots beside GitHub's count; clicks with no file apart", () => {
    const github = new Map([
      ["Terno-1.0.2-arm64.dmg", 9],
      ["Terno-1.0.2-linux-amd64.deb", 0],
      // a file only GitHub saw, of a version shown; another version's, and a zip and a nightly, stay out
      ["Terno-1.0.2-linux-aarch64.rpm", 1],
      ["Terno-1.0.0-x64.dmg", 2],
      ["Terno-1.0.2-arm64-mac.zip", 40],
      ["Terno-1.0.3-nightly.1-arm64.dmg", 1],
    ]);
    const text = formatReport(rows, { days: 30, since: "2026-11-09", today: "2026-12-08", github });
    const lines = text.split("\n");
    const at = (needle: string) => lines.findIndex((l) => l.includes(needle));
    expect(at("1.0.2")).toBeLessThan(at("1.0.1"));
    expect(lines[at("Mac, Apple chip (.dmg)")]).toMatch(/1\.0\.2\s+Mac, Apple chip \(\.dmg\)\s+3\s+0\s+9$/);
    expect(lines[at("Linux x64 (.deb)")]).toMatch(/Linux x64 \(\.deb\)\s+1\s+5\s+0$/);
    expect(lines[at("Linux arm64 (.rpm)")]).toMatch(/Linux arm64 \(\.rpm\)\s+0\s+0\s+1$/);
    // GitHub didn't list 1.0.1's DMG: ?, never a zero it didn't give
    expect(lines.find((l) => l.startsWith("1.0.1"))).toMatch(/\?$/);
    expect(text).not.toMatch(/1\.0\.0|mac\.zip|nightly/);
    expect(lines[at("Total")]).toMatch(/Total\s+6\s+5$/);
    expect(text).toContain("No file to send (the page that says where else): Mac, Intel 4");
    // the breakdowns, Mac and Linux apart: browsers sent to a file, a fallback never in them; own pages read as addresses, unknown values as themselves
    const mac = text.slice(text.indexOf("Browsers sent to a Mac file"), text.indexOf("Browsers sent to a Linux file"));
    const linux = text.slice(text.indexOf("Browsers sent to a Linux file"));
    expect(mac).toMatch(/Country:\s+US 3\n/);
    expect(mac).toMatch(/Came from:\s+terno\.app\/ 2 · hackernews 1/);
    expect(mac).toMatch(/System:\s+plan9 3/);
    expect(linux).toMatch(/Country:\s+US 1\n/);
    expect(linux).toMatch(/System:\s+linux 1/);
    expect(text).toContain("2026-11-09 to 2026-12-08 (UTC)");
  });

  it("says ? for GitHub when it couldn't be read, never 0; says so when there's nothing", () => {
    const text = formatReport(rows, { days: 1, since: "2026-12-08", today: "2026-12-08", github: null });
    expect(text.split("\n").find((l) => l.includes("Mac, Apple chip"))).toMatch(/\?$/);
    expect(text).toContain("couldn't be read");
    expect(text).toContain("terno.app downloads, 2026-12-08 (UTC)");
    expect(formatReport([], { days: 7, since: "2026-12-02", today: "2026-12-08", github: null })).toContain("No downloads in this time.");
    // with no clicks at all, the newest release still shows GitHub's side
    const quiet = formatReport([], { days: 7, since: "2026-12-02", today: "2026-12-08", github: new Map([["Terno-1.0.2-linux-amd64.deb", 4], ["Terno-1.0.1-linux-amd64.deb", 6]]) });
    expect(quiet).toMatch(/1\.0\.2\s+Linux x64 \(\.deb\)\s+0\s+0\s+4/);
    expect(quiet).not.toContain("1.0.1");
  });

  it("plan 367: the Store's clicks are Windows', after the releases, with a dash for GitHub; a fallback by its path", () => {
    const text = formatReport(
      [
        { file: STORE_FILE, dimension: "agent", value: "browser", count: 4 },
        { file: STORE_FILE, dimension: "agent", value: "bot", count: 1 },
        { file: STORE_FILE, dimension: "os", value: "windows", count: 4 },
        { file: STORE_FILE, dimension: "from", value: "/es/", count: 2 },
        { file: "Terno-1.0.2-arm64.dmg", dimension: "agent", value: "browser", count: 3 },
        { file: "/download/windows", dimension: "agent", value: "browser", count: 2 },
      ],
      { days: 1, since: "2026-12-08", today: "2026-12-08", github: new Map([["Terno-1.0.2-arm64.dmg", 9]]) },
    );
    const lines = text.split("\n");
    const at = (needle: string) => lines.findIndex((l) => l.includes(needle));
    expect(lines[at("Windows (Microsoft Store)")]).toMatch(/^Store\s+Windows \(Microsoft Store\)\s+4\s+1\s+–$/);
    expect(at("1.0.2")).toBeLessThan(at("Windows (Microsoft Store)"));
    expect(lines[at("Total")]).toMatch(/Total\s+7\s+1$/);
    expect(text).toContain("No file to send (the page that says where else): Windows 2");
    const windows = text.slice(text.indexOf("Browsers sent to a Windows file"));
    expect(windows).toMatch(/System:\s+windows 4/);
    expect(windows).toMatch(/Came from:\s+terno\.app\/es\/ 2/);
    // the report reads the Store's name as the Worker counts it
    expect(STORE_FILE).toBe("microsoft-store");
  });

  it("never reads an agent it doesn't know as a browser", () => {
    const text = formatReport([{ file: "Terno-1.0.2-arm64.dmg", dimension: "agent", value: "robot-ish", count: 2 }, { file: "Terno-1.0.2-arm64.dmg", dimension: "agent", value: "browser", count: 1 }], { days: 1, since: "2026-12-08", today: "2026-12-08", github: null });
    expect(text).toMatch(/Mac, Apple chip \(\.dmg\)\s+1\s+0/);
    expect(text).toContain("Agents this report doesn't know (not in the columns): robot-ish 2");
  });
});

describe("deploy", () => {
  for (const preview of [false, true])
    it(`${preview ? "preview" : "production"}: the database is created and migrated before the Worker goes live; a failing migration stops the deploy`, async () => {
      const steps = deploySteps({ preview });
      const names = steps.map((s) => s.name);
      expect(names.indexOf("database")).toBeLessThan(names.indexOf("migrations"));
      expect(names.indexOf("migrations")).toBeLessThan(names.indexOf("deploy"));
      expect(names.at(-1)).toBe("deploy");
      for (const s of steps.filter((s) => s.args?.includes("wrangler") && !s.args.includes("whoami"))) expect(s.args).toEqual(expect.arrayContaining(["--env", preview ? "preview" : ""]));
      expect(steps.find((s) => s.name === "database")!.ensureDatabase).toBe(preview ? "terno-site-waitlist-preview" : "terno-site-waitlist");
      const ran: string[] = [];
      const result = await runSteps(steps, { exec: async (s: { name: string }) => (ran.push(s.name), { ok: s.name !== "migrations", stdout: "" }), ensureDatabase: async () => (ran.push("database"), true), checkPrices: async () => (ran.push("prices"), { ok: true }) });
      expect(result).toMatchObject({ ok: false, failed: "migrations" });
      expect(ran).not.toContain("deploy");
    });

  it("plan 462: production checks the price checkout charges before anything else is built; a disagreeing price stops it, a preview doesn't ask", async () => {
    const names = deploySteps({ preview: false }).map((s) => s.name);
    expect(names.slice(0, 3)).toEqual(["signed in", "prices", "tests"]);
    // and again just before going live
    expect(names.slice(-2)).toEqual(["prices again", "deploy"]);
    expect(deploySteps({ preview: false }).find((s) => s.name === "prices")!.checkPrices).toBe(PLANS_URL);
    expect(PLANS_URL).toBe("https://cloud.terno.app/v1/plans?lang=en");
    // a preview asks neither time (Codex review: every step, not only the first)
    const previewAsked: string[] = [];
    const preview = await runSteps(deploySteps({ preview: true }), { exec: async () => ({ ok: true, stdout: "" }), ensureDatabase: async () => true, checkPrices: async (url: string) => (previewAsked.push(url), { ok: false }) });
    expect([preview.ok, previewAsked]).toEqual([true, []]);
    const ran: string[] = [];
    const result = await runSteps(deploySteps({ preview: false }), { exec: async (s: { name: string }) => (ran.push(s.name), { ok: true, stdout: "" }), ensureDatabase: async () => true, checkPrices: async (url: string) => (ran.push(url), { ok: false }) });
    expect(result).toMatchObject({ ok: false, failed: "prices", hint: expect.stringContaining("isn't what production sells") });
    expect(ran).toEqual(["signed in", PLANS_URL]);
    // a price changed during the build: nothing goes live
    const late: string[] = [];
    let asked = 0;
    const changed = await runSteps(deploySteps({ preview: false }), { exec: async (s: { name: string }) => (late.push(s.name), { ok: true, stdout: "" }), ensureDatabase: async () => true, checkPrices: async () => ({ ok: ++asked === 1 }) });
    expect(changed).toMatchObject({ ok: false, failed: "prices again", hint: expect.stringContaining("changed during the deploy") });
    expect(late).not.toContain("deploy");
    // an outage says it's one, never that the price is wrong (Codex review)
    for (const fails of [1, 2]) {
      let n = 0;
      const out = await runSteps(deploySteps({ preview: false }), { exec: async () => ({ ok: true, stdout: "" }), ensureDatabase: async () => true, checkPrices: async () => (++n === fails ? { ok: false, unread: true } : { ok: true }) });
      expect(out.hint, `check ${fails}`).toMatch(/^production's catalog couldn't be read, so the price isn't confirmed/);
      expect(out.hint, `check ${fails}`).not.toMatch(/admin|changed/);
    }
  });

  it("plan 462: the catalog is read once, uncached and unredirected, and any answer but the site's price stops it (Codex review: the real reader)", async () => {
    const asked: [string, RequestInit | undefined][] = [];
    const answer = (res: () => Response) => (async (url: string, init?: RequestInit) => (asked.push([url, init]), res())) as unknown as typeof fetch;
    const sells = (month: number, year: number) => () => Response.json({ revision: 3, tiers: [{ id: "pro", month: { cents: month, currency: "USD" }, year: { cents: year, currency: "USD" } }], known: [] });
    expect(await pricesAt(PLANS_URL, answer(sells(1199, 9499)))).toEqual({ ok: true });
    expect(asked).toHaveLength(1);
    expect(asked[0]![0]).toBe(PLANS_URL);
    expect(asked[0]![1]).toMatchObject({ redirect: "manual", cache: "no-store" });
    expect(asked[0]![1]!.signal).toBeInstanceOf(AbortSignal);
    expect(await pricesAt(PLANS_URL, answer(sells(1500, 14_400)))).toEqual({ ok: false, problem: "production's catalog sells monthly Pro at 1500 cents USD; the site says 1199 cents USD" });
    expect(await pricesAt(PLANS_URL, answer(() => new Response("down", { status: 503 })))).toEqual({ ok: false, unread: true, problem: "couldn't read it: it answered 503" });
    expect(await pricesAt(PLANS_URL, answer(() => new Response(null, { status: 302, headers: { location: "https://example.com/" } })))).toMatchObject({ ok: false, unread: true });
    expect(await pricesAt(PLANS_URL, answer(() => new Response("<html>", { status: 200 })))).toMatchObject({ ok: false, unread: true, problem: expect.stringMatching(/^couldn't read it: /) });
    const offline = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    expect(await pricesAt(PLANS_URL, offline)).toEqual({ ok: false, unread: true, problem: "couldn't read it: fetch failed" });
  });

  it("plan 462: the site's price agrees with the catalog only when Pro is sold monthly and yearly at it, in US dollars", () => {
    const tier = (month: unknown, year: unknown, id = "pro") => ({ revision: 3, tiers: [{ id, rank: 10, lang: "", name: "Pro", tagline: "", benefits: [], month, year }], known: [] });
    const usd = (cents: number) => ({ cents, currency: "USD" });
    expect(priceProblem(tier(usd(1199), usd(9499)))).toBeNull();
    expect(priceProblem(tier(usd(1500), usd(14_400)))).toBe("production's catalog sells monthly Pro at 1500 cents USD; the site says 1199 cents USD");
    expect(priceProblem(tier(usd(1199), usd(14_400)))).toBe("production's catalog sells yearly Pro at 14400 cents USD; the site says 9499 cents USD");
    expect(priceProblem(tier(usd(1199), null))).toBe("production's catalog sells no yearly Pro; the site says 9499 cents USD");
    expect(priceProblem(tier({ cents: 1199, currency: "EUR" }, usd(9499)))).toMatch(/monthly Pro at 1199 cents EUR/);
    expect(priceProblem(tier(usd(1199), usd(9499), "pro_plus"))).toBe("production's catalog doesn't sell Pro");
    for (const junk of [null, {}, { tiers: "x" }, "<html>"]) expect(priceProblem(junk)).toBe("production's catalog doesn't sell Pro");
    // another price, as a later change would have it
    expect(priceProblem(tier(usd(1500), usd(14_400)), { month: 15, year: 144, currency: "USD" })).toBeNull();
  });
});

/** a Worker's context: what it's asked to finish after the response */
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
/** a context that keeps the work it's handed, so a test can let it finish */
const keeping = () => {
  const work: Promise<unknown>[] = [];
  return { ctx: { waitUntil: (w: Promise<unknown>) => void work.push(w), passThroughOnException: () => {} } as unknown as ExecutionContext, settle: () => Promise.all(work) };
};

describe("worker", () => {
  const env = (): Env => ({ DB: fakeDb(), ASSETS: { fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }) } as unknown as Fetcher });

  it("sends www to the apex with the path and query", async () => {
    const res = await worker.fetch(new Request("https://www.terno.app/privacy/?ref=x"), env(), ctx);
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://terno.app/privacy/?ref=x");
  });

  it("sends plain http to https on terno.app, never on a local or preview host", async () => {
    for (const from of ["http://terno.app/privacy/?ref=x", "http://www.terno.app/privacy/?ref=x"]) {
      const res = await worker.fetch(new Request(from), env(), ctx);
      expect(res.status, from).toBe(301);
      expect(res.headers.get("location"), from).toBe("https://terno.app/privacy/?ref=x");
    }
    for (const local of ["http://localhost:8787/", "http://terno-site-preview.example.workers.dev/"]) expect((await worker.fetch(new Request(local), env(), ctx)).status, local).toBe(200);
  });

  it("secures every response; only terno.app is indexable", async () => {
    const prod = await worker.fetch(new Request("https://terno.app/"), env(), ctx);
    expect(prod.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(prod.headers.get("strict-transport-security")).toContain("max-age=");
    expect(prod.headers.get("x-content-type-options")).toBe("nosniff");
    expect(prod.headers.get("x-frame-options")).toBe("DENY");
    expect(prod.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(prod.headers.get("permissions-policy")).toContain("camera=()");
    expect(prod.headers.get("x-robots-tag")).toBeNull();
    const preview = await worker.fetch(new Request("https://terno-site-preview.example.workers.dev/"), env(), ctx);
    expect(preview.headers.get("x-robots-tag")).toBe("noindex");
    // plan 503: the live site may run Cloudflare Web Analytics' script and report to it; no other host may
    const policy = (res: Response, name: string) => res.headers.get("content-security-policy")!.split("; ").find((d) => d.startsWith(`${name} `));
    expect(policy(prod, "script-src")).toBe("script-src 'self' https://static.cloudflareinsights.com/beacon.min.js");
    expect(policy(prod, "connect-src")).toBe("connect-src 'self' https://cloudflareinsights.com");
    expect(policy(preview, "script-src")).toBe("script-src 'self'");
    expect(policy(preview, "connect-src")).toBe("connect-src 'self'");
    const api = await worker.fetch(post(JSON.stringify({ email: "a@b.co", platform: "linux" })), env(), ctx);
    expect(api.headers.get("cache-control")).toBe("no-store");
    expect(api.headers.get("content-security-policy")).toBeTruthy();
    expect((await worker.fetch(new Request("https://terno.app/api/other"), env(), ctx)).status).toBe(404);
  });

  it("routes every download to the Worker, uncached by browsers; the Linux page stays a page", async () => {
    const offline = globalThis.fetch;
    globalThis.fetch = (async () => new Response("offline", { status: 503 })) as typeof fetch;
    try {
      for (const target of Object.keys(TARGETS)) {
        const res = await worker.fetch(new Request(`https://terno.app${target}`), env(), ctx);
        expect(res.status, target).toBe(302);
        expect(res.headers.get("cache-control"), target).toBe("no-store");
        expect(res.headers.get("content-security-policy"), target).toBeTruthy();
      }
    } finally {
      globalThis.fetch = offline;
    }
    const page = await worker.fetch(new Request("https://terno.app/download/linux/"), env(), ctx);
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
  });

  it("plan 363: counts a download after the response, by its file; never a HEAD, a prefetch or a page; a fallback by its path", async () => {
    const real = globalThis.fetch;
    let lookups = 0;
    let up = true;
    globalThis.fetch = (async (u: string | URL | Request) => (lookups++, up ? latest(release({ files: ALL }))(u) : new Response("down", { status: 503 }))) as typeof fetch;
    try {
      const e = env();
      const bg = keeping();
      // a rush of two for the same file on a cold cache: one lookup, two counts
      const both = await Promise.all([worker.fetch(click("/download/linux/deb", { ua: FIREFOX_LINUX }), e, bg.ctx), worker.fetch(click("/download/linux/deb", { ua: FIREFOX_LINUX }), e, bg.ctx)]);
      expect(both.map((r) => r.status)).toEqual([302, 302]);
      expect(lookups).toBe(1);
      await worker.fetch(click("/download/linux/deb", { method: "HEAD" }), e, bg.ctx);
      await worker.fetch(click("/download/linux/deb", { headers: { "sec-purpose": "prefetch;prerender" } }), e, bg.ctx);
      await worker.fetch(click("/download/linux/"), e, bg.ctx);
      await worker.fetch(new Request("https://www.terno.app/download/mac"), e, bg.ctx);
      await bg.settle();
      const db = e.DB as unknown as { counts: () => string[] };
      expect(db.counts().filter((c) => c.includes("agent="))).toEqual(["Terno-1.2.0-linux-amd64.deb agent=browser 2"]);
      // GitHub down: the click still goes somewhere, counted under its path and nothing else
      up = false;
      const cold = { ...e, DB: fakeDb() };
      const down = keeping();
      const res = await worker.fetch(click("/download/mac-intel?lang=es"), cold, down.ctx);
      expect(res.headers.get("location")).toBe("https://terno.app/es/download/");
      await down.settle();
      expect((cold.DB as unknown as { counts: () => string[] }).counts()).toEqual(["/download/mac-intel agent=browser 1"]);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("plan 363: the redirect never waits on counting, and a broken limiter or D1 never fails it", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = latest(release({ files: ALL })) as typeof fetch;
    try {
      // the limiter holds on: the redirect is back, the count isn't written yet but is in the Worker's hands
      let allow: (v: { success: boolean }) => void = () => {};
      const slow = { limit: () => new Promise((r) => (allow = r)) } as unknown as RateLimit;
      const e = { ...env(), DOWNLOAD_LIMIT: slow };
      const handed: Promise<unknown>[] = [];
      let open = 0;
      const watching = {
        waitUntil: (w: Promise<unknown>) => {
          open++;
          handed.push(w.finally(() => open--));
        },
        passThroughOnException: () => {},
      } as unknown as ExecutionContext;
      const res = await worker.fetch(click("/download/mac"), e, watching);
      expect(res.status).toBe(302);
      await new Promise((r) => setTimeout(r, 0));
      const db = e.DB as unknown as { counts: () => string[] };
      expect(db.counts()).toEqual([]);
      // the release lookup is done; what's still open is the count, waiting on the limiter
      expect(open).toBe(1);
      allow({ success: true });
      await Promise.all(handed);
      expect(db.counts()).toContain("Terno-1.2.0-arm64.dmg agent=browser 1");
      // a limiter that throws, and (apart) a D1 that's down: still a 302, and the handed work settles
      for (const broken of [{ DOWNLOAD_LIMIT: { limit: async () => { throw new Error("down"); } } as unknown as RateLimit }, { DB: fakeDb({ fail: true }), DOWNLOAD_LIMIT: limiter(true) }]) {
        const bg = keeping();
        const failing = await worker.fetch(click("/download/mac"), { ...env(), ...broken }, bg.ctx);
        expect(failing.status).toBe(302);
        await expect(bg.settle()).resolves.toBeDefined();
      }
    } finally {
      globalThis.fetch = real;
    }
  });

  it("plan 363: each environment gives downloads their own limiter, apart from the waitlist's", () => {
    const config = JSON.parse(readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
    const limits = (l: { name: string; namespace_id: string }[]) => Object.fromEntries(l.map((r) => [r.name, r.namespace_id]));
    expect(limits(config.ratelimits)).toEqual({ WAITLIST_LIMIT: "9601", DOWNLOAD_LIMIT: "9603" });
    expect(limits(config.env.preview.ratelimits)).toEqual({ WAITLIST_LIMIT: "9602", DOWNLOAD_LIMIT: "9604" });
  });

  it.skipIf(WINDOWS_STORE)("plan 367, until the Store's ID is set: /download/windows leads to /download/, counted by its path; the waitlist is as it was", async () => {
    const e = env();
    const bg = keeping();
    const res = await worker.fetch(click("/download/windows?lang=es"), e, bg.ctx);
    expect([res.status, res.headers.get("location"), res.headers.get("cache-control")]).toEqual([302, "https://terno.app/es/download/", "no-store"]);
    await bg.settle();
    expect((e.DB as unknown as { counts: () => string[] }).counts().filter((c) => c.includes("agent="))).toEqual(["/download/windows agent=browser 1"]);
    expect((await worker.fetch(new Request("https://terno.app/waitlist/"), e, ctx)).status).toBe(200);
    const signed = await worker.fetch(post(JSON.stringify({ email: "a@b.co", platform: "windows" })), e, ctx);
    expect(await signed.json()).toEqual({ ok: true });
    expect((e.DB as unknown as { keys: () => string[] }).keys()).toEqual(["a@b.co|windows"]);
  });

  it("caches hashed assets for a year", async () => {
    const res = await worker.fetch(new Request("https://terno.app/assets/index-abc.css"), env(), ctx);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });
});

describe("waitlist CSV", () => {
  it("queries one known platform or all, and refuses anything else", () => {
    expect(waitlistQuery()).toBe("SELECT email, platform, created_at FROM waitlist ORDER BY platform, created_at");
    expect(waitlistQuery("linux")).toContain("WHERE platform = 'linux'");
    expect(() => waitlistQuery("linux' OR 1=1 --")).toThrow(/unknown platform/);
  });

  it("writes a header, ISO dates, quotes what needs it and defuses spreadsheet formulas", () => {
    const csv = toCsv([
      { email: "ana@example.com", platform: "linux", created_at: Date.UTC(2026, 10, 1, 9, 30) },
      { email: '"odd,one"@example.com', platform: "windows", created_at: 0 },
      { email: "=HYPERLINK(1)@x.co", platform: "mac", created_at: 0 },
    ]);
    expect(csv.split("\r\n")).toEqual([
      "email,platform,joined",
      "ana@example.com,linux,2026-11-01T09:30:00.000Z",
      '"""odd,one""@example.com",windows,1970-01-01T00:00:00.000Z',
      "'=HYPERLINK(1)@x.co,mac,1970-01-01T00:00:00.000Z",
      "",
    ]);
    expect(csvCell("+1")).toBe("'+1");
    expect(toCsv([])).toBe("email,platform,joined\r\n");
  });

  it("reads wrangler's JSON, and says so when the query failed", () => {
    const out = 'some log line\n[{"results":[{"email":"a@b.co","platform":"linux","created_at":1}],"success":true,"meta":{}}]';
    expect(rowsFromWrangler(out)).toEqual([{ email: "a@b.co", platform: "linux", created_at: 1 }]);
    expect(() => rowsFromWrangler('[{"success":false}]')).toThrow(/query failed/);
    expect(() => rowsFromWrangler("✘ no such table")).toThrow(/no results/);
  });

  it("emits a canonical Link header on 200 blog Markdown mirrors and omits it on 404 or non-blog paths (plan 361)", () => {
    const ok = secure(new Response("# Guide", { status: 200 }), new URL("https://terno.app/blog/what-is-local-first-email.md"));
    expect(ok.headers.get("Link")).toBe('<https://terno.app/blog/what-is-local-first-email/>; rel="canonical"');
    const miss = secure(new Response("Not Found", { status: 404 }), new URL("https://terno.app/blog/missing.md"));
    expect(miss.headers.get("Link")).toBeNull();
    const html = secure(new Response("<html></html>", { status: 200 }), new URL("https://terno.app/blog/what-is-local-first-email/"));
    expect(html.headers.get("Link")).toBeNull();
  });
});
