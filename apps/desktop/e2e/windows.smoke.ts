/**
 * Plan 365: the INSTALLED Windows app (%LOCALAPPDATA%\Programs\Terno\Terno.exe, or TERNO_WIN_APP), as a user runs it:
 * the demo mailbox in a temp profile (LOCALAPPDATA points the default profile there, as it does for the agents'
 * bridge), Chromium's sandbox on. The release job runs it on the x64 runner and on Windows on Arm.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
// @ts-expect-error a build script (plain JS)
import { peHeaders } from "../scripts/mcp-bridge.mjs";
import { closePackaged, stopSpawned } from "./packaged-fixture";

const EXECUTABLE = process.env.TERNO_WIN_APP ?? join(process.env.LOCALAPPDATA ?? "", "Programs", "Terno", "Terno.exe");
const RESOURCES = join(dirname(EXECUTABLE), "resources");
const MACHINE: Record<string, number> = { x64: 0x8664, arm64: 0xaa64 };
let workdir: string;
/** %LOCALAPPDATA% for the app and the bridge: the default profile is <it>\Terno, as a user gets it */
let local: string;
let exports: string;
let app: ElectronApplication;
let page: Page;

function appEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_TEST_BACKGROUND: "1", LOCALAPPDATA: local, TERNO_TEST_PDF_DIR: exports };
  for (const k of ["ELECTRON_RUN_AS_NODE", "TERNO_USER_DATA", "TERNO_SOCKET", "TERNO_TOKEN_FILE", "NODE_OPTIONS"]) delete env[k];
  return env;
}

async function launch(): Promise<void> {
  app = await electron.launch({ executablePath: EXECUTABLE, env: appEnv() });
  page = await app.firstWindow();
  await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: 60_000 });
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.skip(process.platform !== "win32", "Windows only");
  if (!existsSync(EXECUTABLE)) throw new Error(`${EXECUTABLE} missing: run the installer (or set TERNO_WIN_APP)`);
  workdir = mkdtempSync(join(tmpdir(), "terno-win-smoke-"));
  local = join(workdir, "local");
  exports = join(workdir, "exports");
  await launch();
});

test.afterAll(async () => {
  await closePackaged(app);
  if (workdir) rmSync(workdir, { recursive: true, force: true });
});

test("boots from app:// with the backend in a utility process, the demo mailbox renders, and the profile is local", async () => {
  expect(page.url()).toBe("app://terno/");
  const types = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.type));
  expect(types).toContain("Utility");
  expect(await page.locator("[data-testid=thread-row]").count()).toBeGreaterThan(5);
  expect(await page.evaluate(() => window.ternoDesktop?.platform)).toBe("win32");
  // %LOCALAPPDATA%\Terno, never the roaming %APPDATA%
  expect(await app.evaluate(({ app: a }) => a.getPath("userData"))).toBe(join(local, "Terno"));
  // the executable is this machine's own architecture
  expect(peHeaders(readFileSync(EXECUTABLE)).machine).toBe(MACHINE[process.arch]);
});

test("the renderer that shows mail is sandboxed, and notifications can show", async () => {
  expect(await app.evaluate(({ app: a }) => a.commandLine.hasSwitch("no-sandbox"))).toBe(false);
  const sandboxed = await app.evaluate(({ app: a, BrowserWindow }) => {
    const pid = BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId();
    return a.getAppMetrics().find((m) => m.pid === pid)?.sandboxed ?? null;
  });
  expect(sandboxed).toBe(true);
  expect(await app.evaluate(({ Notification }) => Notification.isSupported())).toBe(true);
});

test("the menu is the PC one, hidden until Alt; the copy says this computer, not this Mac", async () => {
  const menu = await app.evaluate(({ Menu, BrowserWindow }) => {
    const items = Menu.getApplicationMenu()!.items;
    const win = BrowserWindow.getAllWindows()[0]!;
    return { top: items.map((i) => i.label), file: items[0]!.submenu!.items.map((i) => i.role ?? i.label), autoHide: win.isMenuBarAutoHide(), visible: win.isMenuBarVisible() };
  });
  expect(menu.top).toEqual(["File", "Edit", "View", "Help"]);
  expect(menu.file.at(-1)).toBe("quit");
  expect([menu.autoHide, menu.visible]).toEqual([true, false]);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-general").click();
  await expect(page.getByTestId("badge-row")).toContainText("taskbar");
  await page.keyboard.press("Escape");
});

