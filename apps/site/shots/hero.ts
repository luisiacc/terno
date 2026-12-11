/**
 * `pnpm --filter @terno/site shots:hero` (plan 377): the site's hero, the Inbox beside “What matters”. On warm paper,
 * the Inbox's sidebar and list (43 unread), every row veiled but the three that matter, and hairline threads from those
 * three to a sheet of What matters with its three lines. Light and dark, WebP at 1×, 2× and 3× (4K screens at 300 %).
 *
 * The real backend on a temp profile seeded with the showcase mailbox, its newest inbox conversations unread, a
 * production build of the renderer, Playwright at 3×; nothing leaves the machine (every other request is aborted). The
 * app's own `fake` AI provider (local, it reaches nothing) turns its AI places on: What matters and People in the
 * sidebar, the reader's AI buttons.
 *
 * The owner's call (2026-12-10): this picture isn't a real AI run. The fake provider finds one line, so What matters'
 * three lines (and the 3 beside it in the sidebar) are written into the page here, in the real AI's words from the
 * site's What matters picture (`shots:ai`). The AI pictures themselves stay real, nothing in them edited.
 *
 * Every position the picture needs (the list's edge, its rows, the three lines, the page's content) is read from the
 * app's elements at capture time. The picture is put together in a page of its own and rendered at 3×.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { startDevServer } from "@terno/backend-dev/src/server";
import { type Box, checkLook, ctx, dispose, encode, fencedPage, openApp, pictureSettings, seedProfile, serveWeb, site } from "./lib";
import { SHOWCASE_NOW } from "./showcase";

const raw = join(site, ".shots-raw-hero");
const SCALE = 3;
/** The Inbox's window and What matters' (narrower, so its lines sit near the sidebar) */
const INBOX_WINDOW = { width: 1440, height: 900 };
const WM_WINDOW = { width: 1100, height: 900 };
/** opening the first conversation and Priya's reads two: the Inbox says 43 */
const UNREAD = 45;
/** the three that matter: each one's conversation in the Inbox, and its line in What matters (the real AI's words) */
const THREE = [
  { subject: "Q4 roadmap draft, comments by Friday", initials: "TP", tone: "amber", line: "Comment on the Q4 roadmap draft.", when: "by tomorrow" },
  { subject: "Dinner Saturday?", initials: "MR", tone: "rose", line: "Answer Marta about dinner with Alex Saturday.", when: "by Sat" },
  { subject: "Homepage concepts, round two", initials: "PN", tone: "lime", line: "Answer Priya about wrapping the headline after “made”.", when: "since 9:06 AM" },
] as const;
/** the conversation open beside the list (one of the three, so its highlight is one of them) */
const OPEN = "Homepage concepts, round two";
/** the canvas, in CSS px (rendered at 3×) */
const CANVAS = { width: 1600, height: 1000 };

type Mode = "light" | "dark";
interface InboxGeometry {
  /** the list pane's right edge: the window is cut here (sidebar and list) */
  listRight: number;
  /** the list pane's box */
  list: Box;
  /** where the veil starts: under “43 unread” */
  veilTop: number;
  /** each visible row */
  rows: Box[];
  /** the three that matter, in THREE's order */
  three: Box[];
  listPaper: string;
}
interface WmGeometry {
  /** title, lines and pills: what the sheet holds */
  content: Box;
  /** the page's top edge (the window's background above it) */
  paneTop: number;
  /** the three lines, in THREE's order */
  three: Box[];
  paper: string;
}

/** the painted background under an element: the first box under it with a color */
const paperUnder = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor;
      if (!/^(?:transparent|rgba\(.*,\s*0\))$/.test(bg)) return bg;
    }
    return "rgb(255, 255, 255)";
  });

const box = async (page: Page, selector: string): Promise<Box> => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`nothing to measure: ${selector}`);
  return b;
};
const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
};

/** What matters' sidebar count, as the right-hand page's three (the fake provider counts its own one) */
const countThree = (page: Page) =>
  page.evaluate(() => {
    const count = document.querySelector("[data-testid=nav-today] [data-slot=nav-count]");
    if (!count) throw new Error("no What matters count in the sidebar");
    count.textContent = "3";
  });

