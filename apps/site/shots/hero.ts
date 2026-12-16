/**
 * `pnpm --filter @terno/site shots:hero` (plan 377): the site's hero, the Inbox beside “What matters”. On a transparent canvas,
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
 *
 * `--stage` (`shots:stage`, plan 479): the same two captures in the film's state (the three unread, nothing open), cut
 * into the two layers of “What matters”' stage instead: `wm-inbox`, the list pane alone with its veil, and `wm-sheet`,
 * What matters' sheet. The page lays them over each other (parts/stage.tsx).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { startDevServer } from "@terno/backend-dev/src/server";
import { type Box, checkLook, ctx, dispose, encode, fencedPage, openApp, pictureSettings, seedProfile, serveWeb, site } from "./lib";
import { renderFilm } from "./inbox-film";
import { SHOWCASE_NOW } from "./showcase";
import { STAGES } from "../src/parts/stage-geometry";

const film = process.argv.includes("--film");
const stage = process.argv.includes("--stage");
/** the film's state: the three unread and in reading order, not Priya's conversation open (the still's) */
const unopened = film || stage;
const raw = join(site, film ? ".shots-raw-film" : stage ? ".shots-raw-stage" : ".shots-raw-hero");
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
/** Leave all three unread for the film and the stage (the open one is veiled there). The still highlights Priya. */
const OPEN = unopened ? "Lisbon offsite: flights and the plan" : "Homepage concepts, round two";
/** the canvas, in CSS px (rendered at 3×) */
const CANVAS = { width: 1600, height: 1000 };

type Mode = "light" | "dark";
interface InboxGeometry {
  /** the list pane's right edge: the window is cut here (sidebar and list) */
  listRight: number;
  /** the list pane's box */
  list: Box;
  /** the list pane's painted card (header and rows), to the window's foot: the stage's Inbox layer */
  pane: Box;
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
  // the first conversation, opened as the app starts, is read before opening the next thread (opening another before its read
  // lands would leave it new: Codex review)
  await page.waitForFunction(() => [...document.querySelectorAll("*")].some((e) => e.childElementCount === 0 && e.textContent === "44 unread"), null, { timeout: 15_000 });
  const row = page.locator("[data-testid=thread-row]").filter({ has: page.getByTestId("row-subject").filter({ hasText: OPEN }) }).first();
  await row.dispatchEvent("mousedown");
  await page.getByTestId("reader-subject").filter({ hasText: OPEN }).waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await countThree(page);
  // the conversations read on the way (the first one, then the featured reader) leave 43: waited for, the count follows the reads
  const unread = page.getByText(/^\d+ unread$/).filter({ visible: true }).first();
  await page.waitForFunction(() => [...document.querySelectorAll("*")].some((e) => e.childElementCount === 0 && e.textContent === "43 unread"), null, { timeout: 15_000 }).catch(async () => {
    throw new Error(`the Inbox says “${await unread.innerText()}”, not “43 unread”`);
  });
  const list = await box(page, "[data-testid=thread-list]");
  const rows = (await page.getByTestId("thread-row").filter({ visible: true }).all()).map((r) => r.boundingBox());
  const three: Box[] = [];
  for (const t of film ? [...THREE].reverse() : THREE) {
    const item = page.locator("[data-testid=thread-row]").filter({ has: page.getByTestId("row-subject").filter({ hasText: t.subject }) }).first();
    if (unopened && (await item.getAttribute("data-unread")) !== "true") throw new Error(`Expected unread: ${t.subject}`);
    const b = await item.boundingBox();
    if (!b || b.y + b.height > INBOX_WINDOW.height) throw new Error(`“${t.subject}” isn't on the Inbox's first screen`);
    three.push(b);
  }
  const u = (await unread.boundingBox())!;
  const card = await page.getByTestId("thread-list").evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      if (!/^(?:transparent|rgba\(.*,\s*0\))$/.test(getComputedStyle(e).backgroundColor)) {
        const r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      }
    }
    throw new Error("the list has no painted card under it");
  });
  return {
    listRight: list.x + list.width,
    list,
    pane: { ...card, height: INBOX_WINDOW.height - card.y },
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
  }, film ? [...THREE].reverse() : THREE);
  await countThree(page);
  await page.waitForTimeout(300);
  const content = union([await box(page, "[data-testid=list-title]"), await box(page, "[data-testid=wm-options]"), ...(await Promise.all((await page.getByTestId("wm-item").all()).map((r) => r.boundingBox()))).filter((b): b is Box => b !== null), await box(page, "[data-testid=wm-pills]")]);
  const three: Box[] = [];
  for (let i = 0; i < THREE.length; i++) three.push(await box(page, `[data-hero="${i}"] [data-testid=${film ? "wm-item" : "wm-sentence"}]`));
  const pane = await page.getByTestId("wm-feed").evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor;
      if (!/^(?:transparent|rgba\(.*,\s*0\))$/.test(bg)) return { top: e.getBoundingClientRect().top, paper: bg };
    }
    return { top: 0, paper: "rgb(255, 255, 255)" };
  });
  return { content, paneTop: pane.top, three, paper: pane.paper };
}

