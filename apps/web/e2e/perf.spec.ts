/**
 * UI performance in a real browser (production build) against the real backend
 * with the 3,000-thread / 4-account demo mailbox. Timings are taken in-page
 * from the keydown/input event to the DOM commit and to the following frames.
 * Budgets scale only via PERF_BUDGET_MULTIPLIER.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TEMPLATE_ENV } from "./constants";
import { choosePill, expect, focusOn, navTo, ingestConversation, readerShown, rows, scenario, selectThread, test } from "./fixtures";
import { sqlDb } from "../../backend-dev/src/server";
import { DESIGNS } from "../../../packages/ui/src/designs/index";
import { rowHeight } from "../../../packages/ui/src/designs/rows";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
interface Stat { name: string; budgetMs: number; p50: number; p95: number; max: number; iterations: number }
const stats: Stat[] = [];

function stat(name: string, budgetMs: number, samples: number[]): Stat {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]!;
  const out = { name, budgetMs, p50: q(0.5), p95: q(0.95), max: s[s.length - 1]!, iterations: s.length };
  stats.push(out);
  return out;
}

// motion on (the config forces reduced motion elsewhere): the gates hold with animations running
test.use({ fixedClock: false, reducedMotion: "no-preference" });

/** Render counts from the test build's probe (window.__renders). */
const renders = (page: import("@playwright/test").Page, name: string) => page.evaluate((n) => (window as unknown as { __renders?: Record<string, number> }).__renders?.[n] ?? 0, name);

test.afterAll(() => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "../../../test-results/perf");
  mkdirSync(dir, { recursive: true });
  // a failure restarts the worker and this module with it: the next worker of the same run adds to the numbers so far
  const file = join(dir, "ui.json");
  const run = process.env[TEMPLATE_ENV];
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { run?: string; stats?: Stat[] }) : null;
  if (before?.run === run) stats.unshift(...(before?.stats ?? []));
  writeFileSync(file, JSON.stringify({ title: "Renderer UI performance (Chromium, production build)", run, meta: { threads: 3000, accounts: 4 }, multiplier: MULT, stats }, null, 2));
  const pad = (v: string, n: number) => v.padEnd(n);
  console.log(
    ["\nRenderer UI performance", `${pad("case", 50)} ${pad("p50", 8)} ${pad("p95", 8)} ${pad("max", 8)} budget`, ...stats.map((s) => `${pad(s.name, 50)} ${pad(s.p50.toFixed(2), 8)} ${pad(s.p95.toFixed(2), 8)} ${pad(s.max.toFixed(2), 8)} ${s.budgetMs ? `${s.budgetMs}ms ${s.p95 <= s.budgetMs * MULT ? "✓" : "✗"}` : "(report)"}`)].join("\n"),
  );
});

