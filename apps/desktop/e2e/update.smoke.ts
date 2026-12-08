/**
 * The in-app update, end to end (plan 11 §8.9): two packaged test builds,
 * 0.1.0 and 0.1.1, signed with the same identity, a local generic feed, and
 * Squirrel.Mac doing the real swap and relaunch.
 *
 * - Test builds have their own bundle id and names (dev.terno.updatetest,
 *   TernoUpdateTest): a real Terno's profile, Squirrel state, caches and
 *   keychain items are never touched. Their feed and profile are baked in
 *   (env doesn't survive Squirrel's relaunch).
 * - Skipped with the reason when no stable signing identity is available
 *   (an ad-hoc build can't update: Squirrel refuses it by design).
 * - Squirrel's caches and its launchd job for the test bundle id are cleaned
 *   before and after (a stale cached download would be reused).
 */
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SMTPServer } from "smtp-server";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { copyTree, seededProfile, closePackaged } from "./packaged-fixture";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, "..");
const repo = join(desktop, "..", "..");
const APP_ID = "dev.terno.updatetest";
const APP_NAME = "TernoUpdateTest";
// Squirrel's state and its URL cache, electron-updater's download cache, and the URL session's storage: the test bundle id's only
const CACHES = [
  join(homedir(), "Library/Caches", `${APP_ID}.ShipIt`),
  join(homedir(), "Library/Caches", APP_ID),
  join(homedir(), "Library/HTTPStorages", APP_ID),
  join(homedir(), "Library/Caches", "terno-updatetest-updater"),
];

function signingIdentity(): string | null {
  if (process.env.TERNO_SIGN_IDENTITY) return process.env.TERNO_SIGN_IDENTITY === "-" ? null : process.env.TERNO_SIGN_IDENTITY;
  const r = spawnSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
  const names = [...(r.stdout ?? "").matchAll(/"((?:Developer ID Application|Apple Development):[^"]+)"/g)].map((m) => m[1]!);
  return names.find((n) => n.startsWith("Developer ID")) ?? names[0] ?? null;
}

