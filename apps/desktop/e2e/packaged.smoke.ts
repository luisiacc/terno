/**
 * Smoke test of the PACKAGED app, copied outside the repo so nothing can
 * resolve from the workspace. Demo mode seeds a mock mailbox in a temp profile.
 * The Apple silicon app by default; TERNO_SMOKE_APP names another, such as the
 * Intel one (release/mac/Terno.app), which runs under Rosetta (plan 359).
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect as baseExpect, test, type ElectronApplication, type Page } from "@playwright/test";
import { copyTree, closePackaged } from "./packaged-fixture";
import { parseRaw } from "@terno/mail";
import { SMTPServer } from "smtp-server";
import { PACKAGED_APP } from "./packaged-app";

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE_APP = PACKAGED_APP;
/** the app's architecture as lipo and `file` name it (arm64, x86_64), read from what was built */
const lipo = existsSync(SOURCE_APP) ? execFileSync("lipo", ["-archs", join(SOURCE_APP, "Contents/MacOS/Terno")], { encoding: "utf8" }).trim() : "";
/**
 * plan 359: the Intel app on an Apple silicon Mac runs under Rosetta, which translates each fresh copy as it first runs
 * (measured 93 s to the first mail on a busy machine): longer waits there, the same checks
 */
const translated = lipo === "x86_64" && process.arch === "arm64";
const expect = translated ? baseExpect.configure({ timeout: 30_000 }) : baseExpect;
if (translated) test.describe.configure({ timeout: 180_000 });
let workdir: string;
let app: ElectronApplication;
let page: Page;
let appPath: string;
let userData: string;
/** plan 16: what the demo mailbox sent, through the real SMTP path, to this test's own server */
const smtpReceived: string[] = [];
let smtp: SMTPServer | null = null;

test.beforeAll(async () => {
  // an app asked for by name never passes by skipping
  if (process.env.TERNO_SMOKE_APP && !existsSync(SOURCE_APP)) throw new Error(`${SOURCE_APP} missing`);
  test.skip(!existsSync(SOURCE_APP), "run `pnpm dist:mac` first");
  if (translated) test.setTimeout(420_000);
  workdir = mkdtempSync(join("/tmp", "terno-smoke-"));
  appPath = join(workdir, "Terno.app");
  copyTree(SOURCE_APP, appPath);
  execFileSync("codesign", ["--verify", "--deep", "--strict", appPath]);
  userData = join(workdir, "profile");
  smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth: (_a, _s, cb) => cb(null, { user: "smoke" }),
    onData(stream, _session, cb) {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => (smtpReceived.push(Buffer.concat(chunks).toString("utf8")), cb()));
    },
  });
  await new Promise<void>((r) => smtp!.listen(0, "127.0.0.1", r));
  const smtpPort = (smtp.server.address() as { port: number }).port;
  const env = { ...process.env, TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_USER_DATA: userData, TERNO_TEST_SMTP_PORT: String(smtpPort) };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: join(appPath, "Contents/MacOS/Terno"), env });
  page = await app.firstWindow();
  await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: translated ? 360_000 : 60_000 });
});

test.afterAll(async () => {
  await closePackaged(app);
  await new Promise<void>((r) => (smtp ? smtp.close(() => r()) : r()));
  if (workdir) rmSync(workdir, { recursive: true, force: true });
});

test("runs as the app's own architecture, thin (plan 359: the Intel app under Rosetta is Intel code)", async () => {
  expect(["arm64", "x86_64"]).toContain(lipo);
  expect(await app.evaluate(() => process.arch)).toBe(lipo === "x86_64" ? "x64" : "arm64");
});

test("boots from app:// with the backend in a utility process", async () => {
  expect(page.url()).toBe("app://terno/");
  const types = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.type));
  expect(types).toContain("Utility");
  expect(await page.locator("[data-testid=thread-row]").count()).toBeGreaterThan(5);
  expect(await page.evaluate(() => document.documentElement.classList.contains("is-desktop"))).toBe(true);
});