test("holding j: every move commits within a frame and the DOM stays bounded", async ({ app: page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { __perf: { t0: number; commit: number[]; raf: number[]; paint: number[]; maxRows: number } };
    w.__perf = { t0: 0, commit: [], raf: [], paint: [], maxRows: 0 };
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "j") return;
        const t0 = performance.now();
        w.__perf.t0 = t0;
        requestAnimationFrame(() => {
          w.__perf.raf.push(performance.now() - t0);
          requestAnimationFrame(() => w.__perf.paint.push(performance.now() - t0));
        });
      },
      { capture: true },
    );
    new MutationObserver((records) => {
      // the open thread moved (the row gains data-cursor)
      if (records.some((r) => r.attributeName === "data-cursor" && (r.target as Element).hasAttribute("data-cursor"))) {
        w.__perf.commit.push(performance.now() - w.__perf.t0);
        w.__perf.maxRows = Math.max(w.__perf.maxRows, document.querySelectorAll("[data-testid=thread-row]").length);
      }
    }).observe(document.querySelector("[role=listbox]")!, { attributes: true, subtree: true, attributeFilter: ["data-cursor"] });
  });
  // list navigation never animates: count finite animations started while j is held
  await page.evaluate(() => {
    const w = window as unknown as { __jAnims: number };
    w.__jAnims = 0;
    const seen = new WeakSet<Animation>();
    const tick = () => {
      for (const a of document.getAnimations()) {
        // (a scroll-driven effect, the learned banner's scroll-follow, is tied to the list's scroll position: no time runs)
        if (seen.has(a) || a.effect?.getTiming().iterations === Infinity || a.timeline !== document.timeline) continue;
        seen.add(a);
        w.__jAnims++;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // real key events, one a frame: what each costs. The rate, and what crossing a page costs, are sustained j's below
  const N = 60;
  for (let i = 0; i < N; i++) {
    await page.keyboard.press("j");
    await page.waitForFunction((n) => (window as any).__perf.paint.length >= n, i + 1, { polling: "raf" });
  }
  const r = await page.evaluate(() => (window as any).__perf as { commit: number[]; raf: number[]; paint: number[]; maxRows: number });
  expect(r.commit.length).toBeGreaterThanOrEqual(N - 1); // each press moved the selection
  const commit = stat("j: keydown → selection committed", 16, r.commit);
  stat("j: keydown → next animation frame", 0, r.raf);
  stat("j: keydown → frame after paint (double rAF)", 0, r.paint);
  stats.push({ name: `max DOM rows while navigating: ${r.maxRows}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(commit.p95).toBeLessThanOrEqual(16 * MULT);
  expect(r.maxRows).toBeLessThanOrEqual(60);
  const anims = await page.evaluate(() => (window as unknown as { __jAnims: number }).__jAnims);
  stats.push({ name: `animations started while holding j: ${anims}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(anims).toBe(0);
  expect(await page.locator("[data-cursor]").getAttribute("data-thread-id")).not.toBeNull();
});

/**
 * Frame timing while something runs: every rAF interval, plus the
 * long-animation-frame entries Chromium reports (frames > 50 ms).
 */
async function startFrames(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: { deltas: number[]; loaf: number; stop: boolean; obs?: PerformanceObserver; raf?: number } };
    // each recorder keeps its own state and ends its own frame loop: one stopped never records into the next (Codex)
    const own: typeof w.__frames = { deltas: [], loaf: 0, stop: false };
    w.__frames = own;
    let last = 0;
    const tick = (t: number) => {
      if (own.stop) return;
      if (last) own.deltas.push(t - last);
      last = t;
      own.raf = requestAnimationFrame(tick);
    };
    own.raf = requestAnimationFrame(tick);
    try {
      own.obs = new PerformanceObserver((l) => (own.loaf += l.getEntries().length));
      own.obs.observe({ type: "long-animation-frame" });
    } catch {
      /* no LoAF: the rAF intervals still bound the longest frame */
    }
  });
}
async function stopFrames(page: import("@playwright/test").Page): Promise<{ deltas: number[]; loaf: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: { deltas: number[]; loaf: number; stop: boolean; obs?: PerformanceObserver; raf?: number } };
    w.__frames.stop = true;
    cancelAnimationFrame(w.__frames.raf ?? 0);
    // entries not yet delivered to the callback count too
    w.__frames.loaf += w.__frames.obs?.takeRecords().length ?? 0;
    w.__frames.obs?.disconnect();
    return { deltas: w.__frames.deltas, loaf: w.__frames.loaf };
  });
}
/** Frame interval p95 ≤ 20 ms and no frame longer than 50 ms. */
function frameGate(label: string, f: { deltas: number[]; loaf: number }) {
  const s = stat(`${label}: frame interval`, 20, f.deltas);
  stats.push({ name: `${label}: long animation frames ${f.loaf}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(s.p95, `${label} frame p95`).toBeLessThanOrEqual(20 * MULT);
  expect(s.max, `${label} longest frame`).toBeLessThanOrEqual(50 * MULT);
}
async function setDensity(page: import("@playwright/test").Page, server: import("../../backend-dev/src/server").DevServer, density: "comfortable" | "compact", previewLines: 0 | 1 | 2 = 1) {
  await server.backend.server.invoke("settings.update", { density, previewLines }, { clientId: "setup", origin: "dev" as const });
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
}

/**
 * A fling: 1,000 rows in 90 frames (~1.5 s, a fast trackpad's 11 rows a frame in every design, so 10 pages load inside it),
 * keeping the most rows mounted at any point. "scrolling 2,000 threads deep" takes the list further.
 */
const fling = (page: import("@playwright/test").Page, rowH: number) =>
  page.evaluate(async (h) => {
    const scroller = document.querySelector("[data-testid=thread-list] [role=listbox]") as HTMLElement;
    const target = scroller.scrollTop + 1000 * h;
    const perFrame = (1000 * h) / 90;
    let maxRows = 0;
    const t0 = performance.now();
    await new Promise<void>((resolve, reject) => {
      const step = () => {
        if (performance.now() - t0 > 20_000) return reject(new Error(`stuck at ${scroller.scrollTop}px`));
        scroller.scrollTop = Math.min(scroller.scrollTop + perFrame, scroller.scrollHeight);
        maxRows = Math.max(maxRows, document.querySelectorAll("[data-testid=thread-row]").length);
        if (scroller.scrollTop + scroller.clientHeight >= target) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    return { maxRows, ms: performance.now() - t0 };
  }, rowH);

/**
 * Where the list's frames are gated (plan 139). A row's variant isn't its geometry: what a frame costs follows the rows
 * mounted and each row's DOM, measured here in All Mail at 1440 × 900, as rows mounted / px / nodes in all of them:
 *
 *              comfortable    compact
 *   macos      22 / 68 / 305  31 / 40 / 368
 *   graphite   22 / 72 / 305  31 / 40 / 368
 *   luma       21 / 76 / 418  29 / 44 / 433
 *   atelier    20 / 84 / 399  29 / 44 / 433
 *   lumen      20 / 84 / 407  27 / 48 / 404
 *
 * macOS compact holds the most rows (Graphite's is the same list); Atelier compact the most DOM, avatars on the most rows,
 * and chips-display's reader, which j opens at every move (Luma's list is the same with a reader macOS already has); Lumen
 * comfortable the tallest, fewest and largest, and sender-card's reader. Comfortable's classic row has "holding j" above
 * and "scrolling 2,000 threads deep" below.
 */
const LIST_GATES = [
  { design: "macos", density: "compact", lines: 1 },
  { design: "atelier", density: "compact", lines: 1 },
  { design: "lumen", density: "comfortable", lines: 1 },
  // plan 187 (Codex critique #8): no preview mounts the most three-line rows (macOS's 46 px), two lines clamp text on every
  // row (Lumen's, the largest row)
  { design: "macos", density: "comfortable", lines: 0 },
  { design: "lumen", density: "comfortable", lines: 2 },
  // plan 585: glass: three gradients under translucent cards, and a blurred line over the reader
  { design: "prism", density: "comfortable", lines: 1 },
] as const;
const designOf = (id: string) => DESIGNS.find((d) => d.id === id)!;

for (const { design: id, density, lines } of LIST_GATES) {
 test.describe(id, () => {
  const design = designOf(id);
  const rowH = rowHeight(design, { compact: density === "compact", wide: false, results: false, lines });
  /** the run's name: density, and the preview's lines where they aren't the default */
  const run = lines === 1 ? density : `${density}, ${lines === 0 ? "no preview" : "2 preview lines"}`;
  test.use({ design: id });
  // Lumen comfortable's fling is the one with icons arriving below: the same rows, with more to do
  const flings = id !== "lumen" || lines !== 1;
  test(`sustained j at key-repeat rate (${id}, ${run}): frames stay smooth and the selection keeps up across a page load, with drafts around${flings ? "; then a fling across 1,000 threads: frames stay smooth, the DOM stays bounded" : ""}`, async ({ app: page, server }) => {
    await scenario("holding j", async () => {
      // a collapsed reply draft on a listed thread and a new draft, both restored by the reload below
      const ctx = { clientId: "setup", origin: "dev" as const };
      const db = sqlDb(server.backend.store);
      const target = db.get<{ id: number; thread_id: number; account_id: number }>("SELECT m.id, m.thread_id, m.account_id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.in_inbox = 1 ORDER BY t.last_date DESC LIMIT 1 OFFSET 3")!;
      await server.backend.server.invoke("drafts.save", { accountId: target.account_id, to: [], cc: [], subject: "Re: x", bodyText: "Borrador a medias", inReplyToMessageId: target.id, uiState: "collapsed" }, ctx);
      await server.backend.server.invoke("drafts.save", { accountId: target.account_id, to: [{ name: "", email: "ana@example.com" }], cc: [], subject: "Nuevo", bodyText: "Para después" }, ctx);
      // plan 179: two conversations pinned, so j crosses the Pinned section into the mail
      const pinned = db.all<{ id: number }>("SELECT id FROM threads WHERE in_inbox = 1 ORDER BY last_date DESC LIMIT 2 OFFSET 6").map((r) => r.id);
      await server.backend.server.invoke("pins.add", { threadIds: pinned }, ctx);
      await setDensity(page, server, density, lines);
      await expect(page.getByTestId("inbox-pinned-label")).toBeVisible();
      // both in the drafts row's count (plan 175), the reply also on its row
      await expect(page.getByTestId("strip-summary")).toHaveText("2 draftsTo ana@example.com");
      await expect(page.locator(`[data-testid=thread-row][data-thread-id="${target.thread_id}"]`)).toContainText("Draft");
      const rendersBefore = await renders(page, "ThreadRow");
      await expect(page.locator(`[data-testid=thread-row]`).first()).toHaveCSS("height", `${rowH}px`);
      const loaded = () => page.evaluate(() => (window as unknown as { __terno: { loadedIds(): number[] } }).__terno.loadedIds().length);
      const loadedBefore = await loaded();
      await page.evaluate(() => {
        const w = window as unknown as { __moves: number };
        w.__moves = 0;
        new MutationObserver((records) => {
          for (const r of records) if ((r.target as Element).hasAttribute("data-cursor")) w.__moves++;
        }).observe(document.querySelector("[role=listbox]")!, { attributes: true, subtree: true, attributeFilter: ["data-cursor"] });
      });
      await startFrames(page);
      // 90 presses at macOS's default key repeat (~30/s), without waiting for each one: 3 s, past where the next page loads
      const PRESSES = 90;
      await page.evaluate(
        (presses) =>
          new Promise<void>((resolve) => {
            let n = 0;
            const id = setInterval(() => {
              document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
              if (++n === presses) {
                clearInterval(id);
                setTimeout(resolve, 200);
              }
            }, 33);
          }),
        PRESSES,
      );
      const f = await stopFrames(page);
      const moves = await page.evaluate(() => (window as unknown as { __moves: number }).__moves);
      const perMove = ((await renders(page, "ThreadRow")) - rendersBefore) / moves;
      const loadedAfter = await loaded();
      stats.push({ name: `j at key repeat (${id}, ${run}): selection moves ${moves}, row renders per move ${perMove.toFixed(2)}, rows loaded ${loadedBefore} → ${loadedAfter}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
      expect(moves).toBeGreaterThanOrEqual(PRESSES);
      // the window has to hold a page load, or its cost is never measured
      expect(loadedAfter, "a page loaded while j was held").toBeGreaterThan(loadedBefore);
      // the two rows whose selection changed, plus the row the scroll brings into view (and a page load now and then);
      // drafts and pins add none
      expect(perMove).toBeLessThanOrEqual(3.5);
      expect(await rows(page).count()).toBeLessThanOrEqual(60);
      frameGate(`j at key repeat (${id}, ${run})`, f);
    });
    if (!flings) return;
    await scenario("the fling", async () => {
      await navTo(page, "all");
      await expect(page.getByTestId("list-title")).toHaveText("All Mail");
      await expect(rows(page).first()).toHaveCSS("height", `${rowH}px`);
      await startFrames(page);
      const r = await fling(page, rowH);
      const f = await stopFrames(page);
      stats.push({ name: `scroll 1,000 (${id}, ${run}): ${Math.round(r.ms)} ms, max DOM rows ${r.maxRows}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
      expect(r.maxRows).toBeLessThanOrEqual(80);
      frameGate(`continuous scroll (${id}, ${run})`, f);
    });
  });
 });
}

test.describe("sender icons (plan 22)", () => {
  test.use({ design: "lumen" });
  test.beforeEach(async ({ context }) => {
    await context.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      return ["localhost", "127.0.0.1", "[::1]"].includes(host) ? route.continue() : route.abort();
    });
  });
  test.afterEach(async ({ page }, info) => {
    if (!process.env.SENDER_ICON_ADMISSION) return;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: info.outputPath(`sender-icons-${colorScheme}.png`) });
    }
  });
  test("continuous scrolling with website icons arriving (Lumen): frames stay smooth, icons re-render no row", async ({ app: page, server }) => {
    // every site has an icon, so icons arrive for every row scrolled into view
    server.icons.everySite = true;
    await server.backend.server.invoke("settings.update", { senderIcons: true }, { clientId: "setup", origin: "dev" as const });
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    // All Mail waits behind More since plan 21
    await navTo(page, "all");
    await expect(page.getByTestId("list-title")).toHaveText("All Mail");
    await expect(page.getByTestId("sender-icon").first()).toBeVisible();
    const rowH = 84;
    await startFrames(page);
    const r = await fling(page, rowH);
    const f = await stopFrames(page);
    stats.push({ name: `scroll 1,000 with icons (lumen): ${Math.round(r.ms)} ms, max DOM rows ${r.maxRows}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
    expect(r.maxRows).toBeLessThanOrEqual(80);
    frameGate("continuous scroll with icons (lumen)", f);
    // where the scroll stopped: once the list is still, the held icons arrive; their avatars render, the rows don't
    let release!: () => void;
    server.icons.hold = new Promise<void>((r) => (release = r));
    await page.waitForTimeout(500);
    const rowsAtRest = await renders(page, "ThreadRow");
    const retained = await page.getByTestId("sender-icon").evaluateAll((icons) => icons.map((icon) => icon.querySelector("img")?.getAttribute("src")));
    expect(retained.length).toBeGreaterThan(0);
    expect(retained.every((src) => src?.startsWith("data:image/"))).toBe(true);
    const requestsBeforeForget = server.icons.requests.length;
    // Plan 75: Forget clears the saved cache, while visible images stay until revalidation finishes.
    await server.backend.server.invoke("icons.forget", {}, { clientId: "setup", origin: "dev" as const });
    await expect.poll(() => server.icons.requests.length).toBeGreaterThan(requestsBeforeForget);
    await page.waitForTimeout(500);
    expect(await page.getByTestId("sender-icon").evaluateAll((icons) => icons.map((icon) => icon.querySelector("img")?.getAttribute("src")))).toEqual(retained);
    const rowsBefore = await renders(page, "ThreadRow");
    expect(rowsBefore - rowsAtRest, "rows re-rendered by forgetting icons").toBe(0);
    const iconsBefore = await renders(page, "SenderIcon");
    release();
    server.icons.hold = null;
    // they arrive; a moment more for a row that would follow them
    await expect.poll(async () => (await renders(page, "SenderIcon")) - iconsBefore).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    const rowRenders = (await renders(page, "ThreadRow")) - rowsBefore;
    const iconRenders = (await renders(page, "SenderIcon")) - iconsBefore;
    stats.push({ name: `icons arriving on a still list: row renders ${rowRenders}, icon renders ${iconRenders}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
    expect(iconRenders).toBeGreaterThan(0);
    expect(rowRenders).toBe(0);
    // only visible avatars asked: far fewer sites than the 1,000 rows scrolled past
    expect(new Set(server.icons.requests.map((u) => new URL(u).hostname)).size).toBeLessThan(400);
    await page.keyboard.press("Meta+,");
    await page.getByTestId("tab-appearance").click();
    const websiteIcons = page.getByTestId("site-icons-switch");
    await expect(websiteIcons).toBeChecked();
    await websiteIcons.click();
    await expect(websiteIcons).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("sender-icon")).toHaveCount(0);
  });
});

test("switching design with hundreds of rows loaded is one frame of work: every switch's frame ≤ 50 ms, data-design and the rows in step", async ({ app: page }) => {
  await navTo(page, "all");
  await expect(page.getByTestId("list-title")).toHaveText("All Mail");
  // a few pages loaded, the list scrolled into them
  await page.getByRole("listbox").evaluate((el) => el.scrollTo(0, 20_000));
  await page.waitForTimeout(500);
  /** one switch, timed from the frame it starts in to the next frame (its work, style, layout and paint), the rows' height checked in that frame */
  const time = (want: string, rowH: number) =>
    page.evaluate(
      ({ want, rowH }) =>
        new Promise<number>((resolve, reject) => {
          requestAnimationFrame((a) => {
            (window as unknown as { __terno: { setDesign(d: string): void } }).__terno.setDesign(want);
            requestAnimationFrame((b) => {
              const row = document.querySelector<HTMLElement>("[data-testid=thread-row]");
              if (document.documentElement.dataset.design !== want || row?.offsetHeight !== rowH) reject(new Error(`not in step after switching to ${want}`));
              else resolve(b - a);
            });
          });
        }),
      { want, rowH },
    );
  const heights = Object.fromEntries(DESIGNS.map((d) => [d.id, d.rows.comfortable]));
  // once through, unmeasured: each design's faces fetched (a first switch also lays out a new face; that isn't the switch's own work)
  for (const id of ["lumen", "atelier", "macos", "prism"] as const) await time(id, heights[id]!);
  await page.evaluate(() => document.fonts.ready);
  const samples: number[] = [];
  for (const id of ["lumen", "atelier", "macos", "prism", "lumen", "atelier", "macos", "prism"] as const) {
    const ms = await time(id, heights[id]!);
    samples.push(ms);
    expect(ms, `the frame switching to ${id}`).toBeLessThanOrEqual(50 * MULT);
  }
  expect(samples).toHaveLength(8);
  stats.push(stat("design switch, hundreds of rows loaded: its frame", 50, samples));
});

test("a long conversation: expanding 19 messages (5 HTML) keeps every frame ≤ 50 ms and collapsing leaves no frame or observer behind", async ({ app: page, server }) => {
  const id = await ingestConversation(server, { subject: "Conversación larga del presupuesto", count: 20, html: 5, now: Date.now() });
  await selectThread(page, id, 'subject:"Conversación larga del presupuesto"');
  // observers watching a mail frame's document, alive right now
  await page.evaluate(() => {
    const w = window as unknown as { __frameObservers: Set<ResizeObserver> };
    w.__frameObservers = new Set();
    const Native = window.ResizeObserver;
    window.ResizeObserver = class extends Native {
      override observe(target: Element, options?: ResizeObserverOptions) {
        if (target.ownerDocument !== document) w.__frameObservers.add(this);
        super.observe(target, options);
      }
      override disconnect() {
        w.__frameObservers.delete(this);
        super.disconnect();
      }
    };
  });
  const reader = page.getByTestId("reader");
  await startFrames(page);
  await reader.getByTestId("more-messages").click();
  for (let i = 0; i < 19; i++) {
    const toggle = reader.getByTestId("message").nth(i).getByTestId("message-toggle");
    await toggle.dispatchEvent("click");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.waitForTimeout(60);
  }
  const f = await stopFrames(page);
  await expect(reader.locator("iframe")).toHaveCount(5);
  frameGate("long conversation: expanding", { deltas: f.deltas, loaf: f.loaf });
  for (let i = 0; i < 19; i++) await reader.getByTestId("message").nth(i).getByTestId("message-toggle").dispatchEvent("click");
  await expect(reader.locator("[data-testid=message-toggle][aria-expanded=true]")).toHaveCount(1);
  await expect(reader.locator("iframe")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __frameObservers: Set<ResizeObserver> }).__frameObservers.size)).toBe(0);
});

test.describe("reading in Prism (plan 585)", () => {
  test.use({ design: "prism" });
  test("scrolling a long conversation under the glass line keeps frames smooth", async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Prism perf", count: 40, html: 5, now: Date.now() });
    await selectThread(page, id, 'subject:"Prism perf"');
    await page.getByTestId("expand-all").click();
    const scroller = page.locator("[data-reader-scroller]");
    await scroller.evaluate((el) => (el.scrollTop = 600));
    const line = page.getByTestId("reader-context");
    await expect(line).toHaveAttribute("data-shown");
    expect(await line.evaluate((el) => getComputedStyle(el).backdropFilter)).toContain("blur");
    await startFrames(page);
    const moved = await scroller.evaluate((el) => new Promise<number>((resolve) => {
      const from = el.scrollTop;
      let n = 0;
      const step = () => {
        el.scrollTop += 40;
        if (++n < 120) requestAnimationFrame(step);
        else resolve(el.scrollTop - from);
      };
      requestAnimationFrame(step);
    }));
    const f = await stopFrames(page);
    expect(moved, "the conversation is long enough to measure").toBeGreaterThan(2000);
    await expect(line).toHaveAttribute("data-shown");
    frameGate("reading under the glass line (prism)", f);
  });
});

test("inline reply: keypress → first frame showing the draft ≤ 50 ms; from that frame its expansion ends within slow + 2 frames", async ({ app: page }) => {
  await rows(page).first().dispatchEvent("mousedown");
  await expect(page.getByTestId("reader-subject")).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __reply: { t0: number; waiting: boolean; first: number[]; end: number[]; expand: number[] } };
    w.__reply = { t0: 0, waiting: false, first: [], end: [], expand: [] };
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "r" || (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName))) return;
        w.__reply.t0 = performance.now();
        w.__reply.waiting = true;
      },
      { capture: true },
    );
    new MutationObserver(() => {
      if (!w.__reply.waiting) return;
      const wrap = document.querySelector("[data-testid=composer]")?.closest<HTMLElement>("[data-state]");
      if (wrap?.dataset.state !== "open") return;
      w.__reply.waiting = false;
      const t0 = w.__reply.t0;
      let shown = 0;
      requestAnimationFrame(() => {
        shown = performance.now();
        w.__reply.first.push(shown - t0);
      });
      const onEnd = (ev: TransitionEvent) => {
        if (ev.target !== wrap || ev.propertyName !== "grid-template-rows") return;
        wrap.removeEventListener("transitionend", onEnd);
        w.__reply.end.push(performance.now() - t0);
        w.__reply.expand.push(performance.now() - shown);
      };
      wrap.addEventListener("transitionend", onEnd);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] });
  });
  // the first also loads what the composer needs (50 ms measured under load); of the 12 after it, p95 is the slowest:
  // stricter than the 20 this was (its second slowest), not looser
  const N = 13;
  for (let i = 0; i < N; i++) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("r");
    await page.waitForFunction((n) => (window as any).__reply.end.length >= n, i + 1, { polling: "raf" });
    await page.keyboard.press("Escape");
    // nothing written: it goes, and the next r opens a new one
    await expect(page.locator("[data-testid=draft-slot][data-state=bar]")).toBeVisible();
    await page.waitForTimeout(150);
  }
  const r = await page.evaluate(() => (window as any).__reply as { first: number[]; end: number[]; expand: number[] });
  const first = stat("inline reply: keypress → first frame showing it", 50, r.first.slice(1));
  // the expansion itself, from the frame it first shows: slow (100 ms at the default 75) + 2 frames
  const expand = stat("inline reply: first frame → expansion done", 133, r.expand.slice(1));
  // reported: the sum of the two gated parts (≈ slow + 2 frames at p95, too close to a 133 ms line under load)
  stat("inline reply: keypress → expansion done", 0, r.end.slice(1));
  expect(first.p95).toBeLessThanOrEqual(50 * MULT);
  expect(expand.p95).toBeLessThanOrEqual(133 * MULT);
});

test("typing in a draft with 2,000 drafts around: each keystroke is handled and rendered within a frame", async ({ app: page, server }) => {
  // 2,000 reply drafts, one per conversation, all counted in the drafts row
  const db = sqlDb(server.backend.store);
  const targets = db.all<{ id: number; thread_id: number; account_id: number }>("SELECT max(id) AS id, thread_id, account_id FROM messages GROUP BY thread_id ORDER BY thread_id DESC LIMIT 2000");
  expect(targets.length).toBe(2000);
  const now = Date.now();
  for (const [i, t] of targets.entries()) {
    await server.backend.store.drafts.save({ accountId: t.account_id, threadId: t.thread_id, to: [{ name: "", email: "ana@example.com" }], cc: [], subject: `Re: borrador ${i}`, bodyText: `Borrador ${i}`, inReplyToMessageId: t.id }, now - i);
  }
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
  await expect(page.getByTestId("strip-summary")).toBeVisible();
  // (of the newest conversations, which have the drafts: the whole Inbox's, plan 578)
  await choosePill(page, "all");
  await rows(page).nth(5).dispatchEvent("mousedown");
  await expect(page.getByTestId("reader-subject")).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("r");
  const body = page.getByTestId("compose-body");
  await expect(body).toBeFocused();
  await page.evaluate(() => {
    const w = window as unknown as { __typing: { t0: number; handled: number[]; frame: number[] } };
    w.__typing = { t0: 0, handled: [], frame: [] };
    document.addEventListener("keydown", () => (w.__typing.t0 = performance.now()), { capture: true });
    // bubbling to the document runs after React handled the input (and rendered what it changed)
    document.addEventListener("input", () => {
      const t0 = w.__typing.t0;
      w.__typing.handled.push(performance.now() - t0);
      requestAnimationFrame(() => w.__typing.frame.push(performance.now() - t0));
    });
  });
  const text = "Hola, lo reviso esta tarde.";
  for (const ch of text) await page.keyboard.type(ch, { delay: 30 });
  await page.waitForTimeout(1200); // an autosave answers too: its state update is part of the work
  await page.keyboard.type(" Gracias.", { delay: 30 });
  const r = await page.evaluate(() => (window as any).__typing as { handled: number[]; frame: number[] });
  expect(r.handled.length).toBeGreaterThanOrEqual(text.length);
  const handled = stat("draft typing (2,000 drafts): keystroke → handled and rendered", 16, r.handled);
  stat("draft typing (2,000 drafts): keystroke → next frame", 0, r.frame);
  expect(handled.p95).toBeLessThanOrEqual(16 * MULT);

  // plan 175: the drafts row's dropdown holds all 2,000 (it renders only while open, and isn't virtualized: BoardUI's
  // menu, whose arrows and typeahead want every item). Opening costs ~0.15 ms an item, almost all the menu's own (one
  // subscription for all of them saved 10 ms of 300); drafts are only ever written here, so a real count is tens, a
  // few ms. This holds the ceiling where it is; moving through it stays within two frames.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("strip-summary")).toHaveText(/^2,?000 draftsTo ana@example\.com$/);
  const open: number[] = [], step: number[] = [];
  for (let i = 0; i < 3; i++) {
    await page.getByTestId("strip-summary").focus();
    open.push(await page.evaluate(() => new Promise<number>((done) => {
      const t0 = performance.now();
      (document.querySelector("[data-testid=strip-summary]") as HTMLElement).click();
      const ready = () => (document.querySelectorAll("[data-testid=strip-menu] [data-testid=strip-item]").length === 2000 ? requestAnimationFrame(() => done(performance.now() - t0)) : requestAnimationFrame(ready));
      ready();
    })));
    const order = await page.locator("[data-testid=strip-menu] [data-testid=strip-item]").evaluateAll((els) => els.slice(0, 6).map((el) => el.getAttribute("data-key")));
    // (a click without a pointer opens it as the keyboard does, its first item already highlighted)
    const start = order.indexOf(await page.evaluate(() => document.activeElement?.getAttribute("data-key") ?? null));
    for (let k = 0; k < 5; k++) {
      const [ms, at] = await page.evaluate(() => new Promise<[number, string | null]>((done) => {
        const t0 = performance.now();
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        requestAnimationFrame(() => done([performance.now() - t0, document.activeElement?.getAttribute("data-key") ?? null]));
      }));
      step.push(ms);
      // (outside the timing) each step lands on the next draft (Codex review: a gate that passes when nothing moves isn't one)
      expect(at).toBe(order[start + k + 1]);
    }
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("strip-menu")).toHaveCount(0);
  }
  const opened = stat("drafts row (2,000 drafts): click → dropdown painted", 450, open);
  const moved = stat("drafts row (2,000 drafts): ArrowDown → next frame", 33, step);
  expect(opened.p95).toBeLessThanOrEqual(450 * MULT);
  expect(moved.p95).toBeLessThanOrEqual(33 * MULT);
});

test("typing a search: each keystroke renders its results fast", async ({ app: page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { __search: { started: Map<string, number>; done: Map<string, number> } };
    w.__search = { started: new Map(), done: new Map() };
    document.querySelector("[data-testid=search-input]")!.addEventListener("input", (e) => {
      w.__search.started.set((e.target as HTMLInputElement).value.trim(), performance.now());
    });
    const list = document.querySelector("[data-testid=thread-list]")!;
    new MutationObserver(() => {
      const key = list.getAttribute("data-results-for");
      if (!key) return;
      // the query is the last element of the list key
      const q = (JSON.parse(key) as unknown[]).at(-1) as string;
      const t0 = w.__search.started.get(q);
      if (t0 !== undefined && !w.__search.done.has(q)) w.__search.done.set(q, performance.now() - t0);
    }).observe(list, { attributes: true, attributeFilter: ["data-results-for"] });
  });
  // p95 of its 10 keys is the slowest: stricter than the 40 this was, not looser
  const queries = ["presupuest"];
  for (const q of queries) {
    await page.getByTestId("search-input").click();
    await page.keyboard.type(q, { delay: 110 }); // a fast typist, ~9 chars/s
    await expect(page.getByTestId("search-stats")).toBeVisible();
    await page.waitForTimeout(300);
    await page.getByTestId("search-input").fill("");
    await page.waitForTimeout(150);
  }
  const done = await page.evaluate(() => [...(window as any).__search.done.entries()] as [string, number][]);
  const samples = done.filter(([q]) => q.length > 0).map(([, ms]) => ms);
  expect(samples.length).toBeGreaterThanOrEqual(queries.length * 8); // ~10 keystrokes per query rendered
  const s = stat("search: keystroke → results rendered", 100, samples);
  expect(s.p95).toBeLessThanOrEqual(100 * MULT);
});

test("scrolling 2,000 threads deep: pages load quickly and the DOM stays bounded", async ({ app: page }) => {
  await navTo(page, "all");
  await expect(page.getByTestId("list-title")).toHaveText("All Mail");
  await expect(rows(page).first()).toBeVisible();
  const result = await page.evaluate(async () => {
    const scroller = document.querySelector("[role=listbox]") as HTMLElement;
    const pageTimes: number[] = [];
    let maxRows = 0;
    const rowH = 68;
    while (scroller.scrollHeight < 2000 * rowH) {
      const before = scroller.scrollHeight;
      const t0 = performance.now();
      scroller.scrollTop = before; // jump to the end of what's loaded
      await new Promise<void>((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error("next page never loaded")), 5000);
        const check = () => {
          maxRows = Math.max(maxRows, document.querySelectorAll("[data-testid=thread-row]").length);
          if (scroller.scrollHeight > before) {
            clearTimeout(deadline);
            resolve();
          } else requestAnimationFrame(check);
        };
        check();
      });
      pageTimes.push(performance.now() - t0);
    }
    return { pageTimes, maxRows, rows: Math.round(scroller.scrollHeight / rowH) };
  });
  const s = stat("scroll: reach end → next 100 rows rendered", 150, result.pageTimes);
  stats.push({ name: `max DOM rows while scrolling ${result.rows} threads: ${result.maxRows}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(result.rows).toBeGreaterThanOrEqual(2000);
  expect(result.maxRows).toBeLessThanOrEqual(60);
  expect(s.p95).toBeLessThanOrEqual(150 * MULT);
});

test("switching theme: painted within 50 ms, no row re-renders", async ({ app: page }) => {
  await expect(rows(page).first()).toBeVisible();
  const before = await renders(page, "ThreadRow");
  expect(before).toBeGreaterThan(0); // the probe is compiled into this build
  const samples = await page.evaluate(async () => {
    const u = (window as unknown as { __terno: { updateAppearance(p: object): Promise<unknown> } }).__terno;
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    const out: number[] = [];
    // alternate light/dark and named palettes: mode, data-theme and every color change each time
    const steps = [
      { theme: "dark", darkTheme: "dracula" },
      { theme: "light", lightTheme: "solarized-light" },
      { theme: "dark", darkTheme: "nord" },
      { theme: "light", lightTheme: "terno-light" },
    ];
    for (let i = 0; i < 32; i++) {
      const t0 = performance.now();
      const done = u.updateAppearance(steps[i % steps.length]!);
      await frame();
      await frame(); // the frame after the new colors were painted
      out.push(performance.now() - t0);
      await done;
    }
    return out;
  });
  await page.waitForTimeout(300);
  const after = await renders(page, "ThreadRow");
  const s = stat("theme switch → painted (double rAF)", 50, samples.slice(2));
  stats.push({ name: `ThreadRow renders during 32 theme switches: ${after - before}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(after - before).toBe(0);
  expect(s.p95).toBeLessThanOrEqual(50 * MULT);
});

test("resizing panes (plan 21): dragging either edge keeps frames smooth with five HTML mails open; the list and its rows never render", async ({ app: page, server }) => {
  const id = await ingestConversation(server, { subject: "Presupuesto con cinco boletines", count: 6, html: 5, now: Date.now() });
  await selectThread(page, id, 'subject:"Presupuesto con cinco boletines"');
  // then the search cleared and the conversation opened from the inbox: the list being resized is the whole, virtualized inbox
  await page.getByTestId("search-input").fill("");
  await expect(page.getByTestId("search-stats")).toBeHidden();
  await page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`).click();
  await expect(page.getByTestId("reader-subject")).toHaveText("Presupuesto con cinco boletines");
  await expect.poll(() => rows(page).count(), { message: "a full screen of rows mounted" }).toBeGreaterThanOrEqual(10);
  const reader = page.getByTestId("reader");
  await reader.getByTestId("more-messages").click();
  // every message open: the toggles that are still collapsed, from the top
  for (let i = 0; i < 6; i++) {
    const toggle = reader.getByTestId("message").nth(i).getByTestId("message-toggle");
    if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  }
  await expect(reader.locator("iframe")).toHaveCount(5);
  await page.waitForTimeout(300);
  const MOVES = 60;
  let rowRenders = 0;
  let listRenders = 0;
  for (const pane of ["sidebar", "list"] as const) {
    const box = (await page.getByTestId(`pane-handle-${pane}`).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + 400;
    const width = () => page.evaluate((p) => document.getElementById(p === "sidebar" ? "app-sidebar" : "app-list")!.getBoundingClientRect().width, pane);
    const before = await width();
    const r0 = await renders(page, "ThreadRow");
    const l0 = await renders(page, "ThreadList");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await startFrames(page);
    // out and back, 2 px a move (a hand on a trackpad), as fast as input arrives
    for (let i = 1; i <= MOVES; i++) await page.mouse.move(x + 2 * (i <= MOVES / 2 ? i : MOVES - i) + 40, y);
    const mid = await width();
    await page.mouse.up();
    // the frames go on through the release: the commit, the handles' observers, the mail frames settling
    await page.waitForTimeout(300);
    const f = await stopFrames(page);
    rowRenders += (await renders(page, "ThreadRow")) - r0;
    listRenders += (await renders(page, "ThreadList")) - l0;
    expect(Math.round(mid - before), `${pane}: the pane followed the pointer`).toBe(40);
    frameGate(`resizing the ${pane}`, f);
  }
  stats.push({ name: `resizing panes: ThreadList renders ${listRenders}, ThreadRow renders ${rowRenders} over ${2 * MOVES} moves`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(listRenders).toBe(0);
  expect(rowRenders).toBe(0);
});

test("toggling More (plan 40) with 80 more categories: what's below slides within the cap with smooth frames, no long frame, and only the six rows behind More render", async ({ app: page, server }) => {
  const db = sqlDb(server.backend.store);
  // a fresh id above the category counter: deleted ones stay retired (w02 stable action targets)
  for (let i = 0; i < 80; i++) db.run("INSERT INTO categories (id, name, color, position) VALUES ((SELECT last_id + 1 FROM category_counter WHERE id = 1), ?, 'cyan', ?)", `Long ${String(i).padStart(2, "0")}`, 100 + i);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await page.getByText("Long 79").waitFor({ state: "attached" });
  await expect(page.getByTestId("nav-more")).toHaveAttribute("aria-expanded", "false");
  const first = page.locator("[data-testid^=nav-category-]").first();
  const closed = (await first.boundingBox())!.y;
  const rowH = (await page.getByTestId("nav-more").boundingBox())!.height;
  await page.waitForTimeout(300);
  const TOGGLES = 10;
  /** Reminders, the four folders behind More (Sent is pinned, plan 173) and Put away (plan 282) */
  const MORE_ROWS = 6;
  const folders0 = await renders(page, "NavItem:folder");
  const below0 = await renders(page, "NavItem:below");
  await startFrames(page);
  const toggles: { samples: { t: number; top: number }[] }[] = [];
  for (let i = 0; i < TOGGLES; i++) {
    // the first category's top every frame from the click, for 200 ms (the slide is 100 ms at most)
    toggles.push(
      await page.evaluate(
        () =>
          new Promise<{ samples: { t: number; top: number }[] }>((resolve) => {
            const el = document.querySelector("[data-testid^=nav-category-]")!;
            const samples: { t: number; top: number }[] = [];
            const t0 = performance.now();
            const tick = (now: number) => {
              samples.push({ t: now - t0, top: el.getBoundingClientRect().top });
              if (now - t0 < 200) requestAnimationFrame(tick);
              else resolve({ samples });
            };
            document.querySelector<HTMLButtonElement>("[data-testid=nav-more]")!.click();
            requestAnimationFrame(tick);
          }),
      ),
    );
  }
  await page.waitForTimeout(200);
  const f = await stopFrames(page);
  const folderRenders = (await renders(page, "NavItem:folder")) - folders0;
  const belowRenders = (await renders(page, "NavItem:below")) - below0;
  // it slid: frames between the two ends, and every frame from the cap on (plus the frame it starts in, and one) at its end
  let between = 0;
  toggles.forEach(({ samples }, i) => {
    const to = i % 2 === 0 ? closed + MORE_ROWS * rowH : closed;
    if (samples.some((s) => s.top > closed + 1 && s.top < closed + MORE_ROWS * rowH - 1)) between++;
    for (const s of samples.filter((s) => s.t >= 100 + 34)) expect(s.top, `toggle ${i} at ${s.t.toFixed(0)} ms`).toBeCloseTo(to, 0);
  });
  stats.push({ name: `More toggles: slid through frames between in ${between}/${TOGGLES}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  stats.push({ name: `More toggles: NavItem renders per toggle, folders ${(folderRenders / TOGGLES).toFixed(1)}, rows below ${belowRenders}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  frameGate("toggling More with ~95 rows below", f);
  expect(between, "toggles that slid through frames between").toBeGreaterThanOrEqual(TOGGLES - 1);
  expect(f.loaf, "long animation frames").toBe(0);
  // the six rows behind More (Reminders, plan 87, the four folders and Put away, plan 282: their slots change); never the ~90 category and account rows below, which only slide
  expect(belowRenders).toBe(0);
  expect(folderRenders / TOGGLES).toBeLessThanOrEqual(MORE_ROWS);
});

test("opening and closing an account (plans 67, 68): smooth frames, no long frame; only its own rows render, nothing below", async ({ app: page, server }) => {
  const acme = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM accounts WHERE display_name = 'Acme Studio'")!.id;
  const row = page.getByTestId(`nav-account-${acme}`);
  // its five standard folders and its three own ones
  const OWN_ROWS = 8;
  // the first click selects it, its Inbox (a list load, gated elsewhere); from then on each click opens or closes it, and you stay
  await row.click();
  await expect(row).toHaveAttribute("aria-current", "page");
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await page.waitForTimeout(600);
  // a long frame on any toggle fails: each one is a chance, and the first of each direction is the one that mounts
  const TOGGLES = 6;
  const below0 = await renders(page, "NavItem:below");
  const folders0 = await renders(page, "NavItem:account-folder");
  await startFrames(page);
  for (let i = 0; i < TOGGLES; i++) {
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", i % 2 === 0 ? "true" : "false");
    // past the slide (it's 100 ms at most) and the closing rows' release
    await page.waitForTimeout(450);
  }
  const f = await stopFrames(page);
  const below = (await renders(page, "NavItem:below")) - below0;
  const folders = (await renders(page, "NavItem:account-folder")) - folders0;
  stats.push({ name: `account toggles: NavItem renders per toggle, account rows ${(below / TOGGLES).toFixed(1)}, its folders ${(folders / TOGGLES).toFixed(1)}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  frameGate("opening and closing an account", f);
  expect(f.loaf, "long animation frames").toBe(0);
  // the account's own row each time (open, count) and the categories never; its folders when they mount, about once each
  expect(below / TOGGLES).toBeLessThanOrEqual(2);
  expect(folders).toBeLessThanOrEqual((TOGGLES / 2) * OWN_ROWS * 2);
});

test("counts while an account with 300 folders is open (plan 68, Codex R2): an unchanged update renders nothing, a folder's change only its row", async ({ app: page, server }) => {
  const acme = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM accounts WHERE display_name = 'Acme Studio'")!.id;
  await server.backend.store.folders.replace(acme, Array.from({ length: 300 }, (_, i) => ({ key: `Label_c${i}`, path: [`Folder ${String(i).padStart(3, "0")}`], selectable: true })));
  server.backend.server.emit("folders", await server.backend.store.folders.list());
  await page.getByTestId(`nav-account-${acme}`).dblclick();
  await expect(page.locator(`[data-testid^="nav-own-${acme}-"]`)).toHaveCount(250);
  await page.waitForTimeout(300);
  const counts = await server.backend.store.threads.counts(Date.now());
  const emit = async (c: typeof counts) => {
    server.backend.server.emit("counts", c);
    await page.waitForTimeout(150);
  };
  let below0 = await renders(page, "NavItem:below");
  let folders0 = await renders(page, "NavItem:account-folder");
  await emit({ ...counts });
  await emit({ ...counts, folderUnread: { ...counts.folderUnread } });
  // the category rows re-render with any counts update (as before plan 68); the accounts and their folders don't
  const categories = await page.locator("[data-testid^=nav-category-]").count();
  expect((await renders(page, "NavItem:below")) - below0, "unchanged: account rows (beside the categories')").toBeLessThanOrEqual(2 * categories);
  expect((await renders(page, "NavItem:account-folder")) - folders0, "unchanged: folder rows").toBe(0);
  below0 = await renders(page, "NavItem:below");
  folders0 = await renders(page, "NavItem:account-folder");
  await emit({ ...counts, folderUnread: { ...counts.folderUnread, [`${acme}:Label_c7`]: 3 } });
  await expect(page.getByTestId(`nav-own-${acme}-Label_c7`).locator("[data-slot=nav-count]")).toHaveText("3");
  const folderRenders = (await renders(page, "NavItem:account-folder")) - folders0;
  stats.push({ name: `a folder's count moving: folder rows rendered ${folderRenders} of 255`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  // its own row, and the account's five standard ones beside it at most: never the 250
  expect(folderRenders).toBeLessThanOrEqual(6);
  expect((await renders(page, "NavItem:below")) - below0).toBeLessThanOrEqual(categories + 1);
});

test("dragging rows to the sidebar: starts within a frame, no row renders, two NavItems per target change", async ({ app: page, server }) => {
  const cats = sqlDb(server.backend.store).all<{ id: number }>("SELECT id FROM categories ORDER BY position LIMIT 3");
  const row = rows(page).nth(2);
  const b = (await row.boundingBox())!;
  const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const targets: { x: number; y: number }[] = [];
  for (const c of cats) {
    const t = (await page.getByTestId(`nav-category-${c.id}`).boundingBox())!;
    targets.push({ x: t.x + t.width / 2, y: t.y + t.height / 2 });
  }
  // pressing a row selects it (two rows render, as with j): select it first so the window below is the drag alone
  await row.dispatchEvent("mousedown");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(100);
  await page.evaluate(() => performance.clearMeasures());
  const rows0 = await renders(page, "ThreadRow");
  const nav0 = await renders(page, "NavItem");
  // each drag is one sample of the start; p95 of 12 is the slowest: stricter than the 30 this was, not looser
  const DRAGS = 12;
  let changes = 0;
  for (let i = 0; i < DRAGS; i++) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 3, from.y + 1);
    await page.mouse.move(from.x + 8, from.y + 2); // crosses the 4 px threshold
    for (const t of targets) {
      await page.mouse.move(t.x, t.y - 4);
      await page.mouse.move(t.x, t.y + 4); // a second move on the same target: no change
      changes++;
    }
    await page.mouse.move(from.x, from.y, { steps: 3 }); // off every target
    changes++;
    await page.keyboard.press("Escape");
    await page.mouse.up();
  }
  await page.waitForTimeout(200);
  const rowRenders = (await renders(page, "ThreadRow")) - rows0;
  const navRenders = (await renders(page, "NavItem")) - nav0;
  const m = await page.evaluate(() => {
    const d = (name: string) => performance.getEntriesByName(name).map((e) => e.duration);
    return { start: d("drag:start"), frame: d("drag:start-frame"), paint: d("drag:start-paint"), move: d("drag:move"), missed: d("drag:start-frame-missed").length };
  });
  // the display's frame interval: the paint budget is one frame (16 ms), or one frame of a slower display
  const interval = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const t: number[] = [];
        const step = (now: number) => (t.push(now), t.length < 31 ? requestAnimationFrame(step) : resolve((t[30]! - t[0]!) / 30));
        requestAnimationFrame(step);
      }),
  );
  const paintBudget = Math.round(Math.max(16, interval) * 10) / 10;
  expect(m.start).toHaveLength(DRAGS);
  expect(m.frame).toHaveLength(DRAGS);
  expect(m.paint).toHaveLength(DRAGS);
  expect(m.missed).toBe(0); // every drag's first frame already had the ghost
  const start = stat("drag: threshold move → ghost shown, targets measured", 16, m.start);
  const frame = stat("drag: threshold move → frame showing the ghost (rAF)", paintBudget, m.frame);
  const paint = stat("drag: threshold move → that frame rendered (rAF + task)", paintBudget, m.paint);
  const move = stat("drag: pointermove handler", 2, m.move);
  stats.push({ name: `ThreadRow renders during ${DRAGS} drags: ${rowRenders}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  stats.push({ name: `NavItem renders per target change: ${(navRenders / changes).toFixed(2)}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(rowRenders).toBe(0);
  expect(navRenders / changes).toBeLessThanOrEqual(2);
  expect(start.p95).toBeLessThanOrEqual(16 * MULT);
  expect(frame.p95).toBeLessThanOrEqual(paintBudget * MULT);
  expect(paint.p95).toBeLessThanOrEqual(paintBudget * MULT);
  expect(move.p95).toBeLessThanOrEqual(2 * MULT);
});

test("dropping: the dot is on the row within a frame; only the dropped row renders", async ({ app: page, server }) => {
  const viajes = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Viajes'")!.id;
  const target = (await page.getByTestId(`nav-category-${viajes}`).boundingBox())!;
  const samples: number[] = [];
  const renderCounts: number[] = [];
  for (let i = 0; i < 8; i++) {
    const row = page.locator(`[data-testid=thread-row]:not(:has([data-cat-dot="${viajes}"]))`).nth(i % 4);
    const id = (await row.getAttribute("data-thread-id"))!;
    await page.evaluate(
      ({ id, cat }) => {
        const w = window as unknown as { __drop: Promise<{ ms: number; renders: number }>; __renders?: Record<string, number> };
        const count = () => w.__renders?.ThreadRow ?? 0;
        w.__drop = new Promise((resolve) => {
          // registered before the controller's own listener (added at pointerdown), so t0 precedes the drop's work
          let t0 = 0;
          let r0 = 0;
          window.addEventListener(
            "pointerup",
            () => {
              t0 = performance.now();
              r0 = count();
            },
            { capture: true, once: true },
          );
          const list = document.querySelector("[role=listbox]")!;
          const mo = new MutationObserver(() => {
            if (t0 && list.querySelector(`[data-thread-id="${id}"] [data-cat-dot="${cat}"]`)) {
              mo.disconnect();
              resolve({ ms: performance.now() - t0, renders: count() - r0 });
            }
          });
          mo.observe(list, { childList: true, subtree: true });
        });
      },
      { id, cat: viajes },
    );
    const b = (await row.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 8, b.y + b.height / 2 + 2);
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 4 });
    await page.mouse.up();
    const r = await page.evaluate(() => (window as unknown as { __drop: Promise<{ ms: number; renders: number }> }).__drop);
    samples.push(r.ms);
    renderCounts.push(r.renders);
    // put it back for the next round (and let the snackbar go)
    await page.getByTestId("snackbar-undo").click();
    await expect(page.locator(`[data-thread-id="${id}"] [data-cat-dot="${viajes}"]`)).toHaveCount(0);
  }
  const s = stat("drop → dot on the row (DOM)", 16, samples);
  stats.push({ name: `ThreadRow renders from drop to dot (one row dragged): max ${Math.max(...renderCounts)}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(s.p95).toBeLessThanOrEqual(16 * MULT);
  // exactly the dragged row renders to show its dot
  expect(Math.max(...renderCounts)).toBe(1);
});

test("context menu: right-click → menu painted within 50 ms, no row renders", async ({ app: page }) => {
  await expect(rows(page).first()).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __menu: { t0: number; open: number[]; paint: number[]; renders: number[] }; __renders?: Record<string, number> };
    w.__menu = { t0: 0, open: [], paint: [], renders: [] };
    let r0 = 0;
    // before the menu's own handler (capture on window): t0 precedes all of its work
    window.addEventListener("contextmenu", () => ((w.__menu.t0 = performance.now()), (r0 = w.__renders?.ThreadRow ?? 0)), { capture: true });
    new MutationObserver(() => {
      const m = document.querySelector("[data-testid=thread-menu]");
      if (!m || !w.__menu.t0) return;
      const t0 = w.__menu.t0;
      w.__menu.t0 = 0;
      w.__menu.open.push(performance.now() - t0);
      // the frame that shows it: rAF runs before its paint, a message posted from there after it
      requestAnimationFrame(() => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => {
          w.__menu.paint.push(performance.now() - t0);
          w.__menu.renders.push((w.__renders?.ThreadRow ?? 0) - r0);
        };
        ch.port2.postMessage(null);
      });
    }).observe(document.body, { childList: true, subtree: true });
  });
  const N = 20;
  for (let i = 0; i < N; i++) {
    const b = (await rows(page).nth(1 + (i % 6)).boundingBox())!;
    await page.mouse.click(b.x + 100, b.y + b.height / 2, { button: "right" });
    await page.waitForFunction((n) => (window as any).__menu.paint.length >= n, i + 1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("thread-menu")).toBeHidden();
  }
  const m = await page.evaluate(() => (window as any).__menu as { open: number[]; paint: number[]; renders: number[] });
  stat("menu: right-click → menu in the DOM", 0, m.open);
  const s = stat("menu: right-click → menu painted (rAF + task)", 50, m.paint);
  stats.push({ name: `ThreadRow renders per menu open: max ${Math.max(...m.renders)}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(s.p95).toBeLessThanOrEqual(50 * MULT);
  expect(Math.max(...m.renders)).toBe(0);
});

test("selection: toggling one row renders one row; ⌘A over 500 loaded rows commits within a frame and renders only rows that changed", async ({ app: page }) => {
  await navTo(page, "all");
  await expect(page.getByTestId("list-title")).toHaveText("All Mail");
  await expect(rows(page).first()).toBeVisible();
  // load five pages (500 rows), then come back to the top
  await page.evaluate(async () => {
    const scroller = document.querySelector("[role=listbox]") as HTMLElement;
    const loaded = () => (window as unknown as { __terno: { loadedIds(): number[] } }).__terno.loadedIds().length;
    while (loaded() < 500) {
      scroller.scrollTop = scroller.scrollHeight;
      await new Promise((r) => setTimeout(r, 50));
    }
    scroller.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 100));
  });
  const loaded = await page.evaluate(() => (window as unknown as { __terno: { loadedIds(): number[] } }).__terno.loadedIds().length);
  expect(loaded).toBeGreaterThanOrEqual(500);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // x: one row changes, one row renders
  const toggles: number[] = [];
  for (let i = 0; i < 10; i++) {
    const before = await renders(page, "ThreadRow");
    await page.keyboard.press("x");
    await page.waitForTimeout(30);
    toggles.push((await renders(page, "ThreadRow")) - before);
  }
  // ⌘-click with others checked: one row
  await page.keyboard.press("x"); // 11 presses: the open row is checked
  const clicks: number[] = [];
  for (let i = 3; i < 9; i++) {
    const before = await renders(page, "ThreadRow");
    await rows(page).nth(i).click({ modifiers: ["ControlOrMeta"] });
    await page.waitForTimeout(30);
    clicks.push((await renders(page, "ThreadRow")) - before);
  }
  await page.keyboard.press("Escape");
  stats.push({ name: `ThreadRow renders per x toggle: max ${Math.max(...toggles)}, per ⌘-click: max ${Math.max(...clicks)}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: toggles.length + clicks.length });
  expect(Math.max(...toggles)).toBe(1);
  expect(Math.max(...clicks)).toBe(1);

  await page.evaluate(() => {
    const w = window as unknown as { __sel: { t0: number; commit: number[]; changed: number[]; renders: number[]; mounted: number[] }; __renders?: Record<string, number> };
    w.__sel = { t0: 0, commit: [], changed: [], renders: [], mounted: [] };
    let r0 = 0;
    let changed = 0;
    document.addEventListener("keydown", (e) => {
      if (e.key !== "a" || !(e.metaKey || e.ctrlKey)) return;
      w.__sel.t0 = performance.now();
      r0 = w.__renders?.ThreadRow ?? 0;
      changed = 0;
      requestAnimationFrame(() => {
        w.__sel.changed.push(changed);
        w.__sel.renders.push((w.__renders?.ThreadRow ?? 0) - r0);
        w.__sel.mounted.push(document.querySelectorAll("[data-testid=thread-row]").length);
      });
    }, { capture: true });
    new MutationObserver((records) => {
      const first = w.__sel.t0;
      for (const r of records) if (r.attributeName === "data-checked") changed++;
      if (first) {
        w.__sel.commit.push(performance.now() - first);
        w.__sel.t0 = 0;
      }
    }).observe(document.querySelector("[role=listbox]")!, { attributes: true, subtree: true, attributeFilter: ["data-checked"] });
  });
  const N = 20;
  for (let i = 0; i < N; i++) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.waitForFunction((n) => (window as any).__sel.renders.length >= n, i + 1);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(20);
  }
  const r = await page.evaluate(() => (window as any).__sel as { commit: number[]; changed: number[]; renders: number[]; mounted: number[] });
  const s = stat(`⌘A over ${loaded} loaded rows: keydown → committed`, 16, r.commit);
  stats.push({ name: `⌘A: ThreadRow renders ${Math.max(...r.renders)} for ${Math.max(...r.changed)} changed of ${Math.max(...r.mounted)} mounted rows`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: N });
  expect(r.commit).toHaveLength(N);
  expect(s.p95).toBeLessThanOrEqual(16 * MULT);
  // only the rows whose checked state changed render: the mounted ones (500 loaded, ~30 in the DOM)
  for (let i = 0; i < N; i++) expect(r.renders[i]).toBe(r.changed[i]);
  expect(Math.max(...r.mounted)).toBeLessThanOrEqual(60);
  // ⌘A again with everything selected changes nothing and renders nothing
  await page.keyboard.press("ControlOrMeta+a");
  await page.waitForTimeout(50);
  const before = await renders(page, "ThreadRow");
  await page.keyboard.press("ControlOrMeta+a");
  await page.waitForTimeout(50);
  expect((await renders(page, "ThreadRow")) - before).toBe(0);
});

test("printing: the print document for a 100-message conversation builds in under 30 ms", async ({ app: page }) => {
  // build straight from the sheet's builder, with realistic bodies
  await page.keyboard.press("ControlOrMeta+p");
  await expect(page.getByTestId("print-preview")).toHaveAttribute("data-ready", "true");
  await page.keyboard.press("Escape");
  const samples = await page.evaluate(() => {
    const build = (window as unknown as { __terno: { buildPrintDocument(i: unknown, o: unknown): string } }).__terno.buildPrintDocument;
    const para = "Revisamos la propuesta, los tiempos y el presupuesto de la campaña. ¿Te parece si lo cerramos esta semana? ";
    const messages = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      from: { name: "Yuki Gutiérrez", email: "yuki@acme.studio" },
      to: [{ name: "Luis Cordero", email: "luis@terno.mx" }],
      cc: i % 3 ? [] : [{ name: "Ana Ruiz", email: "ana@despacho.mx" }],
      date: Date.UTC(2026, 9, 1) + i * 3_600_000,
      // half HTML (sanitized), half plain text with a trailing quote
      bodyHtml: i % 2 ? `<div><p>${para.repeat(4)}</p><table><tr><td>Concepto</td><td>$1,200</td></tr></table><p>${para}</p><div class="gmail_quote">El lunes escribió:<blockquote>${para.repeat(3)}</blockquote></div></div>` : null,
      bodyText: `${para.repeat(5)}\n\nSaludos.\n\nEl lunes, Yuki escribió:\n> ${para}\n> ${para}`,
      attachments: i % 10 ? [] : [{ filename: "propuesta.pdf", size: 240_000 }],
      allowRemote: false,
    }));
    const out: number[] = [];
    for (let i = 0; i < 25; i++) {
      const t0 = performance.now();
      build({ subject: "Propuesta campaña", messages }, { content: "headers", quoted: i % 2 ? "hide" : "show", paper: "letter" });
      out.push(performance.now() - t0);
    }
    return out.slice(5);
  });
  const s = stat("print document: 100 messages built", 30, samples);
  expect(s.p95).toBeLessThanOrEqual(30 * MULT);
});

test("the unread filter: its button → the other list rendered within 100 ms; moving off the kept read row renders only rows on screen", async ({ app: page }) => {
  await expect(rows(page).first()).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const samples: number[] = [];
  for (let i = 0; i < 16; i++) {
    const ms = await page.evaluate(async (want) => {
      const list = document.querySelector("[data-testid=thread-list]")!;
      // [view, account, category, review, filter, query]
      const shows = () => (JSON.parse(list.getAttribute("data-results-for") ?? "[]") as unknown[])[4] === want;
      const t0 = performance.now();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: want === "unread" ? "U" : "A", code: want === "unread" ? "KeyU" : "KeyA", shiftKey: true, bubbles: true, cancelable: true }));
      await new Promise<void>((resolve) => {
        if (shows()) return resolve();
        const mo = new MutationObserver(() => {
          if (!shows()) return;
          mo.disconnect();
          resolve();
        });
        mo.observe(list, { attributes: true, attributeFilter: ["data-results-for"] });
      });
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      return performance.now() - t0;
    }, i % 2 === 0 ? "unread" : null);
    samples.push(ms);
  }
  const s = stat("unread filter: ⇧U or ⇧A → list rendered (+1 frame)", 100, samples.slice(2));
  // off again after 16 toggles; on, with the open thread read and kept: j moves off it and it leaves
  await page.keyboard.press("Shift+U");
  await expect(page.locator("[data-testid=thread-row]:not([data-unread])")).toHaveCount(1);
  const mounted = await rows(page).count();
  const before = await renders(page, "ThreadRow");
  await page.keyboard.press("j");
  await expect(page.locator("[data-testid=thread-row]:not([data-unread])")).toHaveCount(0);
  await page.waitForTimeout(200);
  const moved = (await renders(page, "ThreadRow")) - before;
  stats.push({ name: `ThreadRow renders moving off the kept row: ${moved} (rows mounted ${mounted})`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  // the rows below it slide up a place (a mounted row renders for its new place, the cursor's two for the move), nothing past the DOM window
  expect(moved).toBeLessThanOrEqual(mounted * 2);
  expect(s.p95).toBeLessThanOrEqual(100 * MULT);
});

// ── plan 16: the rich composer with a huge draft


type Probe = Record<string, number[]>;
const composerProbe = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __composer?: Probe }).__composer ?? {});
/**
 * The caret at the draft's end, in the editor's state. ⌘End moves nothing in Chromium on macOS (measured, plan 139): the
 * test depended on r leaving the caret there, and read a line that hadn't what it typed when one run's didn't.
 */
const caretAtEnd = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __terno: { setComposerCaret(i: number): boolean } }).__terno.setComposerCaret(-1));

/**
 * A reply draft with a 2 MB body on the newest conversation, then the
 * conversation opened and r: the time from the press on its row to an
 * editable editor is gated (the reader mounts the draft's editor as it shows
 * the conversation, so that is where a slow mount lands). A style read while
 * its lines weren't skipped yet held the page for 9 s here (114 s at 10 MB).
 */
async function hugeDraft(page: import("@playwright/test").Page, server: import("../../backend-dev/src/server").DevServer, body: { bodyText: string; bodyHtml?: string }) {
  const db = sqlDb(server.backend.store);
  const m = db.get<{ id: number; thread_id: number; account_id: number }>("SELECT m.id, m.thread_id, m.account_id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.in_inbox = 1 ORDER BY t.last_date DESC, m.date DESC LIMIT 1")!;
  await server.backend.store.drafts.save({ accountId: m.account_id, threadId: m.thread_id, mode: "reply", to: [{ name: "", email: "ana@example.com" }], cc: [], subject: "Re: x", inReplyToMessageId: m.id, ...body }, Date.now());
  await page.reload();
  await page.locator(".app-panes-carded[data-ready]").waitFor();
  await rows(page).first().waitFor();
  const t0 = Date.now();
  await rows(page).first().dispatchEvent("mousedown");
  await readerShown(page, 20_000);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("r");
  const editor = page.getByTestId("compose-body");
  await focusOn(page, "compose-body", 20_000);
  const openMs = Date.now() - t0;
  return { editor, openMs };
}

/** opening a conversation with a huge draft, through r, to an editable editor (~0.1–0.4 s measured) */
const HUGE_OPEN_MS = 2000;

async function typeAndMeasure(page: import("@playwright/test").Page, name: string, text: string) {
  await page.evaluate(() => {
    const w = window as unknown as { __kt: { t0: number; handled: number[]; frame: number[] }; __composer?: Probe };
    w.__kt = { t0: 0, handled: [], frame: [] };
    if (w.__composer) w.__composer.tx = [];
    document.addEventListener("keydown", (e) => {
      if (e.key.length !== 1) return;
      const t0 = performance.now();
      w.__kt.t0 = t0;
      // the editor applies the keystroke's transaction, then the next frame paints it
      const waitTx = () => {
        const tx = w.__composer?.tx ?? [];
        const done = tx.find((t) => t >= t0);
        if (done === undefined) return void setTimeout(waitTx, 0);
        w.__kt.handled.push(done - t0);
        // after the frame that shows it has painted: the rAF callback runs before its layout and paint, the task after it once they're done
        requestAnimationFrame(() => setTimeout(() => w.__kt.frame.push(performance.now() - t0), 0));
      };
      setTimeout(waitTx, 0);
    }, { capture: true });
  });
  await page.keyboard.type(text, { delay: 40 });
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => (window as unknown as { __kt: { handled: number[]; frame: number[] } }).__kt);
  expect(r.handled.length).toBeGreaterThanOrEqual(text.length - 1);
  const handled = stat(`${name}: keystroke → transaction`, HUGE_MS, r.handled);
  // rendered: the median keystroke is painted within a few frames (an autosave tick may take one frame longer)
  const frame = stat(`${name}: keystroke → next frame (p50 gated)`, 0, r.frame);
  expect(r.frame.length).toBeGreaterThanOrEqual(text.length - 1);
  expect(frame.p50).toBeLessThanOrEqual(HUGE_FRAME_MS * MULT);
  return handled;
}

/**
 * Multi-MB drafts: Chromium's own editing work for a keystroke grows with the
 * size of a contenteditable; off-screen lines skip layout (content-visibility),
 * which brought a 2 MB draft to ~7–12 ms p50 (ProseMirror's share ~1 ms). The
 * gate holds that line and catches any per-keystroke work of ours (a
 * serialization per key cost 20 ms more). One giant paragraph is laid out
 * whole on every key: measured at 250 KB.
 */
const HUGE_MS = 30;
const HUGE_FRAME_MS = 50;
const LINE = "Hola, te paso las notas de la reunión con todos los puntos que vimos hoy.";

test("a 2 MB draft of short lines: typing stays within a frame; no serialization per keystroke, one bounded one per save; the toolbar follows a selection fast", async ({ app: page, server }) => {
  const lines = Math.ceil(2_000_000 / (LINE.length + 1));
  const { editor, openMs } = await hugeDraft(page, server, { bodyText: Array.from({ length: lines }, (_, i) => `${i} ${LINE}`).join("\n") });
  expect(stat("2 MB draft (lines): open + r → editable", HUGE_OPEN_MS, [openMs]).max).toBeLessThanOrEqual(HUGE_OPEN_MS * MULT);
  await caretAtEnd(page);
  const serializeBefore = (await composerProbe(page)).serialize?.length ?? 0;
  const handled = await typeAndMeasure(page, "2 MB draft (lines)", "Gracias por todo.");
  // nothing serialized while typing quickly (the save waits for a pause, at most every 5 s)
  const during = ((await composerProbe(page)).serialize?.length ?? 0) - serializeBefore;
  expect(during).toBeLessThanOrEqual(1);
  // the autosave after the pause serializes once, within budget
  await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved", { timeout: 20_000 });
  const ser = (await composerProbe(page)).serialize!;
  const save = stat("2 MB draft (lines): autosave serialization", 150, ser.slice(-1));
  // a selection change: the toolbar's state is computed within a frame
  await page.evaluate(() => {
    const w = window as unknown as { __composer?: Probe };
    if (w.__composer) w.__composer.format = [];
  });
  // what was typed is there, at the end, and Enter starts a new line there
  await expect(editor).toHaveClass(/rt-huge/);
  expect(await editor.evaluate((el) => el.lastElementChild!.textContent)).toMatch(/Gracias por todo\.$/);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Nueva línea", { delay: 20 });
  expect(await editor.evaluate((el) => el.lastElementChild!.textContent)).toBe("Nueva línea");
  for (let i = 0; i < 10; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.waitForTimeout(200);
  // the whole draft selected (the toolbar walks the selection's marks and asks what indent could do)
  await page.keyboard.press("ControlOrMeta+a");
  await page.waitForTimeout(300);
  const format = stat("2 MB draft (lines): toolbar state per selection change (incl. select all)", 16, (await composerProbe(page)).format!);
  // a formatting command over the whole draft: indent every line, one step
  const indentMs = await page.evaluate(async () => {
    const w = window as unknown as { __composer?: Probe };
    const t0 = performance.now();
    const mac = /Mac/.test(navigator.platform);
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "]", code: "BracketRight", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const tx = (w.__composer?.tx ?? []).filter((t) => t >= t0);
    return tx.length ? performance.now() - t0 : -1;
  });
  expect(indentMs).toBeGreaterThan(0);
  // (one step, lines updated in place: ~1 s, down from ~7; ProseMirror's own per-line position lookups remain)
  const whole = stat("2 MB draft (lines): indent the whole draft → painted", 1500, [indentMs]);
  await expect.poll(() => editor.evaluate((el) => (el.lastElementChild as HTMLElement).style.marginLeft)).toBe("40px");
  expect(handled.p95).toBeLessThanOrEqual(HUGE_MS * MULT);
  expect(save.p95).toBeLessThanOrEqual(150 * MULT);
  expect(format.p95).toBeLessThanOrEqual(16 * MULT);
  expect(whole.p95).toBeLessThanOrEqual(1500 * MULT);
  await expect(editor).toBeFocused();
});

test("plan 130: a 2 MB new message: its card opens from the strip and typing stays within a frame, the foot in view", async ({ app: page, server }) => {
  const db = sqlDb(server.backend.store);
  const account = db.get<{ id: number }>("SELECT id FROM accounts ORDER BY id LIMIT 1")!.id;
  const lines = Math.ceil(2_000_000 / (LINE.length + 1));
  await server.backend.store.drafts.save({ accountId: account, threadId: null, mode: "new", to: [{ name: "", email: "ana@example.com" }], cc: [], subject: "Largo", bodyText: Array.from({ length: lines }, (_, i) => `${i} ${LINE}`).join("\n") }, Date.now());
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
  const item = page.getByTestId("strip-item").first();
  const t0 = Date.now();
  await item.dispatchEvent("click");
  const editor = page.getByTestId("compose-body");
  await editor.waitFor({ timeout: 20_000 });
  await expect(editor).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  const openMs = Date.now() - t0;
  expect(stat("2 MB new message: strip → editable", HUGE_OPEN_MS, [openMs]).max).toBeLessThanOrEqual(HUGE_OPEN_MS * MULT);
  await editor.focus();
  await caretAtEnd(page);
  const handled = await typeAndMeasure(page, "2 MB new message", "Gracias por todo.");
  expect(handled.p95).toBeLessThanOrEqual(HUGE_MS * MULT);
  await expect(page.getByTestId("compose-send")).toBeInViewport({ ratio: 1 });
  expect(await editor.evaluate((el) => el.lastElementChild!.textContent)).toMatch(/Gracias por todo\.$/);
});

test("a 2 MB draft with dense formatting (a mark on every few words, lists): typing stays within a frame", async ({ app: page, server }) => {
  const words = LINE.split(" ");
  const line = (i: number) => words.map((w, j) => ((i + j) % 3 === 0 ? `<b>${w}</b>` : (i + j) % 5 === 0 ? `<span style="color:#b3261e">${w}</span>` : w)).join(" ");
  const blocks: string[] = [];
  let size = 0;
  for (let i = 0; size < 2_000_000; i++) {
    const b = i % 10 === 0 ? `<ul style="margin:0 0 0 24px;padding:0"><li>${line(i)}</li><li>${line(i + 1)}</li></ul>` : `<div>${line(i)}</div>`;
    blocks.push(b);
    size += b.length;
  }
  const { openMs } = await hugeDraft(page, server, { bodyText: "x", bodyHtml: blocks.join("") });
  expect(stat("2 MB draft (marks): open + r → editable", HUGE_OPEN_MS, [openMs]).max).toBeLessThanOrEqual(HUGE_OPEN_MS * MULT);
  await caretAtEnd(page);
  const handled = await typeAndMeasure(page, "2 MB draft (marks)", "Gracias por todo.");
  expect(await page.getByTestId("compose-body").evaluate((el) => el.lastElementChild!.textContent)).toMatch(/Gracias por todo\.$/);
  expect(handled.p95).toBeLessThanOrEqual(HUGE_MS * MULT);
});

test("a 250 KB single paragraph (a long paste without line breaks): typing in it stays within budget", async ({ app: page, server }) => {
  const { openMs } = await hugeDraft(page, server, { bodyText: `${LINE} `.repeat(Math.ceil(250_000 / (LINE.length + 1))) });
  expect(stat("250 KB paragraph: open + r → editable", HUGE_OPEN_MS, [openMs]).max).toBeLessThanOrEqual(HUGE_OPEN_MS * MULT);
  const handled = await typeAndMeasure(page, "250 KB paragraph", "Gracias.");
  expect(handled.p95).toBeLessThanOrEqual(HUGE_MS * MULT);
});

// plan 39: an autolink near the caret is reconciled on every keystroke (its line only)

/** The links in the editor whose href isn't what their text spells (autolinks only). */
const staleAutolinks = (page: import("@playwright/test").Page) =>
  page.getByTestId("compose-body").evaluate((el) => [...el.querySelectorAll("a[data-rt-auto]")].filter((a) => a.getAttribute("href") !== a.textContent).map((a) => a.textContent));

test("a 2 MB draft with an autolink on every line: typing at the end of one (the link grows each key) stays within a frame", async ({ app: page, server }) => {
  const blocks: string[] = [];
  let size = 0;
  for (let i = 0; size < 2_000_000; i++) {
    const url = `https://acme.example/notas/${i}`;
    const b = `<div>${i} ${LINE} <a href="${url}">${url}</a></div>`;
    blocks.push(b);
    size += b.length;
  }
  const { editor, openMs } = await hugeDraft(page, server, { bodyText: "x", bodyHtml: blocks.join("") });
  expect(stat("2 MB draft (autolinks): open + r → editable", HUGE_OPEN_MS, [openMs]).max).toBeLessThanOrEqual(HUGE_OPEN_MS * MULT);
  await caretAtEnd(page);
  const before = (await composerProbe(page)).links?.length ?? 0;
  const handled = await typeAndMeasure(page, "2 MB draft (autolinks): typing that extends one", "/resumen-final");
  // the last line's link took every key, and every link is what its text says
  expect(await editor.evaluate((el) => el.lastElementChild!.querySelector("a")!.getAttribute("href"))).toMatch(/\/resumen-final$/);
  expect(await staleAutolinks(page)).toEqual([]);
  // the plugin's own work per key: one line, not the draft
  const own = stat("2 MB draft (autolinks): the live-link reconciliation per key", LINKS_MS, ((await composerProbe(page)).links ?? []).slice(before));
  expect(handled.p95).toBeLessThanOrEqual(HUGE_MS * MULT);
  expect(own.p95).toBeLessThanOrEqual(LINKS_MS * MULT);
});

/** The live-link plugin's own work for a keystroke next to an autolink (its line: ~1 ms measured on 30,000 children). */
const LINKS_MS = 4;

/**
 * A paragraph of 30,000 formatted runs is the worst line there is for this:
 * ProseMirror's view walks every child of a line whenever a mark in it
 * changes (as ⌘B on one word does), ~13 ms here, and an autolink's href
 * changes with every key typed in it. The gate holds the plugin's own work
 * and what a key in the link costs over a key in plain text of that line.
 */
test("a 250 KB paragraph with a mark on every other word and an autolink at its end: the plugin's work per key stays small", async ({ app: page, server }) => {
  const words: string[] = [];
  let size = 0;
  for (let i = 0; size < 250_000; i++) {
    const w = i % 2 ? `<b>palabra${i}</b>` : `palabra${i}`;
    words.push(w);
    size += w.length + 1;
  }
  const url = "https://acme.example/propuesta";
  const { editor, openMs } = await hugeDraft(page, server, { bodyText: "x", bodyHtml: `<div>${words.join(" ")} <a href="${url}">${url}</a></div>` });
  expect(stat("250 KB dense paragraph: open + r → editable", HUGE_OPEN_MS, [openMs]).max).toBeLessThanOrEqual(HUGE_OPEN_MS * MULT);
  // plain text first, in the middle of the line, far from the link; then the end of the link (a DOM caret the editor reads)
  const caret = (where: "middle" | "end") =>
    editor.evaluate((el, where) => {
      const p = el.firstElementChild!;
      const node = where === "end" ? p.lastChild!.firstChild! : p.childNodes[Math.floor(p.childNodes.length / 2)]!;
      const text = node.nodeType === 3 ? (node as Text) : (node.firstChild as Text);
      getSelection()!.collapse(text, where === "end" ? text.data.length : 0);
    }, where);
  await caret("middle");
  await page.waitForTimeout(50);
  const plain = await typeAndMeasure(page, "250 KB dense paragraph: typing plain text in it", "Hola ");
  await caret("end");
  await page.waitForTimeout(50);
  const before = (await composerProbe(page)).links?.length ?? 0;
  const inLink = await typeAndMeasure(page, "250 KB dense paragraph: typing that extends its autolink", "/version-dos");
  expect(await editor.evaluate((el) => el.querySelector("a[data-rt-auto]")!.getAttribute("href"))).toBe(`${url}/version-dos`);
  const own = stat("250 KB dense paragraph: the live-link reconciliation per key", LINKS_MS, ((await composerProbe(page)).links ?? []).slice(before));
  expect(own.p95).toBeLessThanOrEqual(LINKS_MS * MULT);
  // ProseMirror's redraw of the line for the changed mark included: within a frame and a half of a plain key, the
  // median and the tail (an absolute HUGE_MS would gate ProseMirror's own plain keys in this line, ~25–35 ms p95 measured)
  expect(inLink.p50).toBeLessThanOrEqual(plain.p50 + 25 * MULT);
  expect(inLink.p95).toBeLessThanOrEqual(plain.p95 + 25 * MULT);
});

// ───────────────────────────── plan 24: the List layout ─────────────────────────────

interface PageCycles {
  open: number[];
  back: number[];
  /** the listbox element after every Back is the one there before the first open */
  sameList: boolean;
  /** scrollTop after every Back equals the one before */
  sameScroll: boolean;
  /** the mounted rows after every Back are the set before */
  sameRows: boolean;
  maxRows: number;
  rowRenders: number;
  listRenders: number;
}

/**
 * Opens the cursor's conversation (Enter) and goes back (Esc) `n` times,
 * deep in a long list: keydown → the first frame showing the page or the
 * list, and what changed in the list across each round trip.
 */
async function pageCycles(page: import("@playwright/test").Page, n: number): Promise<PageCycles> {
  const before = { rows: await renders(page, "ThreadRow"), list: await renders(page, "ThreadList") };
  const r = await page.evaluate(async (count) => {
    const lb = () => document.querySelector("[data-testid=thread-list] [role=listbox]") as HTMLElement;
    const first = lb();
    const top = first.scrollTop;
    const ids = () => [...document.querySelectorAll("[data-testid=thread-row]")].map((e) => e.getAttribute("data-thread-id")).sort().join();
    const rows0 = ids();
    const out = { open: [] as number[], back: [] as number[], sameList: true, sameScroll: true, sameRows: true, maxRows: 0 };
    const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    const frame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 120 && !ok(); i++) await frame();
    };
    for (let i = 0; i < count; i++) {
      let t0 = performance.now();
      press("Enter");
      // the conversation itself on screen (its subject: the detail, warmed by deepInList's open), not just the page around it
      await until(() => !!document.querySelector("[data-testid=list-page] [data-testid=reader-subject]"));
      await frame();
      out.open.push(performance.now() - t0);
      // under the dwell that marks it read (450 ms): the round trip is the page alone
      await new Promise((res) => setTimeout(res, 60));
      t0 = performance.now();
      press("Escape");
      await until(() => !document.querySelector("[data-testid=list-page]"));
      await frame();
      out.back.push(performance.now() - t0);
      out.sameList &&= lb() === first;
      out.sameScroll &&= lb().scrollTop === top;
      out.sameRows &&= ids() === rows0;
      out.maxRows = Math.max(out.maxRows, document.querySelectorAll("[data-testid=thread-row]").length);
      await new Promise((res) => setTimeout(res, 40));
    }
    return out;
  }, n);
  return { ...r, rowRenders: (await renders(page, "ThreadRow")) - before.rows, listRenders: (await renders(page, "ThreadList")) - before.list };
}

/**
 * Plan 590: opening one narrows the list and closing it gives the width back; its rows are one line at every width, so CSS
 * alone fits them and none renders. Measured 4 and 0 a round trip.
 */
const TRIP = { list: 5, rows: 2 };

/** The gate's verdict on a run of round trips (the twin below must fail it). */
function pageCyclesPass(c: PageCycles, n: number): boolean {
  return c.sameList && c.sameScroll && c.sameRows && c.listRenders <= TRIP.list * n && c.rowRenders <= TRIP.rows * n && c.maxRows <= 80;
}

/** List, the All Mail list loaded 1,500 rows deep, the cursor on a row in view. */
async function deepInList(page: import("@playwright/test").Page, server: import("../../backend-dev/src/server").DevServer, design: (typeof DESIGNS)[number]) {
  await server.backend.server.invoke("settings.update", { layout: "list", density: "comfortable" }, { clientId: "setup", origin: "dev" as const });
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await navTo(page, "all");
  await expect(page.getByTestId("list-title")).toHaveText("All Mail");
  await expect(rows(page).first()).toHaveAttribute("data-wide", "true");
  const h = design.rows.wide;
  await page.evaluate(async (target) => {
    const el = document.querySelector("[data-testid=thread-list] [role=listbox]") as HTMLElement;
    for (let i = 0; i < 400 && el.scrollTop < target; i++) {
      el.scrollTop = Math.min(target, el.scrollHeight);
      await new Promise((r) => setTimeout(r, 25));
    }
  }, 1500 * h);
  // a row in view becomes the cursor (a click there opens it, which loads its conversation into the cache; Esc comes back)
  const box = (await page.locator("[data-testid=thread-list] [role=listbox]").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 3.5 * h);
  await expect(page.getByTestId("list-page").getByTestId("reader-subject")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("list-page")).toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(300);
}

/**
 * List's rows, measured the same way at 1400 × 900, as rows mounted / px / nodes in all of them:
 *
 *              wide (comfortable)  compact
 *   macos      29 / 44 / 375       31 / 40 / 399
 *   graphite   29 / 44 / 375       31 / 40 / 399
 *   luma       27 / 48 / 431       29 / 44 / 462
 *   atelier    26 / 52 / 413       29 / 44 / 462
 *   lumen      25 / 56 / 398       28 / 48 / 446
 *
 * The round trips and the page run where the wide row is shortest with the most mounted (macOS); what they gate is the list
 * staying put, in no design's hands, and their frames measured 25 to 27 ms in all five against a budget of 50 (list-layout.spec
 * holds height, scroll and focus through a round trip per design). The fling also runs on the tallest and fewest with the
 * largest avatar (Lumen) and on the most DOM there is (Atelier compact).
 */
for (const id of ["macos"] as const) {
  test.describe(`List layout (${id})`, () => {
    const design = designOf(id);
    test.use({ design: id, viewport: { width: 1400, height: 900 } });

    test(`1,500 rows deep (${id}): opening and closing a conversation each within a frame, the list never remounts and comes back where it was, its rows rendering for their change of shape alone; holding j with it open keeps frames smooth, one history write per 300 ms; scrolling 1,000 one-line rows keeps frames smooth, the DOM bounded; a remounted list fails the round trip's gate`, async ({ app: page, server }) => {
      test.setTimeout(90_000);
      await deepInList(page, server, design);
      await scenario("opening and closing a conversation", async () => {
        // p95 of 10 is the slowest of them: stricter than the 20 this was (its second slowest), not looser
        const N = 10;
        const c = await pageCycles(page, N);
        const open = stat(`List (${id}): Enter → first frame with the conversation`, 50, c.open);
        const back = stat(`List (${id}): Esc → first frame with the list`, 50, c.back);
        stats.push({ name: `List (${id}): ${N} round trips, ThreadList renders ${c.listRenders}, ThreadRow renders ${c.rowRenders}, max rows ${c.maxRows}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: N });
        expect(c.sameList, "the listbox is the same element after Back (never remounted)").toBe(true);
        expect(c.sameScroll, "scrollTop unchanged after Back").toBe(true);
        expect(c.sameRows, "the same rows mounted after Back").toBe(true);
        expect(c.maxRows).toBeLessThanOrEqual(80);
        expect(c.listRenders).toBeLessThanOrEqual(TRIP.list * N);
        expect(c.rowRenders).toBeLessThanOrEqual(TRIP.rows * N);
        expect(pageCyclesPass(c, N)).toBe(true);
        expect(open.p95).toBeLessThanOrEqual(50 * MULT);
        expect(back.p95).toBeLessThanOrEqual(50 * MULT);
      });
      // plan 590: each frame of it lays out a list getting narrower and the page beside it
      await scenario("a click's page sliding in", async () => {
        await startFrames(page);
        for (let i = 0; i < 4; i++) {
          await rows(page).nth(12 + i).click();
          await expect(page.getByTestId("list-page")).toBeVisible();
          await page.waitForTimeout(350);
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("list-page")).toHaveCount(0);
          await page.waitForTimeout(100);
        }
        frameGate(`List, a page sliding in (${id})`, await stopFrames(page));
      });
      await scenario("holding j with a conversation open", async () => {
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("list-page")).toBeVisible();
        await page.evaluate(() => {
          const w = window as unknown as { __hist: number[] };
          w.__hist = [];
          for (const k of ["pushState", "replaceState"] as const) {
            const orig = history[k].bind(history);
            history[k] = (...a: Parameters<History["pushState"]>) => (w.__hist.push(performance.now()), orig(...a));
          }
        });
        await startFrames(page);
        const t0 = Date.now();
        for (let i = 0; i < 45; i++) {
          await page.keyboard.press("j");
          await page.waitForTimeout(33);
        }
        const held = Date.now() - t0;
        await page.waitForTimeout(400);
        const f = await stopFrames(page);
        const writes = await page.evaluate(() => (window as unknown as { __hist: number[] }).__hist);
        stats.push({ name: `List (${id}): history writes while holding j for ${held} ms: ${writes.length}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
        expect(writes.length).toBeLessThanOrEqual(Math.ceil((held + 400) / 300));
        for (let i = 1; i < writes.length; i++) expect(writes[i]! - writes[i - 1]!).toBeGreaterThanOrEqual(290);
        frameGate(`List holding j with one open (${id})`, f);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("list-page")).toHaveCount(0);
      });
      await scenario("scrolling on, 1,000 more one-line rows", async () => {
        await startFrames(page);
        const r = await fling(page, design.rows.wide);
        const f = await stopFrames(page);
        stats.push({ name: `List scroll 1,000 (${id}, comfortable): ${Math.round(r.ms)} ms, max DOM rows ${r.maxRows}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
        expect(r.maxRows).toBeLessThanOrEqual(80);
        frameGate(`List continuous scroll (${id}, comfortable)`, f);
      });
      // and the same round trips with the list keyed by page must fail the gate: what shows this one can
      await page.evaluate(() => ((window as unknown as { __terno: { regressions: { remountList?: boolean } } }).__terno.regressions.remountList = true));
      const broken = await pageCycles(page, 5);
      stats.push({ name: `List (${id}) injected remount: sameList ${broken.sameList}, sameScroll ${broken.sameScroll}, ThreadList renders ${broken.listRenders}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 5 });
      expect(broken.sameList).toBe(false);
      expect(pageCyclesPass(broken, 5)).toBe(false);
    });
  });
}

for (const { design: id, density } of [{ design: "lumen", density: "comfortable" }, { design: "atelier", density: "compact" }] as const) {
  test.describe(`List layout (${id}, ${density})`, () => {
    const design = designOf(id);
    test.use({ design: id, viewport: { width: 1400, height: 900 } });
    test(`continuous scrolling across 1,000 rows in List (${id}, ${density}): frames stay smooth, the DOM stays bounded`, async ({ app: page, server }) => {
      await server.backend.server.invoke("settings.update", { layout: "list", density }, { clientId: "setup", origin: "dev" as const });
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await navTo(page, "all");
      await expect(page.getByTestId("list-title")).toHaveText("All Mail");
      const rowH = density === "compact" ? design.rows.compact : design.rows.wide;
      await expect(rows(page).first()).toHaveCSS("height", `${rowH}px`);
      await startFrames(page);
      const r = await fling(page, rowH);
      const f = await stopFrames(page);
      stats.push({ name: `List scroll 1,000 (${id}, ${density}): ${Math.round(r.ms)} ms, max DOM rows ${r.maxRows}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
      expect(r.maxRows).toBeLessThanOrEqual(80);
      frameGate(`List continuous scroll (${id}, ${density})`, f);
    });
  });
}

test.describe("List layout: dragging onto the sidebar", () => {
  test.use({ design: "macos", layout: "list" });
  test("dragging rows over the sidebar's categories: no row renders, at most four target items per target change", async ({ app: page, server }) => {
    const cats = sqlDb(server.backend.store).all<{ id: number }>("SELECT id FROM categories ORDER BY position");
    const row = rows(page).nth(2);
    const b = (await row.boundingBox())!;
    const from = { x: b.x + 60, y: b.y + b.height / 2 };
    const targets: { x: number; y: number }[] = [];
    for (const c of cats) {
      const t = await page.getByTestId(`nav-category-${c.id}`).boundingBox();
      if (t) targets.push({ x: t.x + t.width / 2, y: t.y + t.height / 2 });
    }
    // a press moves the cursor (two rows render, as with j): press it first so the window below is the drag alone
    await row.dispatchEvent("mousedown");
    await expect(row).toHaveAttribute("data-cursor", "true");
    await page.waitForTimeout(100);
    const rows0 = await renders(page, "ThreadRow");
    const items0 = await renders(page, "NavItem");
    const DRAGS = 3;
    let changes = 0;
    for (let i = 0; i < DRAGS; i++) {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 3, from.y + 1);
      await page.mouse.move(from.x + 8, from.y + 2);
      for (const t of targets) {
        await page.mouse.move(t.x, t.y - 3);
        await page.mouse.move(t.x, t.y + 3);
        changes++;
      }
      await page.mouse.move(from.x, from.y, { steps: 3 });
      changes++;
      await page.keyboard.press("Escape");
      await page.mouse.up();
    }
    await page.waitForTimeout(200);
    const rowRenders = (await renders(page, "ThreadRow")) - rows0;
    const items = (await renders(page, "NavItem")) - items0;
    stats.push({ name: `List: ThreadRow renders during ${DRAGS} drags: ${rowRenders}; target items per change ${(items / changes).toFixed(2)}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
    expect(rowRenders).toBe(0);
    expect(items / changes).toBeLessThanOrEqual(4);
    // no drop happened, and nothing opened
    await expect(page.getByTestId("list-page")).toHaveCount(0);
  });
});

/**
 * Plan 465: the Christmas animations keep the frame rate over the 3,000-thread demo: the First snowfall (snow over the
 * whole window, the colours opening out, the tree going up), then a hover on each scene (First Snow's moon, its tree,
 * Glass Bauble's globe), each measured on its own through its return to rest. The snowfall's p95 is gated; its longest
 * frame holds the palette change itself (the whole window restyled, as any palette switch) and the view transition's
 * capture, so it's reported. The hovers are gated whole, each seen to start, and when they're over nothing is left
 * running. December comes from the date alone: Playwright's clock would drive the frames from its own timers (Codex).
 */
test("the Christmas animations keep frames smooth: the First snowfall, then a hover on each scene", async ({ app: page, server }) => {
  const ctx = { clientId: "setup", origin: "dev" as const };
  await server.backend.server.invoke("settings.update", { motionMs: 75, theme: "light" }, ctx);
  await page.addInitScript((target) => {
    const Real = Date;
    const offset = target - Real.now();
    class December extends Real {
      constructor(...a: unknown[]) {
        if (a.length) super(...(a as [number]));
        else super(Real.now() + offset);
      }
      static override now() {
        return Real.now() + offset;
      }
    }
    globalThis.Date = December as DateConstructor;
  }, new Date(2026, 11, 14, 12).getTime());
  const load = async () => {
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await rows(page).first().waitFor();
  };
  await load();
  const html = page.locator("html");
  await startFrames(page);
  await page.getByTestId("christmas-offer-try").click();
  await expect(html).toHaveAttribute("data-celebrating", "");
  await expect(html).not.toHaveAttribute("data-celebrating", { timeout: 15_000 });
  const snow = await stopFrames(page);
  const s = stat("First snowfall: frame interval", 20, snow.deltas);
  stats.push({ name: `First snowfall: long animation frames ${snow.loaf}`, budgetMs: 0, p50: 0, p95: 0, max: 0, iterations: 1 });
  expect(s.p95, "First snowfall frame p95").toBeLessThanOrEqual(20 * MULT);

  const scene = page.getByTestId("sidebar-scene");
  const moving = (selector: string) => scene.evaluate((el, sel) => [...el.querySelectorAll(sel)].filter((p) => p.getAnimations().length).length, selector);
  const still = () => expect.poll(() => scene.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  /** a hover from its start to the scene at rest again, the pointer gone */
  const hover = async (label: string, target: () => Promise<void>, started: () => Promise<void>, hold: number) => {
    await page.mouse.move(700, 400);
    await still();
    await startFrames(page);
    await target();
    await started();
    await page.waitForTimeout(hold);
    await page.mouse.move(700, 400);
    await still();
    frameGate(label, await stopFrames(page));
  };
  await hover("First Snow: moon hover", () => scene.getByTestId("scene-moon").hover(), async () => expect.poll(() => moving("[data-tilt]")).toBe(1), 700);
  await hover("First Snow: tree hover", () => scene.getByTestId("scene-tree").hover({ position: { x: 60, y: 110 } }), async () => expect(await moving("[data-ornament]")).toBe(13), 1600);

  await server.backend.server.invoke("settings.update", { lightTheme: "glass-bauble-light" }, ctx);
  await load();
  await hover("Glass Bauble: globe hover", () => scene.getByTestId("scene-tree").hover(), async () => expect(await moving("[data-flake]")).toBe(15), 2000);
});