function cleanSquirrel() {
  // Stop the test helper before removing the cache it writes.
  spawnSync("launchctl", ["remove", `${APP_ID}.ShipIt`]);
  // a ShipIt the last test's quit started (an update was staged) may still be swapping a bundle at this path: the
  // next test's fresh 0.1.0 must not be replaced under it, so it goes first (exactly the test bundle id's, nothing else)
  for (const until = Date.now() + 20_000; Date.now() < until; ) {
    if (spawnSync("pgrep", ["-f", `${APP_ID}.ShipIt`]).status !== 0) break;
    spawnSync("sleep", ["0.2"]);
  }
  for (const dir of CACHES) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

const identity = signingIdentity();
let work: string;
let server: Server;
let feedUrl: string;
const requests: string[] = [];
// every header name the feed received (no identifier or credential may ride along)
const headerNames = new Set<string>();
const agents = new Set<string>();
let app: ElectronApplication | null = null;
let page: Page;

const root = () => join(work, "run");
const profile = () => join(root(), "profile");
const bundle = () => join(work, "Applications", "Terno.app");
const bundleVersion = () => execFileSync("defaults", ["read", join(bundle(), "Contents/Info.plist"), "CFBundleShortVersionString"], { encoding: "utf8" }).trim();

/** Two test builds of this tree, as 0.1.0 and 0.1.1, with this run's feed and profile baked in. */
async function buildTwo() {
  if (!existsSync(join(repo, "apps/web/dist/index.html"))) throw new Error("apps/web/dist missing: run `pnpm build` first");
  const baked = JSON.stringify({ feed: feedUrl, userData: profile(), appData: join(root(), "appdata"), appName: APP_NAME, checkDelayMs: 3_600_000 });
  const node = (script: string, env: NodeJS.ProcessEnv) => new Promise<void>((resolve, reject) => {
    // quiet unless it fails: electron-builder prints a line per signed helper
    execFile("node", [join(desktop, "scripts", script)], { env, maxBuffer: 64 * 2 ** 20 }, (error, _out, err) => (error ? reject(new Error(`${script}: ${error.message}\n${err}`)) : resolve()));
  });
  // side by side: each has its own output directories, so nothing but this machine's cores is shared
  await Promise.all(["0.1.0", "0.1.1"].map(async (version) => {
    const env: NodeJS.ProcessEnv = { ...process.env, TERNO_VERSION: version, TERNO_TEST_BUILD: baked, TERNO_BUILD_OUT: join(work, `dist-${version}`), TERNO_PACKAGE_OUT: join(work, `release-${version}`), TERNO_SIGN_IDENTITY: identity! };
    delete env.ELECTRON_RUN_AS_NODE;
    await node("build.mjs", env);
    await node("package.mjs", env);
  }));
}

/**
 * Holds main's shutdown request to the backend until the test says, then lets it ask with no time to spare, so the real
 * drain answers "sending" at once. The deadline's length is shutdown.test.ts's; the 30 s it would take here prove nothing more.
 */
async function holdShutdownRequest() {
  await app!.evaluate(async ({ utilityProcess }, script) => {
    const probe = utilityProcess.fork(script);
    await new Promise<void>((spawned) => probe.once("spawn", () => spawned()));
    const proto = Object.getPrototypeOf(probe) as { postMessage(message: unknown, transfer?: unknown): void };
    probe.kill();
    const post = proto.postMessage;
    proto.postMessage = function (this: unknown, message: unknown, transfer?: unknown) {
      const shutdown = message as { type?: string; force?: boolean };
      if (shutdown?.type !== "shutdown" || shutdown.force) return post.call(this, message, transfer);
      // once: the install that follows the drain asks as it always does
      Reflect.set(globalThis, "releaseShutdown", () => { proto.postMessage = post; post.call(this, { ...shutdown, deadlineMs: 0 }, transfer); });
    };
  }, join(work, "noop.cjs"));
}
const releaseShutdown = () => expect.poll(() => app!.evaluate(() => {
  const release = Reflect.get(globalThis, "releaseShutdown") as (() => void) | undefined;
  release?.();
  return Boolean(release);
})).toBe(true);

function stopBundle() {
  for (const pid of pidsOfBundle()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
  for (const until = Date.now() + 5_000; pidsOfBundle().length && Date.now() < until; ) spawnSync("sleep", ["0.05"]);
}

/** the Intel zip a release's feed lists beside the Apple silicon one (plan 359) */
const INTEL_ZIP = "Terno-0.1.1-x64-mac.zip";

/** A fresh 0.1.0 in a temp "Applications", a fresh profile, and the 0.1.1 feed (its zip tampered with when asked). */
function stage(o: { tamper: boolean; minimum?: string }) {
  // first: the last test's quit may have handed a staged update to ShipIt, which swaps the bundle at this path once
  // that app is gone; stopped after the copy below, it had already put 0.1.1 where the fresh 0.1.0 went
  // the app first, which starts ShipIt as it goes; then whatever ShipIt relaunched, which would hold this profile's
  // single-instance lock: exactly this run's bundle
  stopBundle();
  cleanSquirrel();
  stopBundle();
  rmSync(root(), { recursive: true, force: true });
  rmSync(join(work, "Applications"), { recursive: true, force: true });
  rmSync(join(work, "feed"), { recursive: true, force: true });
  mkdirSync(join(work, "Applications"), { recursive: true });
  mkdirSync(join(work, "feed"), { recursive: true });
  mkdirSync(root(), { recursive: true });
  seededProfile(profile());
  // manual mode: a check offers, downloading is the user's step (automatic mode, the default, downloads right after a
  // check, local mode or not: plan 97), so each test drives every step itself
  mkdirSync(join(profile(), "updates"), { recursive: true });
  writeFileSync(join(profile(), "updates/prefs.json"), JSON.stringify({ mode: "manual", channel: "stable", checkedAt: null }));
  copyTree(join(work, "release-0.1.0/mac-arm64/Terno.app"), bundle());
  const zip = "Terno-0.1.1-arm64-mac.zip";
  for (const f of ["latest-mac.yml", zip, `${zip}.blockmap`]) copyTree(join(work, "release-0.1.1", f), join(work, "feed", f));
  if (o.tamper) {
    // one byte in the middle: same size, a different sha512 than latest-mac.yml says
    const file = join(work, "feed", zip);
    const buf = readFileSync(file);
    const at = Math.floor(buf.length / 2);
    buf[at] = buf[at]! ^ 0xff;
    writeFileSync(file, buf);
  }
  // plan 359: a release's feed lists a zip per Mac architecture; the Intel one first here, so a copy that took the first
  // zip would ask for it (it isn't served: the request alone would show it)
  const feedYml = join(work, "feed", "latest-mac.yml");
  const decoy = `files:\n  - url: ${INTEL_ZIP}\n    sha512: ${Buffer.alloc(64).toString("base64")}\n    size: 1\n`;
  writeFileSync(feedYml, readFileSync(feedYml, "utf8").replace(/^files:\n/m, decoy));
  // plan 95: the release requires a version (what package.mjs writes from TERNO_MINIMUM_VERSION)
  if (o.minimum) {
    const yml = join(work, "feed", "latest-mac.yml");
    writeFileSync(yml, `${readFileSync(yml, "utf8").trimEnd()}\nminimumVersion: '${o.minimum}'\n`);
  }
  if (bundleVersion() !== "0.1.0") throw new Error(`staged ${bundleVersion()}, not 0.1.0: a ShipIt replaced the bundle`);
  requests.length = 0;
}

async function launch(env: Record<string, string> = {}) {
  const e = { ...process.env, ...env };
  delete e.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: join(bundle(), "Contents/MacOS/Terno"), env: e });
  page = await app.firstWindow();
  await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: 60_000 });
}

