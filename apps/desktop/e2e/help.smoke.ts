/**
 * Plan 331 on the desktop: Help holds Command Palette (⌘K shown; the renderer takes the key and drops the menu's echo of
 * it), Keyboard Shortcuts and Show Tips Again. ⌘K still opens and closes the palette, from the list and
 * from a draft; each item reaches the window. Runs against the packaged app (`pnpm dist:mac`).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { copyTree, seededProfile, closePackaged } from "./packaged-fixture";

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE_APP = join(here, "../release/mac-arm64/Terno.app");

let workdir: string;
let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.skip(!existsSync(SOURCE_APP), "run `pnpm dist:mac` first");
  workdir = mkdtempSync(join("/tmp", "terno-help-smoke-"));
  const profile = join(workdir, "profile");
  seededProfile(profile);
  const env = { ...process.env, TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.TERNO_DEV_URL;
  const appPath = join(workdir, "Terno.app");
  copyTree(SOURCE_APP, appPath);
  app = await electron.launch({ executablePath: join(appPath, "Contents/MacOS/Terno"), env });
  page = await app.firstWindow();
  await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: 60_000 });
});

test.afterAll(async () => {
  await closePackaged(app);
  if (workdir) rmSync(workdir, { recursive: true, force: true });
});

const palette = () => page.getByTestId("palette-input");
const clickItem = (id: string) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id);

test("Help's items, in order after Send Feedback…, ⌘K shown on the palette's", async () => {
  const help = await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu()!.items.find((i) => i.role === "help")!;
    return menu.submenu!.items.map((i) => ({ id: i.id, label: i.label, accelerator: i.accelerator ?? null, type: i.type }));
  });
  expect(help.slice(0, 2).map((i) => i.id ?? i.type)).toEqual(["send-feedback", "separator"]);
  expect(help.slice(2, 5)).toEqual([
    { id: "command-palette", label: "Command Palette", accelerator: "CmdOrCtrl+K", type: "normal" },
    { id: "keyboard-shortcuts", label: "Keyboard Shortcuts", accelerator: null, type: "normal" },
    { id: "show-tips-again", label: "Show Tips Again", accelerator: null, type: "normal" },
  ]);
});

test("⌘K opens and closes the palette, from the list and from a draft's text", async () => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Meta+k");
  await expect(palette()).toBeVisible();
  await page.keyboard.press("Meta+k");
  await expect(palette()).toHaveCount(0);
  // once per press: a held key's repeat isn't two
  await page.keyboard.press("Meta+k");
  await expect(palette()).toBeVisible();
  await page.waitForTimeout(400);
  await expect(palette()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette()).toHaveCount(0);
  await page.keyboard.press("c");
  await page.getByTestId("compose-body").click();
  await page.keyboard.press("Meta+k");
  await expect(palette()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette()).toHaveCount(0);
});

test("each Help item reaches the window: the palette, the shortcuts, the tips back", async () => {
  await page.keyboard.press("Escape");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // a click this soon after ⌘K would be the key's echo (dropped, keyboard.ts): no hand is that quick
  await page.waitForTimeout(400);
  await clickItem("command-palette");
  await expect(palette()).toBeVisible();
  await page.waitForTimeout(400);
  await clickItem("command-palette");
  await expect(palette()).toHaveCount(0);
  await clickItem("keyboard-shortcuts");
  await expect(page.getByTestId("shortcuts-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await clickItem("show-tips-again");
  await expect(page.getByTestId("snack-message")).toHaveText(/Tips you've seen will show again/);
});
