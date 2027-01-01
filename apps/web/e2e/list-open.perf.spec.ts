/**
 * Plan 580: in List, a click shows its conversation whole (page, subject and mail, with nothing moving) at once: the
 * press has already read and drawn it, unseen. Each sample is a conversation, and a mail's markup, never opened before.
 * With motion reduced: what's measured is when it's drawn, not the slide that then brings it in (plan 590; its frames are
 * perf.spec's).
 */
import type { Page } from "@playwright/test";
import type { DevServer } from "../../backend-dev/src/server";
import { expect, ingestConversation, rows, scenario, test } from "./fixtures";

test.use({ fixedClock: false, reducedMotion: "reduce", design: "macos", layout: "list", viewport: { width: 1400, height: 900 } });

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
const SAMPLES = 7;
const ctx = { clientId: "setup", origin: "dev" as const };

/** A newsletter as they come: a sheet of rules and 200 rows of table, saying `says`. */
function newsletter(says: string): string {
  const rules = Array.from({ length: 150 }, (_, i) => `.u${i} td.x${i} > a{color:#123}`).join(" ");
  const lines = Array.from({ length: 200 }, (_, i) => `<tr><td class="cell">${says}, item ${i}: a line with <a href="https://x.test/${i}">a link</a> and <b>bold words</b></td></tr>`).join("");
  return `<style>table,td{border-collapse:collapse} .wrapper{background:#f4f4f4;width:100%} .card{background:#fff;width:600px} .card td.cell{padding:8px 16px;font:14px/1.5 Helvetica,Arial,sans-serif;color:#222} ${rules} @media only screen and (max-width:600px){.card{width:100%!important}}</style><table class="wrapper"><tr><td><table class="card">${lines}</table></td></tr></table>`;
}

interface Sample { subject: number; whole: number }
const median = (of: number[]) => [...of].sort((a, b) => a - b)[of.length >> 1]!;

/** Opens new conversations of one kind by hand, `hold` ms on the button: from the click to each being on screen. */
async function open(page: Page, server: DevServer, kind: string, html: boolean, hold: number): Promise<Sample[]> {
  const now = Date.now();
  const made: { id: number; says: string }[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    const says = `${kind} ${i} words`;
    made.push({ id: await ingestConversation(server, { subject: `${kind} ${i} subject`, count: 1, says, now: now - i * 1000, ...(html ? { html: 1, markup: newsletter(says) } : {}) }), says });
  }
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
  const out: Sample[] = [];
  for (const { id, says } of made) {
    await page.mouse.move(2, 2);
    const b = (await page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`).boundingBox())!;
    await page.waitForTimeout(150);
    await page.evaluate((says) => {
      const w = window as unknown as { __opened: Promise<Sample> };
      const shows = (el: Element | null | undefined) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + r.width / 2, Math.min(r.top + 20, r.bottom - 1));
        return !!at && el.contains(at);
      };
      /** the mail's own words, painted in its frame's first lines */
      const seen = (d: Document, words: string) => {
        const at = d.elementFromPoint(d.documentElement.clientWidth / 2 - 100, 20);
        return !!at?.closest("td")?.textContent?.includes(words) && at.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      };
      w.__opened = new Promise((resolve) => addEventListener("click", () => {
        const t0 = performance.now();
        let subject = 0;
        const look = () => {
          const p = document.querySelector("[data-testid=list-page]");
          const head = p?.querySelector("[data-testid=reader-subject]");
          if (!subject && head?.textContent?.includes(says.replace(" words", " subject")) && shows(head)) subject = performance.now() - t0;
          const frame = p?.querySelector("iframe");
          const body = frame ?? p?.querySelector("[data-testid=message-text]");
          const text = frame ? frame.contentDocument?.body?.textContent : body?.textContent;
          // (whole: this mail's words, on screen, at its own height, with the page still and solid)
          const there = !!text?.includes(says) && (!frame || seen(frame.contentDocument!, says)) && shows(body) && (!frame || (getComputedStyle(frame).visibility !== "hidden" && frame.offsetHeight > 2000));
          if (subject && there && getComputedStyle(p!).opacity === "1" && !p!.getAnimations().length) return resolve({ subject, whole: performance.now() - t0 });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }, { capture: true, once: true }));
    }, says);
    await page.mouse.move(b.x + 500, b.y + b.height / 2);
    await page.mouse.down();
    if (hold) await page.waitForTimeout(hold);
    await page.mouse.up();
    out.push(await page.evaluate(() => (window as unknown as { __opened: Promise<Sample> }).__opened));
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("list-page")).toHaveCount(0);
  }
  console.log(`List, ${kind}: subject ${median(out.map((s) => s.subject)).toFixed(0)} ms, whole ${median(out.map((s) => s.whole)).toFixed(0)} ms after the click (${out.map((s) => s.whole.toFixed(0)).join(", ")})`);
  return out;
}

test("a click in List opens the conversation at once, whole", async ({ app: page, server }) => {
  test.setTimeout(180_000);
  const whole = async (kind: string, html: boolean, hold: number) => median((await open(page, server, kind, html, hold)).map((s) => s.whole));
  // a click holds the button some 80 ms: the time all of this takes place in (two frames: the click's, and one to spare)
  await scenario("pressed as a hand does", async () => {
    expect(await whole("text pressed", false, 80)).toBeLessThanOrEqual(33 * MULT);
    expect(await whole("html pressed", true, 80)).toBeLessThanOrEqual(33 * MULT);
  });
  // a trackpad's tap has no press to work in: read and drawn after it
  await scenario("tapped", async () => {
    expect(await whole("text tapped", false, 0)).toBeLessThanOrEqual(50 * MULT);
    expect(await whole("html tapped", true, 0)).toBeLessThanOrEqual(66 * MULT);
  });
  // pictures that load by themselves wait for the click, and the mail with them; its page doesn't
  await scenario("pictures always loaded", async () => {
    await server.backend.server.invoke("settings.update", { remoteImages: "always" }, ctx);
    const seen = await open(page, server, "html always", true, 80);
    expect(median(seen.map((s) => s.subject))).toBeLessThanOrEqual(33 * MULT);
    expect(median(seen.map((s) => s.whole))).toBeLessThanOrEqual(66 * MULT);
  });
});
