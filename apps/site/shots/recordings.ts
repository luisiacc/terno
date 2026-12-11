/** Plan 404. Replay the approved English transcripts through the local showcase backend.
 * pnpm --filter @terno/site shots:recordings needs FFmpeg and the usual still capture tools.
 */
import { en } from "../src/copy/en";
import type { AiFactory } from "@terno/backend";
import { execFileSync } from "node:child_process";
import { startDevServer } from "@terno/backend-dev/src/server";
import { chromium } from "@playwright/test";
import { createAi, fakeTransport, promptText } from "../../../packages/ai/src/index";
import { showcaseDataset, SHOWCASE_NOW } from "./showcase";
import { serveWeb, openApp, ctx, encode, out, site, fencedPage, pictureSettings, dispose } from "./lib";
import { mkdtempSync, rmSync, copyFileSync, mkdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const [question, answer] = en.horizon.recordings["demo-ask"].split("\n\n");
const [thread, instruction, ...reply] = en.horizon.recordings["demo-draft"].split("\n\n");
const raw = site + "/.shots-raw/recordings/";
mkdirSync(raw, { recursive: true });
const dir = mkdtempSync(raw + "run-") + "/";
let advance: (() => void) | undefined;
const profile = mkdtempSync(dir + "profile");
const cleanup: (() => unknown)[] = [() => rmSync(profile, { recursive: true, force: true })];
const now = () => SHOWCASE_NOW;
const model = fakeTransport();
const aiFactory: AiFactory = (config, options) =>
  createAi(config, {
    ...options,
    transport: {
      ...model,
      async complete(req) {
        if (req.schema?.name === "ask_plan")
          return {
            stop: "end",
            text: JSON.stringify({
              kind: "question",
              reach: "best",
              queries: [
                { from: "isabella@larchandpine.com", to: null, terms: [], anyOf: [], subject: null, after: null, before: null, hasAttachment: null },
              ],
            }),
          };
        return model.complete(req);
      },
      async *stream(req) {
        const raw = promptText(req.messages[0]!.content);
        const blocks = [...raw.matchAll(/<mail id="(m\d+)"[^\n]*\n([\s\S]*?)\n<\/mail>/g)];

        let text = "<email>" + reply.join("\n\n") + "</email>";
        if (blocks.length) {
          const id = (s: string) => blocks.find((b) => b[0].includes(s))?.[1];
          const a = id("two halves"),
            b = id("bank transfer");
          if (!a || !b) throw Error("missing sources");
          text = answer!.replace("[1]", "[" + a + "]").replace("[2]", "[" + b + "]") + "\n<status>answered</status>";
        }
        for (const chunk of text.match(blocks.length ? /[\s\S]{1,5}/g : /[\s\S]{1,2}/g)!) {
          await new Promise<void>((resolve) => {
            advance = resolve;
          });
          yield { type: "delta", text: chunk };
        }
        yield { type: "done", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } };
      },
    },
  });