test("plan 320 (the post-quantum review, G7): Electron's Node signs ML-DSA-65 through WebCrypto, so the backend never signs on its loop", async () => {
  // the backend's utility process runs this same Node: WebCrypto's ML-DSA is still there (experimental in Node 24)
  const signed = await app.evaluate(async () => {
    const seed = new Uint8Array(32).fill(7);
    const key = await crypto.subtle.importKey("raw-seed" as "raw", seed, { name: "ML-DSA-65" }, false, ["sign"]);
    return { name: key.algorithm.name, bytes: (await crypto.subtle.sign({ name: "ML-DSA-65" }, key, new Uint8Array([1, 2, 3]))).byteLength };
  });
  expect(signed).toEqual({ name: "ML-DSA-65", bytes: 3309 });
});

test("the window follows the design and the theme: Atelier by default (opaque, its faces in the bundle), macOS on the vibrancy, remembered", async () => {
  const file = join(userData, "appearance.json");
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
  // a new profile: Atelier in its own colors (plan 358), painted by theme.js, its faces loaded from app:// (packed, not fetched)
  expect(await page.evaluate(() => document.documentElement.dataset.design)).toBe("atelier");
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("atelier-light");
  await expect.poll(() => page.evaluate(() => document.fonts.check('600 24px "Instrument Sans Variable"'))).toBe(true);
  expect(await page.evaluate(() => [...document.fonts].some((f) => f.family.includes("Instrument Sans") && f.status === "loaded"))).toBe(true);
  // Atelier's sidebar is opaque: no native vibrancy behind it
  await expect.poll(read).toMatchObject({ themeSource: "system", vibrancy: false });
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-vibrancy"))).toBe(false);
  // macOS: Terno Light sits on the native vibrancy
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-appearance").click();
  await page.getByTestId("design-card-macos").click();
  await expect(page.locator("html")).toHaveAttribute("data-design", "macos");
  await page.keyboard.press("Escape");
  await expect.poll(read).toMatchObject({ themeSource: "system", vibrancy: true });
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-vibrancy"))).toBe(true);
  // a named palette renders exactly: opaque window in its own background
  await page.evaluate(() => (window as any).ternoDesktop.setAppearance({ themeSource: "dark", background: "#2e3440", vibrancy: false }));
  await expect.poll(read).toMatchObject({ themeSource: "dark", background: "#2e3440", vibrancy: false });
  expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");
  // put it back for the rest of the suite (macOS, light by the system)
  await page.evaluate(() => (window as any).ternoDesktop.setAppearance({ themeSource: "system", background: "#fcfcfa", vibrancy: true }));
  await expect.poll(read).toMatchObject({ themeSource: "system", vibrancy: true });
});

test("searches, opens and archives with the keyboard", async () => {
  await page.keyboard.press("/");
  await page.keyboard.type("factura");
  await expect(page.getByTestId("search-stats")).toContainText("conversations");
  await page.keyboard.press("Escape"); // leave the input, keep the query
  const first = page.locator("[data-testid=thread-row]").first();
  await first.click();
  await expect(page.getByTestId("reader-subject")).toBeVisible();
  const id = await first.getAttribute("data-thread-id");
  // clear search, go to inbox, archive the selected thread with "e"
  await page.getByTestId("nav-inbox").click();
  const row = page.locator("[data-testid=thread-row]").first();
  const inboxId = await row.getAttribute("data-thread-id");
  await row.click();
  await page.keyboard.press("e");
  await expect(page.locator(`[data-thread-id="${inboxId}"]`)).toHaveCount(0);
  expect(id).toBeTruthy();
  await page.screenshot({ path: join(here, "../../../test-results/desktop-smoke/packaged-app.png") });
});

