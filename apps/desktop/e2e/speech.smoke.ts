/**
 * Plan 587 on the packaged app: a voice (macOS's own, said to a file) played as the microphone, dictated into a draft by
 * the real recognizer behind the real preload, CSP, permission handlers and helper. The permission's question is answered
 * for the app: a test never asks the person at this Mac. Apple's needs its English here (skipped otherwise); TinyASR's
 * pack is downloaded for real only with TERNO_SPEECH_DOWNLOAD=1, as someone does it in Settings.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { closePackaged, copyTree, seededProfile } from "./packaged-fixture";
import { PACKAGED_APP } from "./packaged-app";

const SAID = "Hello Marta. I will bring the plans on Friday morning.";
const HEARD = /bring the plans on friday morning/i;
const SHOTS = process.env.TERNO_SPEECH_SHOTS;

let workdir: string;
let profile: string;
let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.skip(process.platform !== "darwin" || !existsSync(PACKAGED_APP), "run `pnpm dist:mac` first");
  workdir = mkdtempSync(join("/tmp", "terno-speech-smoke-"));
  profile = join(workdir, "profile");
  seededProfile(profile);
  const clip = join(workdir, "clip.wav");
  execFileSync("say", ["-v", "Samantha", "-o", join(workdir, "clip.aiff"), `[[slnc 600]] ${SAID} [[slnc 1500]]`]);
  execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@48000", "-c", "1", join(workdir, "clip.aiff"), clip]);
  const appPath = join(workdir, "Terno.app");
  copyTree(PACKAGED_APP, appPath);
  const env: Record<string, string> = { ...(process.env as Record<string, string>), TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.TERNO_DEV_URL;
  app = await electron.launch({ executablePath: join(appPath, "Contents/MacOS/Terno"), // (Chromium's audio service, sandboxed, can't read the clip)
    args: ["--disable-features=AudioServiceSandbox", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${clip}%noloop`], env });
  await app.evaluate(({ systemPreferences }) => {
    systemPreferences.askForMediaAccess = async () => true;
  });
  page = await app.firstWindow();
  await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: 60_000 });
});

test.afterAll(async () => {
  if (app) await closePackaged(app);
  if (workdir) rmSync(workdir, { recursive: true, force: true });
});

/** says the clip into a new message, stops, and gives back what was written and how long the last words took */
async function dictate(): Promise<{ text: string; stopMs: number; partials: boolean }> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("c");
  const composer = page.locator("[data-testid=composer][data-mode=new]");
  const mic = composer.getByTestId("compose-dictate");
  await mic.click();
  const bar = composer.getByTestId("compose-dictate-bar");
  await expect(bar).toHaveAttribute("data-phase", "listening", { timeout: 15_000 });
  const body = composer.getByTestId("compose-body");
  // words show as they're said, before the phrase is over
  await expect(body).toContainText(/hello/i, { timeout: 45_000 });
  const partials = await composer.getByTestId("compose-heard").isVisible();
  await expect(body).toContainText(/friday/i, { timeout: 30_000 });
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `packaged-${Date.now()}.png`) });
  await page.waitForTimeout(800);
  const from = Date.now();
  await composer.getByTestId("compose-dictate-done").click();
  await expect(bar).toHaveCount(0, { timeout: 35_000 });
  const stopMs = Date.now() - from;
  const text = await body.innerText();
  await composer.getByTestId("compose-discard").click();
  await expect(composer).toHaveCount(0);
  return { text, stopMs, partials };
}

const helpers = () => execFileSync("sh", ["-c", `pgrep -f '${workdir}/Terno.app/Contents/Resources/bin/terno-speech' || true`]).toString().trim();

test("Apple's recognizer writes what's said, and its process goes with it", async () => {
  const languages = await page.evaluate(() => window.ternoDesktop!.speech!.appleLanguages());
  test.skip(!languages.some((l) => l.tag === "en-US" && l.ready), "this Mac hasn't Apple's English");
  const { text, stopMs, partials } = await dictate();
  console.log(`[speech] Apple: ${stopMs} ms after Stop`);
  expect(text).toMatch(HEARD);
  expect(partials).toBe(true);
  await expect.poll(helpers).toBe("");
});