const LOOK: Record<Mode, { veil: number; shadow: string; inboxShadow: string }> = {
  light: {
    veil: 0.62,
    shadow: "0 0 0 .5px rgba(0,0,0,.22),0 2px 6px rgba(28,26,23,.06),0 24px 56px -12px rgba(28,26,23,.20),0 48px 96px -24px rgba(28,26,23,.18)",
    inboxShadow: "0 0 0 .5px rgba(0,0,0,.20),0 8px 24px -10px rgba(28,26,23,.14),0 20px 44px -18px rgba(28,26,23,.12)",
  },
  dark: {
    veil: 0.66,
    shadow: "0 0 0 .5px rgba(255,255,255,.14),0 0 0 1.2px rgba(0,0,0,.55),0 24px 56px -12px rgba(0,0,0,.5),0 48px 96px -24px rgba(0,0,0,.45)",
    inboxShadow: "0 0 0 .5px rgba(255,255,255,.12),0 0 0 1.2px rgba(0,0,0,.5),0 16px 36px rgba(0,0,0,.35)",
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
  const ink = mode === "light" ? "#4a65ad" : "#6689b4";
  const threads = g.inbox.three
    .map((r) => {
      const x1 = ix + g.inbox.listRight * ki - 4;
      const y1 = iy + (r.y + r.height / 2) * ki;
      const mx = x1 + (meetX - x1) * 0.55;
      const curve = `M${n(x1)},${n(y1)} C${n(mx)},${n(y1)} ${n(mx)},${n(meetY)} ${n(meetX)},${n(meetY)}`;
      return `<path fill="none" d="${curve}" stroke="${ink}" stroke-width="2"/><circle cx="${n(x1)}" cy="${n(y1)}" r="3.5"/>`;
    })
    .join("");
  const meet = `<circle cx="${n(meetX)}" cy="${n(meetY)}" r="4"/>`;
  const lights = [0, 1, 2].map((i) => `<i style="width:${n(12 * ki)}px;height:${n(12 * ki)}px;background:${["#ff5f57", "#febc2e", "#28c840"][i]}"></i>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}html,body{background:transparent}
#canvas{position:relative;overflow:hidden;width:${CANVAS.width}px;height:${CANVAS.height}px}
.tl{position:absolute;display:flex;gap:${n(8 * ki)}px;left:${n(20 * ki)}px;top:${n(18 * ki)}px;z-index:2}.tl i{border-radius:50%;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.18)}
</style></head><body><div id="canvas">
<div style="position:absolute;left:${ix}px;top:${iy}px;width:${n(inboxW)}px;height:${n(inboxH)}px;border-radius:${n(12 * ki)}px;overflow:hidden;box-shadow:${look.inboxShadow};background:url(&quot;${files.inbox}&quot;) 0 0/${n(INBOX_WINDOW.width * ki)}px auto no-repeat"><div class="tl">${lights}</div>${veil}</div>
<div style="position:absolute;left:${n(sx)}px;top:${n(sy)}px;width:${n(sheetW)}px;height:${n(sheetH)}px;border-radius:${n(14 * ks)}px;overflow:hidden;box-shadow:${look.shadow};background:${g.wm.paper}"><div style="position:absolute;left:0;top:${n(above * ks)}px;width:100%;height:${n((c.height + 2 * P - above) * ks)}px;background:url(&quot;${files.wm}&quot;) ${n(-x0 * ks)}px ${n(-y0 * ks)}px/${n(WM_WINDOW.width * ks)}px auto no-repeat"></div></div>
<svg style="position:absolute;inset:0;z-index:20" width="${CANVAS.width}" height="${CANVAS.height}" viewBox="0 0 ${CANVAS.width} ${CANVAS.height}"><g fill="${ink}">${threads}${meet}</g></svg>
</div></body></html>`;
}

/**
 * The stage's two layers (plan 479), each a page of its own at its own size, the captures at 1:1: the Inbox's list pane
 * with its veil (as the hero's), and What matters' sheet with the hero's room around its content. Sizes are whole CSS
 * px, so a 3× render's sides divide by 3.
 */
function stageLayers(mode: Mode, files: { inbox: string; wm: string }, g: { inbox: InboxGeometry; wm: WmGeometry }): { inbox: string; sheet: string } {
  const look = LOOK[mode];
  const n = (v: number) => v.toFixed(2);
  const page = (w: number, h: number, body: string) =>
    `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0;padding:0}html,body{background:transparent}#layer{position:relative;overflow:hidden;width:${w}px;height:${h}px}</style></head><body><div id="layer">${body}</div></body></html>`;
  const p = g.inbox.pane;
  const [pw, ph] = [Math.round(p.width), Math.round(p.height)];
  const keep = g.inbox.three;
  const veils = g.inbox.rows.filter((r) => !keep.some((k) => Math.abs(k.y - r.y) < 1)).map((r) => ({ y: r.y, h: r.height }));
  veils.push({ y: g.inbox.veilTop, h: Math.min(...g.inbox.rows.map((r) => r.y)) - g.inbox.veilTop });
  const l = g.inbox.list;
  const veil = veils
    .filter((v) => v.h > 0)
    .map((v) => `<div style="position:absolute;left:${n(l.x - p.x)}px;top:${n(v.y - p.y)}px;width:${n(l.width)}px;height:${n(v.h)}px;background:${g.inbox.listPaper};opacity:${look.veil}"></div>`)
    .join("");
  const inbox = page(pw, ph, `<div style="position:absolute;inset:0;background:url(&quot;${files.inbox}&quot;) ${n(-p.x)}px ${n(-p.y)}px/${INBOX_WINDOW.width}px auto no-repeat"></div>${veil}`);
  const P = 48;
  const c = g.wm.content;
  const above = Math.max(0, P - (c.y - g.wm.paneTop));
  const [x0, y0] = [c.x - P, c.y - P + above];
  const [sw, sh] = [Math.round(c.width + 2 * P), Math.round(c.height + 2 * P)];
  const sheet = page(sw, sh, `<div style="position:absolute;inset:0;background:${g.wm.paper}"></div><div style="position:absolute;left:0;top:${above}px;width:100%;height:${sh - above}px;background:url(&quot;${files.wm}&quot;) ${n(-x0)}px ${n(-y0)}px/${WM_WINDOW.width}px auto no-repeat"></div>`);
  return { inbox, sheet };
}

/** a layer's or the picture's page rendered at 3× to a PNG, once every capture it draws has loaded */
async function render(browser: Awaited<ReturnType<typeof chromium.launch>>, html: string, size: { width: number; height: number }, png: string, selector: string, captures: number): Promise<void> {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: SCALE });
  await page.route("**/*", (route) => (/^(file|data):/.test(route.request().url()) ? route.continue() : route.abort()));
  await page.goto(pathToFileURL(html).href);
  // every capture loaded, or nothing is published: a path the CSS can't read would leave a pane blank (Codex review)
  const loaded = await page.evaluate(async (selector) => {
    const urls = [...document.querySelectorAll<HTMLElement>(`${selector} *`)].map((e) => getComputedStyle(e).backgroundImage).filter((b) => b.startsWith('url("file'));
    await Promise.all(urls.map((b) => Object.assign(new Image(), { src: b.slice(5, -2) }).decode()));
    return urls.length;
  }, selector);
  if (loaded !== captures) throw new Error(`${html} loaded ${loaded} of its ${captures} captures`);
  await page.locator(selector).screenshot({ path: png, omitBackground: true });
  await page.close();
}