test("plan 16: a formatted reply is sent as multipart/alternative through the packaged app's SMTP path", async () => {
  await page.getByTestId("nav-inbox").click();
  await page.locator("[data-testid=thread-row]").first().click();
  await expect(page.getByTestId("reader-subject")).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("r");
  const body = page.getByTestId("compose-body");
  await expect(body).toBeFocused({ timeout: 15_000 });
  await page.keyboard.type("Desde el empaquetado: ");
  await page.keyboard.press("Meta+b");
  await page.keyboard.type("negrita");
  await page.keyboard.press("Meta+b");
  // the format bar is closed until asked for (plan 158)
  if ((await page.getByTestId("format-toggle").getAttribute("aria-expanded")) === "false") await page.getByTestId("format-toggle").click();
  await page.getByTestId("format-bulleted").click();
  await expect(body.locator("ul li b")).toHaveText("negrita");
  // plan 170 (Codex critique #3): the send sound is media served over app:// (MIME, CSP, the scheme's stream): it must really play
  await page.evaluate(() => {
    const plays: { src: string; ok: boolean; duration?: number; error?: string }[] = ((window as any).__plays = []);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      const p = play.call(this);
      p.then(() => plays.push({ src: this.currentSrc, ok: true, duration: this.duration }), (e: unknown) => plays.push({ src: this.currentSrc, ok: false, error: String(e) }));
      return p;
    };
  });
  await page.keyboard.press("Meta+Enter");
  await expect.poll(() => page.evaluate(() => (window as any).__plays.length), { timeout: 10_000 }).toBe(1);
  const [played] = await page.evaluate(() => (window as any).__plays);
  expect(played).toMatchObject({ ok: true, src: expect.stringMatching(/^app:\/\/terno\/assets\/sent-[\w-]+\.wav$/) });
  expect(played.duration).toBeCloseTo(0.34, 1);
  await expect.poll(() => smtpReceived.length, { timeout: 20_000 }).toBe(1);
  const raw = smtpReceived[0]!;
  expect(raw).toMatch(/^Content-Type: multipart\/alternative;/m);
  const mail = await parseRaw(raw);
  expect(mail.html).toContain("<b>negrita</b>");
  expect(mail.html).not.toMatch(/<style|class=/);
  expect(mail.text).toContain("• Desde el empaquetado: negrita");
});

test("plan 22: the packaged backend can fetch website icons, and they're on until turned off", async () => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Meta+,");
  await page.getByTestId("tab-appearance").click();
  const row = page.getByTestId("site-icons-row");
  await row.scrollIntoViewIfNeeded();
  // the desktop host has the node:https transport (the switch is live, unlike the web's), on by default
  await expect(page.getByTestId("site-icons-switch")).toBeEnabled();
  await expect(page.getByTestId("site-icons-switch")).toBeChecked();
  await expect(row).toContainText("That site sees your IP address and nothing else.");
  await page.keyboard.press("Escape");
});

