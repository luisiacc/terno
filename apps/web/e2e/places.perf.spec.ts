/**
 * Plan 581: going from place to place never flashes. Every frame after a sidebar click, a pill, `g i` and ⌘[ is recorded: the
 * list is never empty, the title, the rows and (in Split) the open mail change in the same frame, and it's soon; with a
 * backend that answers at once and with one 30 ms late (a mailbox syncing).
 */
import type { Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";
import { expect, focusList, rows, test } from "./fixtures";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
const WATCH_MS = 220;
interface Frame { t: number; rows: string; title: string; mail: string }
const median = (of: number[]) => [...of].sort((a, b) => a - b)[of.length >> 1]!;

/** Records every frame from the next click or key on. */
const arm = (page: Page) =>
  page.evaluate((ms) => {
    const w = window as unknown as { __frames: Promise<Frame[]> };
    w.__frames = new Promise((resolve) => {
      const start = () => {
        removeEventListener("click", start, true);
        removeEventListener("keydown", start, true);
        const t0 = performance.now(), frames: Frame[] = [];
        const read = () => {
          const list = document.querySelector("[data-testid=thread-list]");
          // (its first rows on screen: whose list it is)
          const seen = [...(list?.querySelectorAll<HTMLElement>("[data-thread-id]") ?? [])].slice(0, 5).map((e) => e.dataset.threadId).join();
          const on = document.querySelector("#app-sidebar [aria-current=page]")?.getAttribute("data-testid") ?? "";
          const pill = document.querySelector("[data-testid=inbox-pills] [data-pressed]")?.getAttribute("data-testid") ?? "";
          frames.push({ t: performance.now() - t0, rows: seen, title: `${on} ${pill}`, mail: document.querySelector("[data-testid=reader-subject]")?.textContent ?? "" });
        };
        const look = () => {
          read();
          if (performance.now() - t0 < ms) requestAnimationFrame(look);
          else resolve(frames);
        };
        // (the first is the place being left, as the click or the key finds it)
        read();
        requestAnimationFrame(look);
      };
      addEventListener("click", start, true);
      addEventListener("keydown", start, true);
    });
  }, WATCH_MS);
const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Promise<Frame[]> }).__frames);

async function press(page: Page, testId: string): Promise<Frame[]> {
  const b = (await page.getByTestId(testId).first().boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + b.height / 2, { steps: 3 });
  await page.waitForTimeout(130);
  await arm(page);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  return frames(page);
}

for (const layout of ["list", "split"] as const)
  for (const late of [0, 30])
    test.describe(`${layout}, answers ${late} ms late`, () => {
      test.use({ fixedClock: false, reducedMotion: "no-preference", design: "macos", layout, viewport: { width: 1400, height: 900 } });
      test("a place, its rows and its mail come in one frame, and none is empty", async ({ app: page, server }) => {
        if (late) {
          await page.routeWebSocket(/.*/, (ws) => {
            const s = ws.connectToServer();
            s.onMessage((m) => void setTimeout(() => ws.send(m), late));
          });
          await page.reload();
          await page.locator("[data-ready]").waitFor();
        }
        await rows(page).first().waitFor();
        await page.waitForTimeout(500);
        const [a, b] = sqlDb(server.backend.store).all<{ id: number }>("SELECT id FROM categories ORDER BY id LIMIT 2").map((c) => `nav-category-${c.id}`);
        const took: { by: "mouse" | "keys"; what: string; ms: number }[] = [];
        const check = (by: "mouse" | "keys", what: string, to: string, all: Frame[]) => {
          const first = all[0]!, last = all.at(-1)!;
          expect(last.title.split(" "), `${what}: it's there`).toContain(to);
          expect(last.rows, `${what}: other rows came`).not.toBe(first.rows);
          expect(all.filter((f) => !f.rows).length, `${what}: frames with an empty list`).toBe(0);
          // (since it last changed: none flickers on the way)
          const at = (k: "rows" | "title" | "mail") => all.findLastIndex((f) => f[k] !== last[k]) + 1;
          const came = at("rows");
          expect(at("title"), `${what}: the title comes with the rows`).toBe(came);
          // (the same mail open in both, or none: nothing to come)
          if (first.mail !== last.mail || at("mail")) expect(at("mail"), `${what}: the mail comes with the rows`).toBe(came);
          took.push({ by, what, ms: all[came]!.t });
        };
        for (let pass = 0; pass < 2; pass++)
          for (const to of [a!, b!, "nav-starred", "nav-sent", "nav-inbox", "inbox-pill-newsletters", "inbox-pill-main"]) check("mouse", to, to, await press(page, to));
        await focusList(page);
        const keys = async (what: string, to: string, go: () => Promise<void>) => {
          await arm(page);
          await go();
          check("keys", what, to, await frames(page));
        };
        for (const [what, key, to] of [["g t", "t", "nav-sent"], ["g i", "i", "nav-inbox"], ["g t again", "t", "nav-sent"]] as const) {
          await page.keyboard.press("g");
          await keys(what, to, () => page.keyboard.press(key));
        }
        await keys("⌘[", "nav-inbox", () => page.keyboard.press("ControlOrMeta+BracketLeft"));
        await keys("⌘]", "nav-sent", () => page.keyboard.press("ControlOrMeta+BracketRight"));
        const ms = (by: "mouse" | "keys") => took.filter((s) => s.by === by).map((s) => s.ms);
        console.log(`[places] ${layout} +${late}: mouse ${median(ms("mouse")).toFixed(0)} (max ${Math.max(...ms("mouse")).toFixed(0)}), keys ${median(ms("keys")).toFixed(0)} (max ${Math.max(...ms("keys")).toFixed(0)}) ms`);
        expect(median(ms("mouse")), "a click's median").toBeLessThan(40 * MULT);
        expect(median(ms("keys")), "a key's median").toBeLessThan((60 + 2 * late) * MULT);
      });
    });