test("only the microphone: Terno's own page can't open the camera", async () => {
  const camera = await page.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then(() => "open", (e: Error) => e.name));
  expect(camera).toBe("NotAllowedError");
});

test("another microphone, picked while listening, and used the next time (plan 589)", async () => {
  const languages = await page.evaluate(() => window.ternoDesktop!.speech!.appleLanguages());
  test.skip(!languages.some((l) => l.tag === "en-US" && l.ready), "this Mac hasn't Apple's English");
  const composer = page.locator("[data-testid=composer][data-mode=new]");
  const bar = composer.getByTestId("compose-dictate-bar");
  const choose = composer.getByTestId("compose-dictate-microphone");
  const items = page.getByTestId("dictate-microphones").getByRole("menuitemradio");
  const pick = async (n: number | "last") => {
    await choose.click();
    const item = n === "last" ? items.last() : items.nth(n);
    const name = (await item.innerText()).trim();
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "packaged-microphones.png") });
    await item.click();
    await expect(items).toHaveCount(0);
    return name;
  };
  // what really listens: the name on the track the system gave
  await page.evaluate(() => {
    const w = window as unknown as { heardFrom: string[] };
    w.heardFrom = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await real(c);
      w.heardFrom.push(stream.getAudioTracks()[0]!.label);
      return stream;
    };
  });
  const heardFrom = () => page.evaluate(() => (window as unknown as { heardFrom: string[] }).heardFrom);
  await page.keyboard.press("c");
  await composer.getByTestId("compose-dictate").click();
  await expect(bar).toHaveAttribute("data-phase", "listening", { timeout: 15_000 });
  const name = await pick("last");
  expect(name).not.toBe("");
  await expect.poll(heardFrom).toHaveLength(2);
  expect((await heardFrom())[1]).toBe(name);
  expect((await heardFrom())[0]).not.toBe(name);
  await expect(choose).toHaveAccessibleName(`Microphone: ${name}`);
  await expect(bar).toHaveAttribute("data-phase", "listening");
  await composer.getByTestId("compose-dictate-discard").click();
  await expect(bar).toHaveCount(0);
  await composer.getByTestId("compose-dictate").click();
  await expect(bar).toHaveAttribute("data-phase", "listening", { timeout: 15_000 });
  await expect(choose).toHaveAccessibleName(`Microphone: ${name}`);
  expect((await heardFrom())[2]).toBe(name);
  await pick(0);
  await composer.getByTestId("compose-dictate-discard").click();
  await composer.getByTestId("compose-discard").click();
  await expect(composer).toHaveCount(0);
});

test("TinyASR: downloaded in Settings, chosen, it writes what's said with nothing but this Mac", async () => {
  test.skip(process.env.TERNO_SPEECH_DOWNLOAD !== "1", "TERNO_SPEECH_DOWNLOAD=1 downloads a pack (33 MB)");
  await page.getByTestId("open-settings").click();
  await page.getByRole("tab", { name: "Speech" }).click();
  const tiny = page.getByTestId("speech-tiny");
  await expect(page.getByTestId("speech-installed").getByRole("radio")).toHaveCount(2);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "packaged-options.png") });
  // an arrow passing over it downloads nothing
  await page.getByRole("radio", { name: "Apple Speech" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(tiny.getByTestId("speech-get")).toBeVisible();
  await tiny.getByRole("radio").click();
  const model = page.locator('[data-model="en-es-it-pt"]');
  await expect(model).toBeVisible({ timeout: 90_000 });
  expect(readdirSync(join(profile, "speech"))).toHaveLength(1);
  await expect(model.getByRole("radio")).toBeChecked();
  await expect(page.getByTestId("speech-language")).toContainText("English");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "packaged-settings.png") });
  await page.keyboard.press("Escape");
  const { text, stopMs, partials } = await dictate();
  console.log(`[speech] TinyASR: ${stopMs} ms after Stop`);
  expect(text).toMatch(HEARD);
  expect(partials).toBe(true);
});