test("plan 444: click sounds fetch and decode their files over app:// (CSP, scheme, MIME for Web Audio), and a row's click taps", async () => {
  await page.evaluate(() => {
    const taps: number[] = ((window as any).__taps = []);
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof start>) {
      taps.push(this.buffer?.duration ?? 0);
      return start.apply(this, args);
    };
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Meta+,");
  await page.getByTestId("tab-general").click();
  const on = page.getByTestId("ui-sounds-switch");
  await on.click();
  await expect(on).toBeChecked();
  await page.keyboard.press("Escape");
  // (the files decode as it turns on: a click before they land is silent; a background run is muted, so this hears the decode, not the speaker)
  await expect
    .poll(async () => {
      await page.locator("[data-testid=thread-row]").first().click();
      return page.evaluate(() => (window as any).__taps.at(-1) ?? 0);
    }, { timeout: 10_000 })
    .toBeCloseTo(0.055, 2);
  // a right-click that opens the row's menu taps the menu's sound, once
  const before = await page.evaluate(() => (window as any).__taps.length);
  await page.locator("[data-testid=thread-row]").first().click({ button: "right" });
  await expect.poll(() => page.evaluate((from) => (window as any).__taps.slice(from), before)).toEqual([expect.closeTo(0.07, 2)]);
  await page.keyboard.press("Escape");
  // off again: the tests after click in silence
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Meta+,");
  await page.getByTestId("tab-general").click();
  await on.click();
  await expect(on).not.toBeChecked();
  await page.keyboard.press("Escape");
});

test("main cancels the renderer's remote requests, for everyone (plan 97: not a local-mode setting)", async () => {
  // observe cancellations in main itself, so a failure for any other reason (offline, CSP) doesn't count
  await app.evaluate(({ session }) => {
    const g = globalThis as unknown as { blocked: string[] };
    g.blocked = [];
    session.defaultSession.webRequest.onErrorOccurred((d) => {
      if (d.error === "net::ERR_BLOCKED_BY_CLIENT") g.blocked.push(d.url);
    });
  });
  const result = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const img = new Image();
        img.onload = () => resolve("loaded");
        img.onerror = () => resolve("error");
        img.src = `https://example.com/pixel.png?smoke=${Date.now()}`;
      }),
  );
  expect(result).toBe("error");
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { blocked: string[] }).blocked)).toContainEqual(expect.stringContaining("https://example.com/pixel.png"));
});

test("plan 295: a mail frame's pictures come back readable by it (fresh, redirected, cached); the app's own page's don't", async () => {
  // a 1×1 see-through PNG, from a server that says nothing about CORS
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const origins: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    origins.push(req.headers.origin);
    if (req.url?.startsWith("/redirect")) {
      res.writeHead(302, { Location: "/logo.png?redirected" });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "max-age=600" });
    res.end(png);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    // a reader-like frame: a srcdoc child of the app's page, sandboxed without scripts, its pictures asked for in CORS mode
    const read = (sources: string[]) =>
      page.evaluate(async (list) => {
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", "allow-same-origin");
        frame.srcdoc = `<!doctype html><body>${list.map((src) => `<img crossorigin="anonymous" src="${src}">`).join("")}</body>`;
        const loaded = new Promise((r) => (frame.onload = r));
        document.body.append(frame);
        await loaded;
        const out = [...frame.contentDocument!.images].map((img) => {
          if (!img.complete || !img.naturalWidth) return "error";
          const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          try {
            ctx.getImageData(0, 0, 1, 1);
            return "readable";
          } catch {
            return "tainted";
          }
        });
        frame.remove();
        return out;
      }, sources);
    expect(await read([`${base}/logo.png?fresh`, `${base}/redirect?to-logo`])).toEqual(["readable", "readable"]);
    // and the server never learned they came from Terno's app page
    expect(origins.length).toBeGreaterThan(0);
    expect(origins.every((origin) => origin === undefined)).toBe(true);
    // again, from the cache
    expect(await read([`${base}/logo.png?fresh`])).toEqual(["readable"]);
    // the app's own page gets no such answer: a CORS picture there fails
    const own = await page.evaluate((src) => new Promise<string>((r) => Object.assign(new Image(), { crossOrigin: "anonymous", onload: () => r("loaded"), onerror: () => r("error"), src })), `${base}/logo.png?own`);
    expect(own).toBe("error");
  } finally {
    server.close();
  }
});

