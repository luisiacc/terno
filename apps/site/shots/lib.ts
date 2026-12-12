/**
 * What the site's two picture scripts share (plan 97): `shots.ts` (the app without Pro) and `ai-shots.ts` (Pro's AI on
 * real models). A temp profile seeded with the showcase mailbox, a production build of the renderer served on loopback,
 * a page that reaches nothing but the two local servers, and WebP at 1× and 2× into public/shots/.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Locator, Page } from "@playwright/test";
import { startDevServer } from "@terno/backend-dev/src/server";
import { designById } from "@terno/ui/designs/index";
import { SHOWCASE_NOW, SNIPPETS, showcaseDataset } from "./showcase";
import { VIEWPORT } from "./windows";

const here = dirname(fileURLToPath(import.meta.url));
export const site = join(here, "..");
export const repo = join(site, "..", "..");
const web = join(repo, "apps", "web");
export const out = join(site, "public", "shots");
export const ctx = { clientId: "shots", origin: "dev" as const };
// the window the pictures show (a 1440 px one shrank to three quarters of itself in the hero): windows.ts
export { VIEWPORT };

export const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

/** The showcase mailbox into an empty profile, as the demo seeds it; `ai` adds what the AI pictures read. */
export async function seedProfile(dir: string, o: { ai?: boolean; unread?: number } = {}): Promise<void> {
  const server = await startDevServer({ port: 0, dataDir: dir, token: "seed", seed: false, autoSync: false, now: () => SHOWCASE_NOW });
  try {
    const { backend } = server;
    const data = showcaseDataset({ ai: o.ai, unread: o.unread });
    const seeded = await backend.store.dev.seed(data, { now: SHOWCASE_NOW, learningSignals: true });
    // as seedDemo does: demo accounts sync from nothing and need no secret
    for (const [i, id] of seeded.accountIds.entries()) {
      await backend.store.accounts.setProviderConfig(id, { demo: true, senderName: data.accounts[i]!.ownerName });
      // synced a moment ago, as a tended mailbox is: what reads its coverage (Ask's "complete since …") sees its window
      await backend.store.accounts.setSyncState(id, { lastSyncAt: SHOWCASE_NOW - 2 * 60_000 });
    }
    await backend.categorizer.rebuildNow();
    for (const s of SNIPPETS) await backend.server.invoke("snippets.save", { ...s, base: null }, ctx);
  } finally {
    await server.close();
  }
}

/** the previews `serveWeb` started and hasn't stopped, each by its own stop */
const previews = new Set<() => void>();
function interrupted() {
  for (const stop of previews) stop();
  process.exit(130);
}

/**
 * A production build of the renderer on a free loopback port. Every resource registers its disposal before it's
 * acquired (Codex review 3): `cleanup` runs them in reverse, each on its own. `probe` builds it with the test hooks
 * (VITE_RENDER_PROBE: nothing drawn changes), for a picture that needs a stand-in for the desktop app's main (plan 341).
 */