test("plan 366: no system title bar: Windows' buttons are drawn over the top band, which keeps room for them", async () => {
  const overlay = await page.evaluate(() => {
    const wco = (navigator as Navigator & { windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect } }).windowControlsOverlay;
    const rect = wco?.getTitlebarAreaRect();
    return { visible: wco?.visible ?? false, height: rect?.height ?? 0, room: innerWidth - (rect ? rect.x + rect.width : innerWidth), marked: document.documentElement.hasAttribute("data-wco") };
  });
  expect(overlay.visible).toBe(true);
  expect(overlay.height).toBe(52);
  expect(overlay.room).toBeGreaterThan(80);
  expect(overlay.marked).toBe(true);
  // the rightmost card's title band ends before the buttons
  const card = page.locator("[data-window-controls]");
  await expect(card).toHaveCount(1);
  // (--bar-end is an expression: a probe resolves it)
  const reach = await card.evaluate((el) => {
    const probe = el.appendChild(document.createElement("div"));
    probe.style.width = "var(--bar-end)";
    const px = probe.getBoundingClientRect().width;
    probe.remove();
    return px;
  });
  expect(reach).toBeCloseTo(overlay.room - 2, 0);
  // the sign-in switch shows nowhere in a test's profile (main offers it only on the user's own)
  expect(await page.evaluate(() => window.ternoDesktop!.loginItem!.state())).toEqual({ can: false, on: false, blocked: false });
});

test("an attachment opened in place gets a name Windows can hold and the Mark of the Web", async () => {
  const result = await page.evaluate(() => window.ternoDesktop!.openAttachment("Re: report.pdf", new TextEncoder().encode("%PDF-1.4\n").buffer));
  expect(result).toEqual({ status: "opened" });
  const root = join(exports, "Opened Attachments");
  const dir = readdirSync(root).find((d) => d.startsWith("open-"))!;
  const file = join(root, dir, "Re_ report.pdf");
  expect(existsSync(file)).toBe(true);
  expect(readFileSync(`${file}:Zone.Identifier`, "utf8")).toContain("ZoneId=3");
});

test("the bundled terno-mcp.exe finds the app's pipe through the default profile, and answers (plans 293, 365)", async () => {
  const bridge = join(RESOURCES, "bin", "terno-mcp.exe");
  expect(peHeaders(readFileSync(bridge))).toEqual({ machine: MACHINE[process.arch], subsystem: 3 });
  // the endpoint is a named pipe the profile's agent.pipe names
  await expect.poll(() => existsSync(join(local, "Terno", "agent.pipe")), { timeout: 30_000 }).toBe(true);
  expect(readFileSync(join(local, "Terno", "agent.pipe"), "utf8")).toMatch(/^\\\\\.\\pipe\\terno-agent-[0-9a-f]{32}$/);
  // only what an agent's environment has: no TERNO_USER_DATA or TERNO_SOCKET, so the bridge finds %LOCALAPPDATA%\Terno
  const env = appEnv();
  delete env.TERNO_DEMO;
  const child = spawn(bridge, [], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  // the whole output, read once it's drained ("close"): a line can span chunks
  let out = "";
  child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
  const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_accounts", arguments: {} } });
  // no half-close on a pipe: the bridge answers what's in flight, then exits
  child.stdin.end();
  expect(await new Promise((r) => child.on("close", r))).toBe(0);
  const result = out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === 2).result as { isError?: boolean; content: { text: string }[] };
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  expect(JSON.parse(result.content[0]!.text).accounts.length).toBeGreaterThan(0);
});

test("a secret is sealed with Windows' DPAPI-protected key and opens again after a restart", async () => {
  const sealed = await app.evaluate(async ({ safeStorage }) => {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
    return (await safeStorage.encryptStringAsync("terno-windows-smoke")).toString("base64");
  });
  expect(sealed).not.toBeNull();
  // Chromium's Windows provider: v10, AES-GCM under a key DPAPI protects
  expect(Buffer.from(sealed!, "base64").subarray(0, 3).toString("latin1")).toBe("v10");
  await closePackaged(app);
  await launch();
  const opened = await app.evaluate(async ({ safeStorage }, blob) => (await safeStorage.decryptStringAsync(Buffer.from(blob, "base64"))).result, sealed!);
  expect(opened).toBe("terno-windows-smoke");
});

test("closing the window keeps Terno running in the tray; starting it again brings a window back", async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), { timeout: 15_000 }).toBe(0);
  // still running: the backend answers, and the one-time note was recorded
  expect(await app.evaluate(({ app: a }) => a.isReady())).toBe(true);
  await expect.poll(() => existsSync(join(local, "Terno", "tray-note")), { timeout: 10_000 }).toBe(true);
  // the Start menu's shortcut is a second launch: it hands over to this one, which opens a window
  const again = spawn(EXECUTABLE, [], { env: appEnv(), stdio: "ignore", windowsHide: true });
  try {
    const win = await app.waitForEvent("window", { timeout: 60_000 });
    await win.locator("[data-testid=thread-row]").first().waitFor({ timeout: 60_000 });
    page = win;
  } finally {
    await stopSpawned(again);
  }
});