test("the bundled terno-mcp bridge answers MCP requests against the running app while agents are allowed, as they are by default (plans 183, 293)", async () => {
  const wrapper = join(appPath, "Contents/Resources/bin/terno-mcp");
  // plan 293: a native bridge of the app's architecture signed with the app, no script that would run Terno as Node
  expect(execFileSync("file", ["-b", wrapper], { encoding: "utf8" }).trim()).toBe(`Mach-O 64-bit executable ${lipo}`);
  execFileSync("codesign", ["--verify", "--strict", wrapper]);
  const env = { ...process.env, TERNO_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  const listAccounts = async () => {
    const child = spawn(wrapper, [], { env, stdio: ["pipe", "pipe", "pipe"] });
    const lines: string[] = [];
    child.stdout.setEncoding("utf8").on("data", (d: string) => lines.push(...d.split("\n").filter(Boolean)));
    const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_accounts", arguments: {} } });
    child.stdin.end();
    await new Promise((r) => child.on("exit", r));
    return lines.map((l) => JSON.parse(l)).find((m) => m.id === 2).result as { isError?: boolean; content: { text: string }[] };
  };
  // on by default (owner, 2026-11-24): the agent answers with nothing to set up
  expect(existsSync(join(userData, "agent.token"))).toBe(true);
  const payload = JSON.parse((await listAccounts()).content[0]!.text);
  expect(payload.accounts).toHaveLength(4);

  // off: no socket, and the agent hears where to turn it on
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-agents").click();
  const allow = page.getByRole("switch", { name: "Allow agents" });
  await allow.click();
  await expect(page.getByTestId("agents-token-row")).toHaveCount(0);
  expect(existsSync(join(userData, "agent.token"))).toBe(false);
  const refused = await listAccounts();
  expect(refused.isError).toBe(true);
  expect(refused.content[0]!.text).toMatch(/Settings → Agents → Allow agents/);
  await allow.click();
  await expect(page.getByTestId("agents-token-row")).toBeVisible();

  // plan 330: a demo on a test's profile never changes the user's agent apps: no one-click rows (and main says so),
  // only the by-hand blocks, bound to this profile
  await expect(page.getByTestId("agent-app-claude-code")).toHaveCount(0);
  await expect(page.getByTestId("mcp-claude")).toContainText(`claude mcp add --scope user terno -e TERNO_USER_DATA='${userData}' -- '${realpathSync(wrapper)}'`);
  const answers = await page.evaluate(async () => {
    const aa = (window as unknown as { ternoDesktop: { agentApps: { read(id: string): Promise<unknown>; add(id: string, seen: string): Promise<unknown> } } }).ternoDesktop.agentApps;
    return { good: await aa.read("claude-code"), badId: await aa.read("cursor"), badSeen: await aa.add("codex", "whatever"), refused: await aa.add("codex", "absent") };
  });
  expect(answers).toEqual({ good: { can: false, seq: 0, app: null }, badId: null, badSeen: null, refused: { ok: false, error: "unavailable", seq: 0, app: null } });
  await page.keyboard.press("Escape");

  // what a one-click entry holds (this command, TERNO_USER_DATA and nothing else) reaches this Terno from a bare env
  const bare = spawnSync(wrapper, [], {
    env: { PATH: "/usr/bin:/bin", HOME: workdir, TERNO_USER_DATA: userData },
    input: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } })}\n${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_accounts", arguments: {} } })}\n`,
    encoding: "utf8",
    timeout: 20_000,
  });
  const reply = bare.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id?: number; result?: { content: { text: string }[] } }).find((m) => m.id === 2);
  expect(JSON.parse(reply!.result!.content[0]!.text).accounts).toHaveLength(4);
});

