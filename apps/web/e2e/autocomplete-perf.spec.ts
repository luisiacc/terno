/**
 * Plan 18's recipients in the renderer (production build, Chromium): typing
 * beside 200 recipient chips drops no frame, and the recipient list paints
 * within a frame of a keystroke. (The body's ghost text and its paired typing
 * gates were removed by plan 316.)
 */
import { expect, test } from "./fixtures";

test.use({ fixedClock: false });

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  // the mean of the slowest quarter, the single slowest left out (one autosave of a huge draft): a share of slow keys shows here
  const top = s.slice(Math.floor(s.length * 0.75), Math.max(Math.floor(s.length * 0.75) + 1, s.length - 1));
  const tail = top.reduce((a, b) => a + b, 0) / Math.max(1, top.length);
  return { p50: at(0.5), p90: at(0.9), p95: at(0.95), tail, max: s[s.length - 1] ?? 0, n: s.length };
};

test("recipients (plan 34): with 200 chips in the field, typing drops no frame (best of 3) and renders no chip", async ({ app: page }) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("c");
  const to = page.getByTestId("compose-to");
  await expect(to).toBeFocused();
  await to.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", Array.from({ length: 200 }, (_, i) => `Persona ${i} <persona${i}@example.com>`).join(", "));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByTestId("recipient-chip")).toHaveCount(200);
  const chipRenders = () => page.evaluate(() => (window as unknown as { __renders?: Record<string, number> }).__renders?.RecipientChip ?? 0);
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    // typing starts once the first frame has set the clock, or a stall on the first key would only set it
    await page.evaluate(
      () =>
        new Promise<void>((started) => {
          const w = window as unknown as { __gaps: number[] };
          const gaps: number[] = (w.__gaps = []);
          let last: number | null = null;
          // the clock, not the callback's argument: that's the frame's scheduled time, which reads 16.8 ms while the main thread is blocked
          const tick = () => {
            if (w.__gaps !== gaps) return; // the next round's
            const now = performance.now();
            if (last !== null) gaps.push(now - last);
            else started();
            last = now;
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
    );
    const before = await chipRenders();
    // words nobody in the mailbox matches (no list): the field's own cost, not the suggestions'
    for (const word of ["qzx", "wvq", "xjq", "zqv"]) {
      await page.keyboard.type(word, { delay: 60 });
      await to.fill("");
    }
    expect(await chipRenders(), "chip renders while typing").toBe(before);
    // read two frames on, so a stall on the last edit has been counted
    const gaps = await page.evaluate(() => new Promise<number[]>((read) => requestAnimationFrame(() => requestAnimationFrame(() => read((window as unknown as { __gaps: number[] }).__gaps)))));
    // a frame that came a whole frame late would show about 33 ms: half a frame's slack, for a callback's own jitter
    const dropped = gaps.filter((gap) => gap > 25 * MULT).length;
    console.log(`200 chips, round ${round + 1}: ${dropped} frames dropped of ${gaps.length}, longest ${Math.max(...gaps).toFixed(1)} ms`);
    expect(gaps.length).toBeGreaterThanOrEqual(30);
    best = Math.min(best, dropped);
    if (best === 0) break;
  }
  expect(best, "frames dropped while typing with 200 chips").toBe(0);
});

test("recipients: a keystroke to its suggestions painted within a frame (p95, best of 3)", async ({ app: page }) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("c");
  const to = page.getByTestId("compose-to");
  await expect(to).toBeFocused();
  // the index is warm
  await page.keyboard.type("a");
  await expect(page.locator("[data-testid=recipient-suggestions]:not([hidden])")).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __rt: number[]; __rt0: number };
    w.__rt = [];
    document.addEventListener("keydown", (e) => e.key.length === 1 && (w.__rt0 = performance.now()), { capture: true });
    // the list exists only while it shows: watch the page for it appearing or changing
    const inList = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest("[data-testid=recipient-suggestions]") != null || (n instanceof Element && n.querySelector("[data-testid=recipient-suggestions]") != null);
    new MutationObserver((records) => {
      const t0 = w.__rt0;
      if (!t0 || !records.some((r) => inList(r.target) || [...r.addedNodes].some(inList))) return;
      w.__rt0 = 0;
      requestAnimationFrame(() => setTimeout(() => w.__rt.push(performance.now() - t0), 0));
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => ((window as unknown as { __rt: number[] }).__rt = []));
    for (const word of ["mar", "jos", "luc", "and", "sof", "car", "gab", "val"]) {
      await to.fill("");
      await page.keyboard.type(word, { delay: 60 });
      await page.waitForTimeout(80);
    }
    const s = stats(await page.evaluate(() => (window as unknown as { __rt: number[] }).__rt));
    console.log(`recipients round ${round + 1}: keystroke → list painted p50 ${s.p50.toFixed(1)} ms, p95 ${s.p95.toFixed(1)} ms (${s.n})`);
    expect(s.n, "keystrokes measured").toBeGreaterThanOrEqual(20);
    best = Math.min(best, s.p95);
    if (best <= 16.7 * MULT) break;
  }
  expect(best, "keystroke → suggestions painted p95").toBeLessThanOrEqual(16.7 * MULT);
});