const updates = <T>(fn: string) => page.evaluate(`window.ternoDesktop.updates.${fn}()`) as Promise<T>;
const state = () => updates<{ status: string; error: { stage: string; kind: string } | null; ready: { version: string } | null; mode: string }>("state");

function logLines(): { code: string; fields?: Record<string, unknown>; version?: string }[] {
  const file = join(profile(), "logs/main.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

const pidsOfBundle = () =>
  (spawnSync("pgrep", ["-f", join(bundle(), "Contents/MacOS/Terno")], { encoding: "utf8" }).stdout ?? "")
    .split("\n")
    .map(Number)
    .filter((n) => n > 0);

test.describe.configure({ mode: "serial", timeout: 900_000 });

test.beforeAll(async () => {
  // awaited now, so it counts: two builds and two signatures (measured under 90 s on a machine doing nothing else)
  test.setTimeout(300_000);
  test.skip(!identity, "no stable signing identity (Developer ID Application or Apple Development) in the keychain: Squirrel refuses updates to ad-hoc builds, so this can't run here");
  test.skip(process.platform !== "darwin" || process.arch !== "arm64", "macOS on Apple silicon only");
  work = mkdtempSync(join("/tmp", "terno-update-e2e-"));
  server = createServer((req, res) => {
    // the environment this runs in may probe any new listening port (GET / from Node's fetch, seen with no Terno
    // running at all): that isn't Terno, whose updater never asks for "/" and doesn't send Node's user agent
    if (req.url === "/" && req.headers["user-agent"] === "node") {
      res.writeHead(404).end();
      return;
    }
    requests.push(req.url ?? "");
    agents.add(String(req.headers["user-agent"]));
    for (const name of Object.keys(req.headers)) headerNames.add(name.toLowerCase());
    const file = join(work, "feed", decodeURIComponent((req.url ?? "/").split("?")[0]!).replace(/^\/+/, ""));
    if (!file.startsWith(join(work, "feed")) || !existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Length": statSync(file).size });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  feedUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  writeFileSync(join(work, "noop.cjs"), "");
  await buildTwo();
});

test.afterEach(async () => {
  await closePackaged(app ?? undefined).catch(() => {});
  app = null;
});

test.afterAll(async () => {
  server?.close();
  // the relaunched app is ours (this test updated it): stop exactly that one, ShipIt, and what it may still have relaunched
  if (work) stopBundle();
  if (identity) cleanSquirrel();
  if (work) stopBundle();
  // the killed app may still be closing files in its profile here
  if (work && !process.env.TERNO_KEEP_UPDATE_E2E) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("a corrupted download is refused (sha512): an integrity error, and the app stays as it was", async () => {
  stage({ tamper: true });
  await launch({ TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US" });
  // the test build's first automatic check waits an hour: nothing was checked on its own
  expect((await state()).mode).toBe("manual");
  expect(requests).toEqual([]);
  // the manual check is one grant, the download a second
  expect((await updates<{ status: string }>("check")).status).toBe("available");
  // plan 359: the size offered is this Mac's own zip's, not the Intel decoy's listed first
  expect((await updates<{ available: { size: number | null } | null }>("state")).available?.size).toBe(statSync(join(work, "feed", "Terno-0.1.1-arm64-mac.zip")).size);
  await updates("download");
  await expect.poll(async () => (await state()).error, { timeout: 120_000 }).toMatchObject({ stage: "download", kind: "integrity" });
  expect((await state()).ready).toBeNull();
  expect(bundleVersion()).toBe("0.1.0");
  expect(requests.some((r) => r.includes("Terno-0.1.1-arm64-mac.zip"))).toBe(true);
  // plan 359: this Mac's own zip, never the Intel one listed before it
  expect(requests.some((r) => r.includes(INTEL_ZIP))).toBe(false);
  // no staged-rollout id, cookie or credential went out, and no id file was made in the profile
  for (const name of ["x-user-staging-id", "cookie", "authorization"]) expect(headerNames).not.toContain(name);
  // the probe filtered above can't hide the updater: it never sends Node's user agent
  expect([...agents].filter((a) => a === "node")).toEqual([]);
  expect(existsSync(join(profile(), ".updaterId"))).toBe(false);
});

test("unsaved recovery holds a packaged update restart and a deliberate copy keeps exact work", async () => {
  stage({ tamper: false });
  await launch({ TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US" });
  expect((await updates<{ status: string }>("check")).status).toBe("available");
  await updates("download");
  await expect.poll(async () => (await state()).status, { timeout: 180_000 }).toBe("ready");
  await page.getByRole("button", { name: "Compose", exact: true }).click();
  const body = page.getByTestId("compose-body"); await body.fill("packaged exact work");
  const db = new DatabaseSync(join(profile(), "terno.db"));
  try {
    await expect.poll(() => db.prepare("SELECT body_text FROM drafts LIMIT 1").get()?.body_text).toBe("packaged exact work");
    const original = db.prepare("SELECT id FROM drafts LIMIT 1").get()!.id;
    db.prepare("DELETE FROM drafts WHERE id = ?").run(original!);
    await body.press("End"); await page.keyboard.type(" latest");
    await expect(page.getByTestId("draft-save-copy")).toBeVisible();
    await page.getByTestId("update-pill").click(); await page.getByTestId("update-restart").click();
    await expect(page.getByTestId("update-subtitle")).toContainText("Save or discard your unsaved drafts");
    expect((await state()).error).toMatchObject({ kind: "unsaved", stage: "install" });
    expect(bundleVersion()).toBe("0.1.0");
    expect((await app!.evaluate(({ app: a }) => a.getAppMetrics())).some((m) => m.type === "Utility")).toBe(true);
    await expect.poll(() => logLines().some((l) => l.code === "shutdown.done" && l.fields?.outcome === "unsaved")).toBe(true);
    await page.keyboard.press("Escape");
    await page.getByTestId("draft-save-copy").focus(); await page.keyboard.press("Enter");
    await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved");
    const copy = db.prepare("SELECT id, body_text FROM drafts LIMIT 1").get()!;
    expect(copy.id).not.toBe(original); expect(copy.body_text).toBe("packaged exact work latest");
  } finally { db.close(); }
});

test("saved renderer ACK holds editing throughout a real active-send drain, then releases on defer", async () => {
  let releaseSmtp = () => {}, received = false;
  const smtp = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS"], logger: false,
    onAuth: (_auth, _session, callback) => callback(null, { user: "synthetic" }),
    onData(stream, _session, callback) { stream.resume(); stream.on("end", () => { let released = false; releaseSmtp = () => { if (!released) { released = true; callback(); } }; received = true; }); },
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  const port = (smtp.server.address() as AddressInfo).port;
  try {
    stage({ tamper: false });
    await launch({ TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_TEST_SMTP_PORT: String(port) });
    await holdShutdownRequest();
    await updates("check"); await updates("download");
    await expect.poll(async () => (await state()).status, { timeout: 180_000 }).toBe("ready");
    await page.getByTestId("thread-row").first().click(); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press("r");
    const body = page.getByTestId("compose-body"); await body.fill("synthetic active send"); await body.press("Meta+Enter");
    await expect.poll(() => received, { timeout: 20_000 }).toBe(true);
    await page.getByRole("button", { name: "Compose", exact: true }).click(); await body.fill("exact retained work");
    await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved");
    await page.getByTestId("update-pill").click(); await page.getByTestId("update-restart").click();
    await expect(page.getByTestId("draft-status")).toHaveText("Preparing to restart. Draft editing is paused.");
    await body.focus(); await page.keyboard.type(" must not replace work");
    await expect(body).toHaveText("exact retained work"); expect(bundleVersion()).toBe("0.1.0");
    expect((await app!.evaluate(({ app: a }) => a.getAppMetrics())).some((m) => m.type === "Utility")).toBe(true);
    await releaseShutdown();
    await expect.poll(async () => (await state()).status, { timeout: 15_000 }).toBe("ready");
    await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved");
    await page.keyboard.press("Escape"); await body.focus(); await body.press("End"); await page.keyboard.type(" editing restored");
    await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved");
    const db = new DatabaseSync(join(profile(), "terno.db"));
    try { expect(db.prepare("SELECT body_text FROM drafts LIMIT 1").get()?.body_text).toBe("exact retained work editing restored"); } finally { db.close(); }
    const closing = app!.waitForEvent("close", { timeout: 180_000 }); releaseSmtp(); await closing; app = null;
  } finally { releaseSmtp(); await new Promise<void>((r) => smtp.close(() => r())); }
});

test("unexpected backend exit after a saved ACK restores editing without installing or waiting for another idle event", async () => {
  let releaseSmtp = () => {}, received = false;
  const smtp = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS"], logger: false,
    onAuth: (_auth, _session, callback) => callback(null, { user: "synthetic" }),
    onData(stream, _session, callback) { stream.resume(); stream.on("end", () => { let released = false; releaseSmtp = () => { if (!released) { released = true; callback(); } }; received = true; }); },
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  try {
    stage({ tamper: false });
    await launch({ TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_TEST_SMTP_PORT: String((smtp.server.address() as AddressInfo).port) });
    await updates("check"); await updates("download"); await expect.poll(async () => (await state()).status, { timeout: 180_000 }).toBe("ready");
    await page.getByTestId("thread-row").first().click(); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press("r");
    const body = page.getByTestId("compose-body"); await body.fill("synthetic send awaiting ACK"); await body.press("Meta+Enter");
    await expect.poll(() => received, { timeout: 20_000 }).toBe(true);
    await page.getByRole("button", { name: "Compose", exact: true }).click(); await body.fill("retained after backend exit");
    await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved");
    await page.getByTestId("update-pill").click(); await page.getByTestId("update-restart").click();
    await expect(page.getByTestId("draft-status")).toHaveText("Preparing to restart. Draft editing is paused.");
    const metrics = await app!.evaluate(({ app: a }) => a.getAppMetrics().map(({ pid, type, name }) => ({ pid, type, name })));
    console.info("synthetic app processes", metrics);
    const engines = metrics.filter((m) => m.type === "Utility" && m.name === "Terno Mail Engine");
    expect(engines).toHaveLength(1);
    const pid = engines[0]!.pid;
    expect(pid).toBeGreaterThan(0); process.kill(pid, "SIGKILL");
    await expect.poll(async () => (await state()).error?.kind, { timeout: 20_000 }).toBe("unknown");
    expect(bundleVersion()).toBe("0.1.0");
    await page.keyboard.press("Escape"); await body.click(); await body.press("Meta+ArrowRight"); await page.keyboard.type(" editing restored");
    await expect(body).toHaveText("retained after backend exit editing restored");
    await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved", { timeout: 20_000 });
    expect((await state()).status).toBe("ready");
    const db = new DatabaseSync(join(profile(), "terno.db"));
    try { expect(db.prepare("SELECT body_text FROM drafts LIMIT 1").get()?.body_text).toBe("retained after backend exit editing restored"); } finally { db.close(); }
  } finally { releaseSmtp(); await new Promise<void>((r) => smtp.close(() => r())); }
});

test("an update downloads, Squirrel swaps the bundle and relaunches it, the profile is intact and the new version acknowledges", async () => {
  stage({ tamper: false });
  await launch({ TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US" });
  // plan 156: this version's code cache, the only one there
  const caches = () => (existsSync(join(profile(), "engine-cache")) ? readdirSync(join(profile(), "engine-cache")) : []);
  await expect.poll(caches, { timeout: 15_000 }).toEqual([expect.stringMatching(/^0\.1\.0-[0-9a-f]{64}\.v8cache$/)]);
  const threads = await page.locator("[data-testid=thread-row]").count();
  expect(threads).toBeGreaterThan(5);
  expect((await updates<{ status: string }>("check")).status).toBe("available");
  // manual mode: the pill offers it, and downloading is the user's step
  await expect(page.getByTestId("update-pill")).toHaveText("Update 0.1.1");
  await page.getByTestId("update-pill").click();
  await page.getByTestId("update-download").click();
  await page.keyboard.press("Escape");
  // ready only once Squirrel validated the bundle's signature
  await expect.poll(async () => (await state()).status, { timeout: 180_000 }).toBe("ready");
  expect((await state()).ready?.version).toBe("0.1.1");
  // the user's way: the sidebar's accent pill, then Restart Now in its popover
  await expect(page.getByTestId("update-pill")).toHaveText("Restart to Update");
  await page.getByTestId("update-pill").click();
  await expect(page.getByTestId("update-popover")).toContainText("Terno 0.1.1");
  const closed = new Promise<void>((r) => app!.once("close", () => r()));
  await page.getByTestId("update-restart").click();
  await closed;
  app = null;

  // ShipIt swaps the bundle at the same path and relaunches it (not under Playwright: we watch its traces)
  await expect.poll(() => logLines().some((l) => l.code === "update.applied"), { timeout: 120_000, intervals: [1000] }).toBe(true);
  expect(bundleVersion()).toBe("0.1.1");
  execFileSync("codesign", ["--verify", "--deep", "--strict", bundle()]);
  const applied = logLines().find((l) => l.code === "update.applied")!;
  expect(applied.fields).toEqual({ fromVersion: "0.1.0", toVersion: "0.1.1" });
  expect(applied.version).toBe("0.1.1");
  // the quit before the swap went through the coordinated shutdown: the database closed, not killed
  expect(logLines().some((l) => l.code === "shutdown.done" && l.fields?.outcome === "closed" && l.fields?.trigger === "restart")).toBe(true);
  expect(existsSync(join(profile(), "updates/pending.json"))).toBe(false);
  // plan 156: the new version didn't use the old one's code cache, the old one's is gone, and it wrote its own
  await expect.poll(() => logLines().filter((l) => l.code === "backend.code_cache" && l.version === "0.1.1").map((l) => l.fields?.codeCache)[0], { timeout: 30_000 }).toBe("none");
  await expect.poll(caches, { timeout: 15_000 }).toEqual([expect.stringMatching(/^0\.1\.1-[0-9a-f]{64}\.v8cache$/)]);

  // a plain quit of the relaunched app (SIGTERM is a quit): drafts, backend, then a clean database
  const pids = pidsOfBundle();
  expect(pids.length).toBeGreaterThan(0);
  const main = Math.min(...pids);
  process.kill(main, "SIGTERM");
  await expect.poll(() => pidsOfBundle().length, { timeout: 60_000 }).toBe(0);
  const wal = join(profile(), "terno.db-wal");
  expect(!existsSync(wal) || statSync(wal).size === 0).toBe(true);
  const db = new DatabaseSync(join(profile(), "terno.db"), { readOnly: true });
  try {
    const { n } = db.prepare("SELECT count(*) AS n FROM threads").get() as { n: number };
    expect(n).toBeGreaterThanOrEqual(threads);
  } finally {
    db.close();
  }

  // plan 156: and the launch after it uses the cache it wrote
  await launch({ TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US" });
  await expect.poll(() => logLines().filter((l) => l.code === "backend.code_cache" && l.version === "0.1.1").map((l) => l.fields?.codeCache), { timeout: 30_000 }).toEqual(["none", "accepted"]);
});

test("a required update (plan 95): the feed's minimum covers the window, and one click on Update Terno installs it and relaunches", async () => {
  stage({ tamper: false, minimum: "0.1.1" });
  await launch({ TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US" });
  // nothing was asked on its own (the first automatic check waits an hour); the user's check reads the requirement
  expect(requests).toEqual([]);
  await updates("check");
  const required = page.getByTestId("required-update");
  await expect(required).toBeVisible({ timeout: 20_000 });
  await expect(required).toContainText("This version (0.1.0) is no longer supported. Terno 0.1.1 is ready to install.");
  await expect(required).toContainText("Terno checks GitHub for the new version, downloads it and restarts.");
  // quitting doesn't escape it: the requirement is kept for the next launch
  expect(JSON.parse(readFileSync(join(profile(), "updates/prefs.json"), "utf8"))).toMatchObject({ requiredMinimum: "0.1.1" });
  const closed = new Promise<void>((r) => app!.once("close", () => r()));
  await page.getByTestId("update-now").click();
  await closed;
  app = null;
  await expect.poll(() => logLines().some((l) => l.code === "update.applied" && l.version === "0.1.1"), { timeout: 180_000, intervals: [1000] }).toBe(true);
  expect(bundleVersion()).toBe("0.1.1");
  const pids = pidsOfBundle();
  process.kill(Math.min(...pids), "SIGTERM");
  await expect.poll(() => pidsOfBundle().length, { timeout: 60_000 }).toBe(0);
  // met: the new version forgets the requirement
  expect(JSON.parse(readFileSync(join(profile(), "updates/prefs.json"), "utf8")).requiredMinimum).toBeNull();
});