async function main() {
  if (film && process.argv.includes("--render-only")) {
    await renderFilm(raw);
    return;
  }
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
        if (film) {
          writeFileSync(join(raw, mode + ".json"), JSON.stringify({ inbox: gi, wm: gw, scale: SCALE, window: INBOX_WINDOW }));
          continue;
        }
        const files = { inbox: pathToFileURL(inboxFile).href, wm: pathToFileURL(wmFile).href };
        if (stage) {
          // the three rows above the stage's foot, with room for a row's gap: the Inbox shows down to here at its scale
          const shown = (STAGES.wm.height - STAGES.wm.back.top) / STAGES.wm.back.scale - 24;
          const low = Math.max(...gi.three.map((r) => r.y + r.height - gi.pane.y));
          if (low > shown) throw new Error(`the Inbox's lowest of the three ends ${low.toFixed(0)} px down its pane; the stage shows ${shown.toFixed(0)}`);
          const layers = stageLayers(mode, files, { inbox: gi, wm: gw });
          for (const [name, html] of [["wm-inbox", layers.inbox], ["wm-sheet", layers.sheet]] as const) {
            const file = join(raw, `${name}-${mode}.html`);
            writeFileSync(file, html);
            const size = name === "wm-inbox" ? gi.pane : { width: gw.content.width + 96, height: gw.content.height + 96 };
            await render(browser, file, { width: Math.ceil(size.width), height: Math.ceil(size.height) }, join(raw, `${name}-${mode}.png`), "#layer", 1);
          }
          console.log(`✓ stage (${mode})`);
          continue;
        }
        const html = join(raw, `hero-${mode}.html`);
        writeFileSync(html, composition(mode, files, { inbox: gi, wm: gw }));
        await render(browser, html, CANVAS, join(raw, `hero-${mode}.png`), "#canvas", 2);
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
  if (film) await renderFilm(raw);
  else if (stage) encode(raw, { only: ["wm-inbox", "wm-sheet"], scale: SCALE });
  else encode(raw, { only: ["hero"], scale: SCALE });
}

await main();