async function inbox(page: Page): Promise<InboxGeometry> {
  // the first conversation, opened as the app starts, is read before Priya's is opened (opening another before its read
  // lands would leave it new: Codex review)
  await page.waitForFunction(() => [...document.querySelectorAll("*")].some((e) => e.childElementCount === 0 && e.textContent === "44 unread"), null, { timeout: 15_000 });
  const row = page.locator("[data-testid=thread-row]").filter({ has: page.getByTestId("row-subject").filter({ hasText: OPEN }) }).first();
  await row.dispatchEvent("mousedown");
  await page.getByTestId("reader-subject").filter({ hasText: OPEN }).waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await countThree(page);
  // the conversations read on the way (the first one, then Priya's) leave 43: waited for, the count follows the reads
  const unread = page.getByText(/^\d+ unread$/).filter({ visible: true }).first();
  await page.waitForFunction(() => [...document.querySelectorAll("*")].some((e) => e.childElementCount === 0 && e.textContent === "43 unread"), null, { timeout: 15_000 }).catch(async () => {
    throw new Error(`the Inbox says “${await unread.innerText()}”, not “43 unread”`);
  });
  const list = await box(page, "[data-testid=thread-list]");
  const rows = (await page.getByTestId("thread-row").filter({ visible: true }).all()).map((r) => r.boundingBox());
  const three: Box[] = [];
  for (const t of THREE) {
    const b = await page.locator("[data-testid=thread-row]").filter({ has: page.getByTestId("row-subject").filter({ hasText: t.subject }) }).first().boundingBox();
    if (!b || b.y + b.height > INBOX_WINDOW.height) throw new Error(`“${t.subject}” isn't on the Inbox's first screen`);
    three.push(b);
  }
  const u = (await unread.boundingBox())!;
  return {
    listRight: list.x + list.width,
    list,
    veilTop: u.y + u.height + 6,
    rows: (await Promise.all(rows)).filter((b): b is Box => b !== null),
    three,
    listPaper: await paperUnder(page, "[data-testid=thread-row]"),
  };
}

/** What matters with the three lines (see the header): the fake provider's own line, its copies, its count */
async function whatMatters(page: Page): Promise<WmGeometry> {
  await page.getByTestId("nav-today").click();
  await page.locator("[data-testid=wm-item][data-row-id^=waiting]").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(800);
  await page.evaluate((three) => {
    document.querySelector("[data-testid=today-waiting]")!.textContent = `${three.length} waiting on you.`;
    const group = document.querySelector<HTMLElement>("[data-feed-rows]")!;
    const slots = [...group.children] as HTMLElement[];
    const first = slots.find((s) => s.querySelector("[data-row-id^=waiting]"))!;
    const rest = slots.filter((s) => s !== first);
    const pitch = rest.length ? new DOMMatrix(getComputedStyle(rest[0]!).transform).m42 - new DOMMatrix(getComputedStyle(first).transform).m42 : 46;
    // a line's other waiting rows, if the provider found more, go: the page holds the three
    for (const s of rest.filter((s) => s.querySelector("[data-row-id^=waiting]"))) s.remove();
    const others = [...group.children].filter((s) => s !== first) as HTMLElement[];
    const made = three.map((t, i) => {
      const row = i ? (first.cloneNode(true) as HTMLElement) : first;
      row.style.transform = `translateY(${i * pitch}px)`;
      row.querySelector("[data-initials]")!.setAttribute("data-initials", t.initials);
      const avatar = row.querySelector("[data-testid=sender-avatar]")!;
      // its tint as the person's own (the copy carries the first line's); a copy of the list, it changes as classes go
      avatar.classList.remove(...Array.from(avatar.classList).filter((c) => c.startsWith("bg-cat-") || c.startsWith("text-cat-")));
      avatar.classList.add(`bg-cat-${t.tone}/10`, `text-cat-${t.tone}-ink`);
      row.querySelector("[data-testid=wm-sentence]")!.textContent = t.line;
      row.querySelector("[data-testid=wm-when]")!.textContent = t.when;
      row.querySelector("[data-testid=wm-item-open]")?.setAttribute("title", t.line);
      row.dataset.hero = String(i);
      return row;
    });
    for (const r of made.slice(1)) group.insertBefore(r, others[0] ?? null);
    others.forEach((r, i) => (r.style.transform = `translateY(${(three.length + i) * pitch}px)`));
    group.style.height = `${(three.length + others.length) * pitch}px`;
  }, THREE);
  await countThree(page);
  await page.waitForTimeout(300);
  const content = union([await box(page, "[data-testid=list-title]"), await box(page, "[data-testid=wm-options]"), ...(await Promise.all((await page.getByTestId("wm-item").all()).map((r) => r.boundingBox()))).filter((b): b is Box => b !== null), await box(page, "[data-testid=wm-pills]")]);
  const three: Box[] = [];
  for (let i = 0; i < THREE.length; i++) three.push(await box(page, `[data-hero="${i}"] [data-testid=wm-sentence]`));
  const pane = await page.getByTestId("wm-feed").evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor;
      if (!/^(?:transparent|rgba\(.*,\s*0\))$/.test(bg)) return { top: e.getBoundingClientRect().top, paper: bg };
    }
    return { top: 0, paper: "rgb(255, 255, 255)" };
  });
  return { content, paneTop: pane.top, three, paper: pane.paper };
}