try {
  const webPort = await serveWeb(cleanup);
  for (const mode of ["light", "dark"] as const) {
    const server = await startDevServer({
      port: 0,
      dataDir: profile + "/" + mode,
      token: "shots",
      now,
      autoSync: false,
      seed: false,
      aiFactory,
      iconTransport: null,
    });
    cleanup.push(() => server.close());
    const { backend } = server;
    const data = showcaseDataset({ ai: true, older: 50 });
    const note = data.messages.find((m) => m.subject.startsWith("Q4 roadmap draft"))!;
    note.subject = "Dinner on Friday";
    note.bodyText = note.snippet = thread!.split("\n")[1]!;
    note.attachments = [];
    note.date = SHOWCASE_NOW - 7 * 86400000;
    for (const m of data.messages) if (m !== note) m.inInbox = false;
    const seeded = await backend.store.dev.seed(data, { now: SHOWCASE_NOW, learningSignals: true });
    for (const [i, id] of seeded.accountIds.entries()) {
      await backend.store.accounts.setProviderConfig(id, { demo: true, senderName: data.accounts[i]!.ownerName });
      await backend.store.accounts.setSyncState(id, { lastSyncAt: SHOWCASE_NOW - 120000 });
    }
    await backend.server.invoke(
      "settings.update",
      { ...pictureSettings(mode), motionMs: 100, firstScreen: "inbox", ai: { provider: "fake", model: "demo" }, ask: { enabled: true } },
      ctx,
    );
    const browser = await chromium.launch();
    cleanup.push(() => browser.close());
    const p = await fencedPage(browser, { webPort, backendUrl: server.url, mode, blocked: new Set(), viewport: { width: 1280, height: 900 } });
    await p.emulateMedia({ reducedMotion: "no-preference" });
    p.setDefaultTimeout(6000);
    await p.clock.install({ time: now() });
    const get = (id: string) => p.getByTestId(id);
    try {
      await openApp(p, webPort, server.url, "shots");
      await p.mouse.move(0, 0);
      const blur = () => p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const row = get("thread-row").filter({ hasText: note.subject }).first();
      await row.click();
      await get("reader-subject").waitFor();
      await blur();
      await p.keyboard.press("Meta+j");
      await p.locator("[data-testid=compose-body]:focus").waitFor();
      await delay(500);
      // Step the real animations at the output cadence, independent of screenshot encoding time.
      await p.addStyleTag({ content: ".stream-piece,[data-slot=spinner] .animate-spin{animation-play-state:paused!important}" });
      async function record(name: "draft" | "ask", input: string, clip: { x: number; y: number; width: number; height: number }, press: string) {
        const dest = dir + name + "-" + mode;
        mkdirSync(dest, { recursive: true });
        let n = 0;
        const rotations = new Set<string>();
        let reveals = 0;
        const frame = async () => {
          const motion = await p.evaluate(() => {
            const spin = document.querySelector("[data-slot=spinner] .animate-spin");
            let pieces = 0;
            for (const el of document.querySelectorAll(".stream-piece,[data-slot=spinner] .animate-spin")) {
              for (const animation of el.getAnimations()) {
                animation.currentTime = Number(animation.currentTime) + 1000 / 30;
                if (el.classList.contains("stream-piece")) pieces++;
              }
            }
            return { angle: spin ? getComputedStyle(spin).transform : "none", pieces };
          });
          if (motion.angle !== "none") rotations.add(motion.angle);
          if (motion.pieces) reveals++;
          await p.screenshot({ clip, path: dest + "/" + String(n++).padStart(3, "0") + ".png" });
        };
        await frame();
        for (let i = 0; i < input.length; i += 2) {
          await p.keyboard.type(input.slice(i, i + 2));
          await frame();
        }
        for (let i = 0; i < 6; i++) await frame();
        // Screenshot time shouldn't trigger the app's slow-provider warning.
        await p.clock.pauseAt(await p.evaluate(() => Date.now() + 1000));
        await p.keyboard.press(press);
        await p.locator("[data-slot=spinner] .animate-spin").first().waitFor();
        for (let i = 0; i < 14; i++) await frame();
        const done = () =>
          name === "draft"
            ? get("compose-body")
                .innerText()
                .then((x) => x.trim().endsWith("Sam"))
            : get("ask-source")
                .count()
                .then((x) => x === 2);
        while (!(await done())) {
          if (n >= 145) throw new Error(name + " did not finish within the recording");
          const next = advance;
          advance = undefined;
          next?.();
          await delay(40);
          await p.clock.runFor(33);
          await frame();
        }
        await p.clock.resume();
        await delay(700);
        await blur();
        await delay(300);
        await frame();
        console.log(`${name} (${mode}): ${n} frames, ${rotations.size} spinner angles, ${reveals} reveal frames`);
        if (!(await done()) || rotations.size < 10 || reveals < 25 || n >= 150) throw Error("Incomplete recording");
        const file = "demo-" + name + "-" + mode;
        copyFileSync(dest + "/" + String(n - 1).padStart(3, "0") + ".png", dir + file + ".png");
        execFileSync("ffmpeg", [
          "-loglevel",
          "error",
          "-y",
          "-framerate",
          "30",
          "-i",
          dest + "/%03d.png",
          "-frames:v",
          String(n),
          "-an",
          "-c:v",
          "libx264",
          "-crf",
          "16",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          dir + file + ".mp4",
        ]);
      }
      await record("draft", instruction!.slice(1, -1), { x: 642, y: 50, width: 620, height: 576 }, "Meta+j");
      await get("compose-discard").click();
      await get("composer").waitFor({ state: "detached" });
      await blur();
      await p.keyboard.press("Meta+Shift+k");
      const dialog = p.getByRole("dialog");
      await dialog.waitFor();
      await p.addStyleTag({ content: "[data-slot=dialog-overlay]{background:var(--background)!important;backdrop-filter:none!important}" });
      await delay(400);
      await record("ask", question!, { x: 300, y: 142, width: 680, height: 440 }, "Enter");
    } catch (e) {
      await p.screenshot({ path: dir + "fail.png" });
      throw e;
    }
  }
} finally {
  await dispose(cleanup);
}

encode(dir, { only: ["demo-ask", "demo-draft"] });
for (const mode of ["light", "dark"])
  for (const kind of ["draft", "ask"]) {
    const file = "demo-" + kind + "-" + mode + ".mp4";
    copyFileSync(dir + file, out + "/" + file);
  }
rmSync(dir, { recursive: true, force: true });