test("plan 293 (CASA 6.6.1): the renderer's browser storage, inventoried: preferences in localStorage and sessionStorage only; no IndexedDB, Cache Storage, service worker, cookie, WebSQL or file system; no credential anywhere", async () => {
  const inventory = await page.evaluate(async () => {
    const all = (s: Storage) => Object.fromEntries(Object.keys(s).sort().map((k) => [k, s.getItem(k)]));
    const opfs: string[] = [];
    try {
      const root = (await navigator.storage.getDirectory()) as unknown as { keys(): AsyncIterable<string> };
      for await (const name of root.keys()) opfs.push(name);
    } catch {
      // no origin file system here: nothing in it
    }
    return {
      localStorage: all(localStorage),
      sessionStorage: all(sessionStorage),
      indexedDB: (await indexedDB.databases()).map((d) => d.name),
      cacheStorage: await caches.keys().catch((e: Error) => `unavailable here (${e.name})`),
      // app:// isn't a scheme service workers may register on: Chromium refuses to list any (InvalidStateError)
      serviceWorkers: navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations().then((r) => r.length, (e: Error) => `unavailable here (${e.name})`) : "absent",
      documentCookie: document.cookie,
      webSql: typeof (window as unknown as { openDatabase?: unknown }).openDatabase,
      fileSystem: opfs,
    };
  });
  const cookies = await app.evaluate(async ({ session }) => (await session.defaultSession.cookies.get({})).length);
  // the evidence, as the run saw it
  console.log(`renderer storage inventory: ${JSON.stringify({ ...inventory, sessionCookies: cookies }, null, 2)}`);
  expect(inventory.indexedDB).toEqual([]);
  expect(inventory.cacheStorage === "unavailable here (SecurityError)" || (Array.isArray(inventory.cacheStorage) && inventory.cacheStorage.length === 0)).toBe(true);
  expect([0, "absent", "unavailable here (InvalidStateError)"]).toContain(inventory.serviceWorkers);
  expect(inventory.documentCookie).toBe("");
  expect(cookies).toBe(0);
  expect(inventory.webSql).toBe("undefined");
  expect(inventory.fileSystem).toEqual([]);
  // every key is one the inventory names (plan 293 §7)
  const known = /^terno(:appearance|:first-run|:language|:print|:sidebar-more|:format-bar|:summaryOpen|\.today\.comingUp|\.whatMatters\.clearDays|:panes|:[a-z-]+-tip|:sidebar-account|:sidebar-solo|:people-filter|:list-filter|:palette-usage|:learned-seen|:learned-hushed|:space|:people-order|:followupsShown|:tips-last|:tips-moments|:shortcut-nudges|:pro-offer|:pro-offer-message|:ai-paused-hidden|:default-mail-offered|:feedback:draft)$/;
  for (const key of [...Object.keys(inventory.localStorage), ...Object.keys(inventory.sessionStorage)]) expect(key).toMatch(known);
  // and nothing that authenticates: no token, key, password or session id
  const values = JSON.stringify([inventory.localStorage, inventory.sessionStorage]);
  expect(values).not.toMatch(/ya29\.|1\/\/0|access_token|refresh_?token|password|passwd|bearer|sk-[a-z0-9]|api[_-]?key|secret|session[_-]?id/i);
});

test("a release carries no test build's world: no baked feed or profile, GitHub's feed, a stable signature for Squirrel", async () => {
  // app.asar: a pickled JSON header (size at byte 12, from byte 16), then the files
  const asar = readFileSync(join(appPath, "Contents/Resources/app.asar"));
  const headerSize = asar.readUInt32LE(12);
  const header = JSON.parse(asar.subarray(16, 16 + headerSize).toString("utf8")) as { files: Record<string, { files?: Record<string, { offset: string; size: number }> }> };
  const dist = header.files.dist!.files!;
  expect(Object.keys(dist)).not.toContain("test-build.json");
  const base = 8 + asar.readUInt32LE(4);
  const main = dist["main.cjs"]!;
  const code = asar.subarray(base + Number(main.offset), base + Number(main.offset) + main.size).toString("utf8");
  // the define was never applied: TEST_BUILD is undefined at runtime, whatever the environment says
  expect(code).toContain("__TERNO_TEST_BUILD__");
  expect(readFileSync(join(appPath, "Contents/Resources/app-update.yml"), "utf8")).toMatch(/^owner: luisiacc\nrepo: terno\nprovider: github\n/);
  const signature = spawnSync("codesign", ["-dv", "--verbose=2", appPath], { encoding: "utf8" }).stderr;
  if (!/Signature=adhoc/.test(signature)) expect(execFileSync("codesign", ["-d", "-r-", appPath], { encoding: "utf8" })).toContain('identifier "dev.terno.mail"');
});