const LOOK: Record<Mode, { paper: string; rim: string; thread: string; dot: string; veil: number; shadow: string; inboxShadow: string; grain: number }> = {
  light: {
    paper: "radial-gradient(ellipse 90% 80% at 65% 30%,#f7f4ee 0%,#f2eee6 60%,#ebe5da 100%)",
    rim: "inset 0 0 0 1px rgba(28,26,23,.10)",
    // quiet: a trail to follow, never louder than the rows it joins (the owner: "too black")
    thread: "#d3ccc0",
    dot: "#bdb4a6",
    veil: 0.62,
    shadow: "0 0 0 .5px rgba(0,0,0,.22),0 2px 6px rgba(28,26,23,.06),0 24px 56px -12px rgba(28,26,23,.20),0 48px 96px -24px rgba(28,26,23,.18)",
    inboxShadow: "0 0 0 .5px rgba(0,0,0,.20),0 8px 24px -10px rgba(28,26,23,.14),0 20px 44px -18px rgba(28,26,23,.12)",
    grain: 0.035,
  },
  dark: {
    paper: "radial-gradient(ellipse 90% 80% at 65% 30%,#1d1e22 0%,#17181b 60%,#111214 100%)",
    rim: "inset 0 0 0 1px rgba(255,255,255,.08)",
    thread: "#3e4046",
    dot: "#5d6068",
    veil: 0.66,
    shadow: "0 0 0 .5px rgba(255,255,255,.14),0 0 0 1.2px rgba(0,0,0,.55),0 24px 56px -12px rgba(0,0,0,.5),0 48px 96px -24px rgba(0,0,0,.45)",
    inboxShadow: "0 0 0 .5px rgba(255,255,255,.12),0 0 0 1.2px rgba(0,0,0,.5),0 16px 36px rgba(0,0,0,.35)",
    grain: 0.05,
  },
};