export async function serveWeb(cleanup: (() => unknown)[], o: { probe?: boolean } = {}): Promise<number> {
  execFileSync(process.execPath, [join(repo, "packages/backend/scripts/build-incoming-worker.mjs")], { stdio: "inherit" });
  const webPort = await freePort();
  const dist = `dist-shots-${webPort}`;
  cleanup.push(() => rmSync(join(web, dist), { recursive: true, force: true }));
  execFileSync("pnpm", ["vite", "build", "--outDir", dist], { cwd: web, stdio: "inherit", env: { ...process.env, ...(o.probe && { VITE_RENDER_PROBE: "1" }) } });
  // its own process group, so the cleanup stops pnpm and the vite server under it (killing pnpm alone left vite running).
  // The group is signalled only while its leader, ours, still runs: its id can't belong to anyone else then (Codex
  // review, plan 341); Ctrl-C stops it too, since a detached group isn't the terminal's
  const preview: ChildProcess = spawn("pnpm", ["vite", "preview", "--outDir", dist, "--port", String(webPort), "--strictPort", "--host", "127.0.0.1"], { cwd: web, stdio: "ignore", detached: true });
  const stop = () => {
    if (preview.pid && preview.exitCode === null && preview.signalCode === null) process.kill(-preview.pid);
  };
  // one handler stops every preview still up (a run may serve two builds: the first handler's exit left the other up,
  // Codex review)
  if (!previews.size) {
    process.once("SIGINT", interrupted);
    process.once("SIGTERM", interrupted);
  }
  previews.add(stop);
  cleanup.push(() => {
    previews.delete(stop);
    if (!previews.size) {
      process.off("SIGINT", interrupted);
      process.off("SIGTERM", interrupted);
    }
    stop();
  });
  for (let i = 0; i < 100; i++) {
    const up = await fetch(`http://127.0.0.1:${webPort}`).then((r) => r.ok, () => false);
    if (up) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  return webPort;
}

export async function dispose(cleanup: (() => unknown)[]): Promise<void> {
  for (const d of cleanup.reverse()) {
    try {
      await d();
    } catch (e) {
      console.error(e);
    }
  }
}

/** A 2× page (`scale`: another) that reaches only the web build and the backend: anything else is aborted and named in `blocked`. */
export async function fencedPage(browser: Browser, o: { webPort: number; backendUrl: string; mode: "light" | "dark"; blocked: Set<string>; viewport?: { width: number; height: number }; scale?: number }): Promise<Page> {
  const backendPort = new URL(o.backendUrl).port;
  const page = await browser.newPage({ viewport: o.viewport ?? VIEWPORT, deviceScaleFactor: o.scale ?? 2, locale: "en-US", timezoneId: "America/Los_Angeles", colorScheme: o.mode, reducedMotion: "reduce" });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === "127.0.0.1" && (url.port === String(o.webPort) || url.port === backendPort);
    if (local || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    o.blocked.add(url.origin);
    return route.abort();
  });
  return page;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The union of these elements' boxes, `pad` around, held inside the window: how a picture of one part of the app is
 * framed, from the real elements at capture time (never offsets that go stale when the app changes). `x` takes the
 * frame's sides as given (a pane's edges, no pad), `top` its top (the window's, 0); `below` extends it down. `within`
 * holds the frame on the surface the elements sit on (a pane: never the window's background around it, plan 341), its
 * padding the same on every side when the surface leaves less room on one.
 */
export async function around(targets: Locator[], o: { pad?: number; below?: number; x?: [number, number]; top?: number; within?: Box; window?: { width: number; height: number } } = {}): Promise<Box> {
  const window = o.window ?? VIEWPORT;
  const boxes = (await Promise.all(targets.map((t) => t.boundingBox()))).filter((b): b is Box => b !== null);
  if (!boxes.length) throw new Error("nothing to frame");
  const area = o.within ?? { x: 0, y: 0, width: window.width, height: window.height };
  const [minX, minY] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  const [maxX, maxY] = [Math.max(...boxes.map((b) => b.x + b.width)), Math.max(...boxes.map((b) => b.y + b.height)) + (o.below ?? 0)];
  const want = o.pad ?? 24;
  // even padding: the room the surface leaves on its tightest side, on every side
  const padX = o.within ? Math.max(0, Math.min(want, minX - area.x, area.x + area.width - maxX, minY - area.y, area.y + area.height - maxY)) : want;
  const padY = padX;
  // rounded inward, a frame on a surface never takes a sliver past its edge (Codex review)
  const left = Math.ceil(Math.max(0, area.x, o.x ? o.x[0] : minX - padX));
  const top = Math.ceil(Math.max(0, area.y, o.top ?? minY - padY));
  const right = Math.floor(Math.min(window.width, area.x + area.width, o.x ? o.x[1] : maxX + padX));
  const bottom = Math.floor(Math.min(window.height, area.y + area.height, maxY + padY));
  return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
}

/** The app at its first paint, ready: the list has rows. */
export async function openApp(page: Page, webPort: number, backendUrl: string, token: string): Promise<void> {
  await page.goto(`http://127.0.0.1:${webPort}/?backend=${encodeURIComponent(backendUrl)}&token=${token}`);
  await page.locator("[data-ready]").waitFor();
  await page.getByTestId("thread-row").first().waitFor();
  await page.waitForTimeout(500);
}

/** the design the site's pictures show the app in (plan 341, the owner: Atelier is calmer than Lumen) */
export const PICTURE_DESIGN = "atelier";

/**
 * The design and palette a picture is taken in, per mode: the shot's own when it names them, else Atelier, each design
 * in its own default palette, named outright from the design's definition (`palette` in @terno/ui's designs: Atelier's
 * is atelier-light and atelier-dark), so the picture can be checked against what the app painted (plan 341).
 */
export const pictureLook = (mode: "light" | "dark", o: { design?: string; palette?: { light?: string; dark?: string } } = {}) => {
  const design = o.design ?? PICTURE_DESIGN;
  return { design, palette: o.palette?.[mode] ?? designById(design).palette[mode] };
};

/**
 * The settings every picture is taken in: `pictureLook`'s design and palettes, and no preview lines (plan 341; Lumen
 * with the GitHub palettes before). Both slots are named outright: the shots share one page, and an earlier shot's
 * palette would otherwise stay.
 */
export const pictureSettings = (mode: "light" | "dark", o: { design?: string; palette?: { light?: string; dark?: string } } = {}) => {
  const { design } = pictureLook(mode, o);
  return { design, theme: mode, senderIcons: false, motionMs: 0, previewLines: 0, lightTheme: pictureLook("light", o).palette, darkTheme: pictureLook("dark", o).palette };
};

/** Fails the run when the app didn't paint the picture's design and palette (`<html data-design data-theme>`). */
export async function checkLook(page: Page, mode: "light" | "dark", o: { design?: string; palette?: { light?: string; dark?: string } } = {}): Promise<void> {
  const want = pictureLook(mode, o);
  const painted = await page.evaluate(() => ({ design: document.documentElement.dataset.design, palette: document.documentElement.dataset.theme }));
  if (painted.design !== want.design || painted.palette !== want.palette) throw new Error(`the app painted ${JSON.stringify(painted)}, not ${JSON.stringify(want)}`);
}

/**
 * A card the reader shows under a conversation's subject, as a picture frames it: Follow-ups' (an unanswered question,
 * plans 224, 341) or What matters' (a promise of yours, plan 341). `card` is the card's test id, `item` its line's, whose
 * `data-kind` must be `kind`.
 */
export interface HeadCard {
  card: string;
  item: string;
  kind: string;
  /** the line still open: this control inside it (a finished promise shows its outcome instead, Codex review) */
  open?: string;
  /** the card holds this line alone: no other item, no "also" line (Codex review) */
  alone?: boolean;
  /** the conversation the picture is of, by its subject (Codex review: never another promise under this one's alt) */
  subject?: string;
}
export const FOLLOWUP_CARD: HeadCard = { card: "followup-line", item: "followup-line", kind: "awaiting" };
export const PROMISE_CARD: HeadCard = { card: "thread-dated", item: "thread-dated-item", kind: "promise", open: "thread-dated-controls", alone: true };

/**
 * The reading pane's head as a picture (shots:ai on the showcase mailbox, shots:demo): the subject and the card under it,
 * with the toolbar above and the messages under it left out.
 */
export async function cardHead(page: Page, c: HeadCard = FOLLOWUP_CARD): Promise<Box> {
  const [subject, card, reader] = (await page.evaluate((ids) => ids.map((id) => document.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect().toJSON() as DOMRect), ["reader-subject", c.card, "reader"])) as [DOMRect, DOMRect, DOMRect];
  // within the reader (a narrow one leaves no room for the whole margin)
  const x = Math.max(reader.x, Math.min(subject.x, card.x) - 28);
  const width = Math.min(reader.right, Math.max(subject.right, card.right) + 28) - x;
  // never through a line of text: a design that sets the conversation's line (its account, Hide follow-ups) above the
  // subject (Atelier, plan 341) has it whole in the picture, not cut in half. Painted lines in the reader only (Codex
  // review: a hidden sticky subject isn't one), and never above the reader's top
  const { y, first } = await clearTop(page, { x, width, edge: subject.y - 12, top: reader.top });
  // the card's margin below matches the first line's above, and ends before what follows (the next message's line,
  // plan 341: a sliver of it showed at the picture's edge)
  const margin = Number.isFinite(first) ? first - y : 12;
  return { x, y, width, height: card.bottom + margin - y };
}

/**
 * A frame's top in the reading pane that cuts no line of text: from `edge`, moved above each painted line it would cut
 * (with the same 12 px margin), never above `top` (the reader's). `first`: the first line's top at or under it. The
 * cards' heads and the drafted reply's frame (plan 341, the eleventh round: its top cut the account line) share it.
 */
export async function clearTop(page: Page, o: { x: number; width: number; edge: number; top: number }): Promise<{ y: number; first: number }> {
  return page.evaluate(({ x, width, edge, top }) => {
    const lines: DOMRect[] = [];
    const walker = document.createTreeWalker(document.querySelector("[data-testid=reader]")!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top >= top && r.right > x && r.x < x + width) lines.push(r);
    }
    // the edge moves above a line it would cut, with the same margin, until it cuts none
    for (let cut = lines.find((r) => r.top < edge && r.bottom > edge); cut; cut = lines.find((r) => r.top < edge && r.bottom > edge)) edge = cut.top - 12;
    const y = Math.max(top, edge);
    return { y, first: Math.min(...lines.filter((r) => r.top >= y).map((r) => r.top)) };
  }, o);
}

/**
 * The head holds only its subject and the card, its first line of the card's kind (Follow-ups' "awaiting": never someone's
 * promise to you, which shares the card), nothing between (where a one-message conversation names its sender), and no
 * painted address.
 */
export async function safeCardHead(page: Page, box: Box, c: HeadCard = FOLLOWUP_CARD): Promise<boolean> {
  return page.evaluate(({ box, c }) => {
    const head = document.querySelector("[data-testid=reader-subject]")!;
    if (c.subject && !head.textContent?.includes(c.subject)) return false;
    const subject = head.getBoundingClientRect();
    const line = document.querySelector<HTMLElement>(`[data-testid=${c.item}]`);
    if (!line || line.dataset.kind !== c.kind) return false;
    if (c.open && !line.querySelector(`[data-testid=${c.open}]`)) return false;
    const cardEl = document.querySelector(`[data-testid=${c.card}]`)!;
    if (c.alone && (cardEl.querySelectorAll(`[data-testid=${c.item}]`).length !== 1 || cardEl.querySelector("[data-testid$=-also]"))) return false;
    const card = cardEl.getBoundingClientRect();
    if (card.top - subject.bottom > 48) return false;
    // nothing painted under the card inside the frame: no sliver of the next message's line at its edge (plan 341).
    // What paints: a background, a border, an image, or its own text; whatever it is and wherever its box starts (an
    // element begun above may paint into the band), never a bare wrapper (Codex review)
    const end = box.y + box.height;
    for (const el of document.querySelector("[data-testid=reader]")!.querySelectorAll("*")) {
      if (el.contains(cardEl) || cardEl.contains(el) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0 && r.bottom > card.bottom + 0.5 && r.top < end && r.right > box.x && r.x < box.x + box.width)) continue;
      const css = getComputedStyle(el);
      const paints =
        !/^(?:transparent|rgba\(.*,\s*0\))$/.test(css.backgroundColor) ||
        ["Top", "Bottom", "Left", "Right"].some((side) => parseFloat(css.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 && css.getPropertyValue(`border-${side.toLowerCase()}-style`) !== "none") ||
        /^(?:IMG|SVG|CANVAS|VIDEO)$/i.test(el.tagName) ||
        [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
      if (paints) return false;
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      const inside = r.width > 0 && r.right > box.x && r.x < box.x + box.width && r.bottom > box.y && r.y < box.y + box.height;
      // painted text only: a screen reader's line (sr-only, a clipped 1 px box) never shows in a picture
      const own = n.parentElement?.getBoundingClientRect();
      const painted = !!own && own.width > 1 && own.height > 1;
      if (inside && painted && /@/.test(n.textContent ?? "")) return false;
    }
    return true;
  }, { box, c });
}

export const followupHead = (page: Page) => cardHead(page, FOLLOWUP_CARD);
export const safeFollowupHead = (page: Page, box: Box) => safeCardHead(page, box, FOLLOWUP_CARD);

/**
 * Opens Follow-ups (under More when the sidebar keeps it folded, plan 282) and the first conversation whose head can be
 * pictured: an unanswered question's card (a promise of yours shows What matters' card instead), a safe head, and
 * whatever `fits` adds (the demo passes over its Spanish account). False when there's none.
 */
export async function openFollowup(page: Page, fits: (box: Box) => Promise<boolean> = async () => true): Promise<boolean> {
  if (!(await page.getByTestId("nav-followups").isVisible())) await page.getByTestId("nav-more").click();
  await page.getByTestId("nav-followups").click();
  const rows = page.getByTestId("thread-row");
  await rows.first().waitFor({ timeout: 10_000 }).catch(() => {});
  for (let i = 0, n = await rows.count(); i < n; i++) {
    // a second click on the open conversation would close it
    if ((await rows.nth(i).getAttribute("data-opened")) === null) await rows.nth(i).click();
    await page.waitForTimeout(600);
    if (!(await page.getByTestId("followup-line").first().isVisible())) continue;
    const box = await followupHead(page);
    if ((await safeFollowupHead(page, box)) && (await fits(box))) return true;
  }
  return false;
}

/** The frame of the head chosen, checked again as it is now, right before each capture (Codex review). */
export async function checkedCardHead(page: Page, c: HeadCard = FOLLOWUP_CARD): Promise<Box> {
  const box = await cardHead(page, c);
  if (!(await safeCardHead(page, box, c))) throw new Error(`the head no longer holds only its subject and its card (${c.kind}): nothing taken`);
  return box;
}
export const checkedFollowupHead = (page: Page) => checkedCardHead(page, FOLLOWUP_CARD);

/** Pictures the site no longer shows: never encoded again from an old capture. `ai-today`: the list before plan 210. */
const RETIRED = ["ai-today"];

/**
 * WebP at 2× (the capture) and 1× for every PNG in `raw`, and their 1× sizes into src/shots.json (merged with what's
 * there). `og`: the Open Graph image from the dark inbox (Midnight, the site's design, is dark).
 */
export function encode(raw: string, o: { og?: boolean; only?: readonly string[]; scale?: 2 | 3; lossless?: boolean } = {}): void {
  // plan 377: captures at 3× also give a 3× file, for 4K screens at 300 % (the manifest says so: `x3`)
  const scale = o.scale ?? 2;
  const manifest: Record<string, { width: number; height: number; x3?: true }> = {};
  // written aside and put in place together once every one is encoded: a failure between a light and a dark never
  // publishes one beside an older run's other (Codex review, plan 341)
  const staged: [string, string][] = [];
  const aside = (file: string) => {
    staged.push([`${file}.next`, file]);
    return `${file}.next`;
  };
  for (const png of execFileSync("ls", [raw], { encoding: "utf8" }).trim().split("\n").filter((f) => f.endsWith(".png"))) {
    const base = png.slice(0, -4);
    const name = base.replace(/-(light|dark)$/, "");
    // a picture the site no longer shows stays out, even with its capture still in a kept raw folder (plan 224)
    if (RETIRED.includes(name) || (o.only && !o.only.includes(name))) continue;
    const src = join(raw, png);
    const [w, h] = execFileSync("magick", ["identify", "-format", "%w %h", src], { encoding: "utf8" }).split(" ").map(Number) as [number, number];
    // a 3× capture's 2× and 1× files are exactly two thirds and a third of it, as the page's srcset says (Codex review)
    if (scale === 3 && (w % 3 || h % 3)) throw new Error(`${png} is ${w}×${h}: a 3× capture's sides divide by 3`);
    // sharp_yuv keeps colored text and hairlines from bleeding (WebP's chroma is half resolution otherwise)
    const webp = (file: string, width?: number) => {
      if (o.lossless) {
        const resize = width ? ["-filter", "Lanczos", "-resize", String(width)] : [];
        const png = execFileSync("magick", [src, ...resize, "-depth", "8", "png:-"], { maxBuffer: 32 * 1024 * 1024 });
        execFileSync("cwebp", ["-quiet", "-exact", "-z", "9", "-o", aside(join(out, file)), "--", "-"], { input: png });
        return;
      }
      execFileSync("cwebp", ["-quiet", "-q", "92", "-m", "6", "-sharp_yuv", ...(width ? ["-resize", String(width), "0"] : []), src, "-o", aside(join(out, file))]);
    };
    try {
      if (scale === 3) webp(`${base}@3x.webp`);
      webp(`${base}@2x.webp`, scale === 3 ? Math.round((w * 2) / 3) : undefined);
      webp(`${base}.webp`, Math.round(w / scale));
    } catch (error) {
      for (const [next] of staged) rmSync(next, { force: true });
      throw error;
    }
    manifest[base] = { width: Math.round(w / scale), height: Math.round(h / scale), ...(scale === 3 && { x3: true as const }) };
  }
  for (const [next, file] of staged) renameSync(next, file);
  if (o.og) {
    // the Open Graph image (1200 × 630): the window's top left, down to above the reply row (Codex review: the hero's bigger
    // window put that row on the crop's edge), its width the 1200:630 shape of that height
    const src = join(raw, "inbox-dark.png");
    const [w, h] = execFileSync("magick", ["identify", "-format", "%w %h", src], { encoding: "utf8" }).split(" ").map(Number) as [number, number];
    const cropH = Math.round(h * 0.79);
    const cropW = Math.min(w, Math.round((cropH * 1200) / 630));
    execFileSync("magick", [src, "-crop", `${cropW}x${cropH}+0+0`, "+repage", "-resize", "1200x630!", "-quality", "86", join(site, "public", "og.jpg")]);
  }
  const path = join(site, "src", "shots.json");
  let previous: Record<string, unknown> = {};
  try {
    previous = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  writeFileSync(path, `${JSON.stringify({ ...previous, ...manifest }, null, 2)}\n`);
  console.log(`wrote ${Object.keys(manifest).length} pictures to ${out}`);
}