test("the app carries Terno's icon: the macOS 26 asset catalog and the grid-drawn .icns (plan 19)", async () => {
  const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(appPath, "Contents/Info.plist")], { encoding: "utf8" })) as Record<string, unknown>;
  expect(info.CFBundleIconName).toBe("Icon");
  expect(info.CFBundleIconFile).toBe("icon.icns");
  const resources = join(appPath, "Contents/Resources");
  expect(readFileSync(join(resources, "icon.icns")).equals(readFileSync(join(here, "../resources/icon.icns")))).toBe(true);
  expect(readFileSync(join(resources, "Assets.car")).equals(readFileSync(join(here, "../resources/Assets.car")))).toBe(true);
  // the catalog holds the icon named in Info.plist, in light, dark and tinted
  const renditions = execFileSync("xcrun", ["assetutil", "--info", join(resources, "Assets.car")], { encoding: "utf8" });
  for (const appearance of ["NSAppearanceNameAqua", "NSAppearanceNameDarkAqua", "ISAppearanceTintable"]) expect(renditions).toContain(appearance);
  expect(renditions).toMatch(/"Name" : "Icon"/);
});

/** what the profile's localStorage holds on disk (Chromium's LevelDB: keys and short ASCII values are readable as is) */
function localStorageOnDisk(): string {
  const dir = join(userData, "Local Storage/leveldb");
  if (!existsSync(dir)) return "";
  return readdirSync(dir)
    .filter((f) => /\.(log|ldb)$/.test(f))
    .map((f) => readFileSync(join(dir, f), "latin1"))
    .join("\n");
}

test("plan 21: More's state and the panes' widths survive a real restart on app://; the edges are never a window drag area", async () => {
  const handle = page.getByTestId("pane-handle-sidebar");
  // the boundary's top runs through the title band (the sidebar's drag region): there it's the handle's, and no-drag
  const b = (await handle.boundingBox())!;
  expect(await page.evaluate(([x, y]) => (document.elementFromPoint(x!, y!) as HTMLElement | null)?.closest("[data-testid]")?.getAttribute("data-testid"), [b.x + b.width / 2, b.y + 10])).toBe("pane-handle-sidebar");
  expect(await handle.evaluate((el) => getComputedStyle(el).getPropertyValue("-webkit-app-region") || getComputedStyle(el).getPropertyValue("app-region"))).toBe("no-drag");
  await handle.focus();
  await page.keyboard.press("End");
  await expect(handle).toHaveAttribute("aria-valuenow", "360");
  await page.getByTestId("nav-more").click();
  await expect(page.getByTestId("nav-trash")).toBeVisible();
  // on disk before the quit: closePackaged stops the helpers right after main quits, and Chromium writes localStorage
  // a moment after the page does (seconds, for the Intel app under Rosetta: plan 359). Asked to write now: its own commits
  // are rate-limited, so after the suite's earlier writes in this session the next one can be a minute away
  await app.evaluate(({ session }) => session.defaultSession.flushStorageData());
  await expect.poll(() => localStorageOnDisk().includes('"sidebar":360'), { timeout: translated ? 60_000 : 10_000 }).toBe(true);
  await closePackaged(app);
  const env = { ...process.env, TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: join(appPath, "Contents/MacOS/Terno"), env });
  page = await app.firstWindow();
  await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: translated ? 180_000 : 30_000 });
  await expect(page.getByTestId("pane-handle-sidebar")).toHaveAttribute("aria-valuenow", "360");
  expect((await page.getByTestId("sidebar").boundingBox())!.width).toBeCloseTo(360, 0);
  await expect(page.getByTestId("nav-more")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("nav-trash")).toBeVisible();
});