/** the picture's page: positions in the canvas's CSS px, the captures at their own scale */
function composition(mode: Mode, files: { inbox: string; wm: string }, g: { inbox: InboxGeometry; wm: WmGeometry }): string {
  const look = LOOK[mode];
  const n = (v: number) => v.toFixed(2);
  // the Inbox: sidebar and list, a little smaller than life, its top left on the canvas's margin
  const ki = 0.94;
  const [ix, iy] = [64, 52];
  const inboxW = g.inbox.listRight * ki;
  const inboxH = INBOX_WINDOW.height * ki;
  // the veil: the list under “43 unread”, minus the three rows
  const l = g.inbox.list;
  const keep = g.inbox.three;
  const veils = g.inbox.rows
    .filter((r) => !keep.some((k) => Math.abs(k.y - r.y) < 1))
    .map((r) => ({ y: r.y, h: r.height }));
  const firstRow = Math.min(...g.inbox.rows.map((r) => r.y));
  veils.push({ y: g.inbox.veilTop, h: firstRow - g.inbox.veilTop });
  const veil = veils
    .filter((v) => v.h > 0)
    .map((v) => `<div style="position:absolute;left:${n(l.x * ki)}px;top:${n(v.y * ki)}px;width:${n(l.width * ki)}px;height:${n(v.h * ki)}px;background:${g.inbox.listPaper};opacity:${look.veil}"></div>`)
    .join("");
  // the sheet: What matters' content with the same room on every side (the owner's follow-up), white added above
  // where the page's top edge is nearer than that
  const P = 48;
  const c = g.wm.content;
  const above = Math.max(0, P - (c.y - g.wm.paneTop));
  const x0 = c.x - P;
  const y0 = c.y - P + above;
  const ks = 0.98;
  const sheetW = (c.width + 2 * P) * ks;
  const sheetH = (c.height + 2 * P) * ks;
  const sx = ix + inboxW + 140;
  const sy = (CANVAS.height - sheetH) / 2;
  const at = (ax: number, ay: number) => [sx + (ax - x0) * ks, sy + (ay - y0 + above) * ks] as const;
  // the threads: from each of the three rows' right edge to one point on the sheet's edge, at the middle line
  const [, meetY] = at(0, g.wm.three[1]!.y + g.wm.three[1]!.height / 2);
  const meetX = sx - 1;
  const threads = g.inbox.three
    .map((r) => {
      const x1 = ix + g.inbox.listRight * ki - 4;
      const y1 = iy + (r.y + r.height / 2) * ki;
      const mx = x1 + (meetX - x1) * 0.55;
      return `<path d="M${n(x1)},${n(y1)} C${n(mx)},${n(y1)} ${n(mx)},${n(meetY)} ${n(meetX)},${n(meetY)}" stroke="${look.thread}" stroke-width="1.4" fill="none"/><circle cx="${n(x1)}" cy="${n(y1)}" r="3" fill="${look.dot}"/>`;
    })
    .join("");
  const meet = `<circle cx="${n(meetX)}" cy="${n(meetY)}" r="3.6" fill="${look.dot}"/>`;
  const lights = [0, 1, 2].map((i) => `<i style="width:${n(12 * ki)}px;height:${n(12 * ki)}px;background:${["#ff5f57", "#febc2e", "#28c840"][i]}"></i>`).join("");
  const grain = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}html,body{background:transparent}
#canvas{position:relative;overflow:hidden;width:${CANVAS.width}px;height:${CANVAS.height}px;border-radius:26px;background:${look.paper}}
.grain{position:absolute;inset:0;opacity:${look.grain};mix-blend-mode:${mode === "light" ? "multiply" : "screen"};background-image:${grain}}
.rim{position:absolute;inset:0;border-radius:26px;box-shadow:${look.rim};z-index:30}
.tl{position:absolute;display:flex;gap:${n(8 * ki)}px;left:${n(20 * ki)}px;top:${n(18 * ki)}px;z-index:2}.tl i{border-radius:50%;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.18)}
</style></head><body><div id="canvas"><div class="grain"></div>
<div style="position:absolute;left:${ix}px;top:${iy}px;width:${n(inboxW)}px;height:${n(inboxH)}px;border-radius:${n(12 * ki)}px;overflow:hidden;box-shadow:${look.inboxShadow};background:url(&quot;${files.inbox}&quot;) 0 0/${n(INBOX_WINDOW.width * ki)}px auto no-repeat"><div class="tl">${lights}</div>${veil}</div>
<div style="position:absolute;left:${n(sx)}px;top:${n(sy)}px;width:${n(sheetW)}px;height:${n(sheetH)}px;border-radius:${n(14 * ks)}px;overflow:hidden;box-shadow:${look.shadow};background:${g.wm.paper}"><div style="position:absolute;left:0;top:${n(above * ks)}px;width:100%;height:${n((c.height + 2 * P - above) * ks)}px;background:url(&quot;${files.wm}&quot;) ${n(-x0 * ks)}px ${n(-y0 * ks)}px/${n(WM_WINDOW.width * ks)}px auto no-repeat"></div></div>
<svg style="position:absolute;inset:0;z-index:20" width="${CANVAS.width}" height="${CANVAS.height}" viewBox="0 0 ${CANVAS.width} ${CANVAS.height}">${threads}${meet}</svg>
<div class="rim"></div></div></body></html>`;
}

async function main() {
  rmSync(raw, { recursive: true, force: true });
  const captures = join(raw, "captures");
  mkdirSync(captures, { recursive: true });
  const cleanup: (() => unknown)[] = [];
  const blocked = new Set<string>();
  try {
    const template = mkdtempSync(join(tmpdir(), "terno-shots-hero-"));
    cleanup.push(() => rmSync(template, { recursive: true, force: true }));
    await seedProfile(template, { unread: UNREAD });
    const webPort = await serveWeb(cleanup);
    const browser = await chromium.launch();
    cleanup.push(() => browser.close());
    for (const mode of ["light", "dark"] as const) {
      // a fresh copy of the profile per mode: what one does never shows in the other
      const dir = mkdtempSync(join(tmpdir(), "terno-shots-hero-"));
      let server: Awaited<ReturnType<typeof startDevServer>> | null = null;
      try {
        execFileSync("cp", ["-R", `${template}/.`, dir]);
        server = await startDevServer({ port: 0, dataDir: dir, token: "shots", autoSync: false, now: () => SHOWCASE_NOW });
        // the app's own fake provider: its AI places show, and nothing is sent anywhere
        await server.backend.server.invoke("settings.update", { ...pictureSettings(mode), ai: { provider: "fake" }, firstScreen: "inbox", keepInboxCount: true } as never, ctx);
        const take = async (window: { width: number; height: number }, file: string, then: (page: Page) => Promise<unknown>) => {
          const page = await fencedPage(browser, { webPort, backendUrl: server!.url, mode, blocked, viewport: window, scale: SCALE });
          await page.clock.setFixedTime(new Date(SHOWCASE_NOW));
          await openApp(page, webPort, server!.url, "shots");
          await checkLook(page, mode);
          // What matters' reader (the fake provider) has read the new mail: its count is in the sidebar
          await page.locator("[data-testid=nav-today] [data-slot=nav-count]").waitFor({ timeout: 60_000 });
          await page.addStyleTag({ content: "*{caret-color:transparent!important}" });
          const measured = await then(page);
          await page.mouse.move(window.width - 1, window.height - 1);
          await page.waitForTimeout(400);
          await page.screenshot({ path: file });
          await page.close();
          return measured;
        };
        const inboxFile = join(captures, `inbox-${mode}.png`);
        const wmFile = join(captures, `wm-${mode}.png`);
        const gi = (await take(INBOX_WINDOW, inboxFile, inbox)) as InboxGeometry;
        const gw = (await take(WM_WINDOW, wmFile, whatMatters)) as WmGeometry;
        const html = join(raw, `hero-${mode}.html`);
        writeFileSync(html, composition(mode, { inbox: pathToFileURL(inboxFile).href, wm: pathToFileURL(wmFile).href }, { inbox: gi, wm: gw }));
        const page = await browser.newPage({ viewport: CANVAS, deviceScaleFactor: SCALE });
        await page.route("**/*", (route) => (/^(file|data):/.test(route.request().url()) ? route.continue() : route.abort()));
        await page.goto(pathToFileURL(html).href);
        // both captures loaded, or nothing is published: a path the CSS can't read would leave a pane blank (Codex review)
        const loaded = await page.evaluate(async () => {
          const urls = [...document.querySelectorAll<HTMLElement>("#canvas *")].map((e) => getComputedStyle(e).backgroundImage).filter((b) => b.startsWith('url("file'));
          await Promise.all(urls.map((b) => Object.assign(new Image(), { src: b.slice(5, -2) }).decode()));
          return urls.length;
        });
        if (loaded !== 2) throw new Error(`the picture's page loaded ${loaded} of its 2 captures`);
        await page.locator("#canvas").screenshot({ path: join(raw, `hero-${mode}.png`), omitBackground: true });
        await page.close();
        console.log(`✓ hero (${mode})`);
      } finally {
        await server?.close().catch((e) => console.error(e));
        rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    await dispose(cleanup);
  }
  if (blocked.size) console.log(`(aborted requests to: ${[...blocked].join(", ")})`);
  encode(raw, { only: ["hero"], scale: SCALE });
}

await main();
