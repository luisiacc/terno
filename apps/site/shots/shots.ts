/**
 * `pnpm --filter @terno/site shots` (plan 97): pictures of the real app for terno.app. The real backend on a
 * temp profile seeded with the showcase mailbox, a production build of the renderer, Playwright at 2×, light and
 * dark. Nothing leaves the machine: every request that isn't to these two local servers is aborted. Writes WebP
 * (1× and 2×) into public/shots/ plus the Open Graph image; the outputs are committed, so run it only when the app
 * changes in a way the pictures should show. `--only=<name,…>` retakes a few (a section picture by its own name).
 *
 * A design that shows one part of the app (the code row, the snackbar, ⌘K) uses a section picture of it: framed at
 * capture time from the real elements' boxes (`around`), on the same page as its window, so it can't go stale when the
 * app's layout moves.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";
import { startDevServer } from "@terno/backend-dev/src/server";
import type { DesignId } from "@terno/core";
import { around, type Box, checkLook, ctx, dispose, encode, fencedPage, openApp, out, pictureSettings, seedProfile, serveWeb, site } from "./lib";
import { AGENTS_WINDOW, FILED_WINDOW, HERO_WINDOW, SHORTCUTS_WINDOW, VIEWPORT } from "./windows";
import { SHOWCASE_NOW } from "./showcase";

const raw = join(site, ".shots-raw");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");

interface Shot {
  name: string;
  design?: DesignId;
  /** a palette id for both modes, or per mode */
  palette?: { light?: string; dark?: string };
  modes?: readonly ("light" | "dark")[];
  /** what to do before the picture; returns the element to frame (the window when nothing) */
  setup?: (page: Page) => Promise<string | void>;
  viewport?: { width: number; height: number };
  /** only its section pictures: the window itself isn't one of the site's pictures */
  detailsOnly?: boolean;
  /** section pictures of this state, each framed from the elements it shows: `<name>-detail` */
  details?: Record<string, (page: Page) => Promise<Box>>;
  /** needs the renderer's test hooks (a stand-in for the desktop app's main): built and served on its own */
  probe?: boolean;
}

/** Settings, open on one tab */
async function settingsTab(page: Page, tab: string) {
  await blur(page);
  await page.keyboard.press("Meta+Comma");
  await page.getByTestId(`tab-${tab}`).click();
  await page.getByTestId(`${tab}-tab`).waitFor();
}

/** the space around a section, the same in every one */
const PAD = 16;
/** the list pane's own edges: a section of it shows the whole pane's width and nothing beside it */
async function listPane(page: Page): Promise<[number, number]> {
  const b = (await page.getByTestId("thread-list").boundingBox())!;
  return [b.x, b.x + b.width];
}
/** the list pane itself: a picture of its top starts where the pane does, never on the window's background (plan 341) */
const listBox = async (page: Page) => (await page.getByTestId("thread-list").boundingBox())!;
/**
 * The surface an element floats on (the pane under a snack): the first painted box under its middle that holds all of it,
 * so a frame around it holds on that surface and never shows the window's background past the pane's edge (plan 341).
 * Never a child or an overlay smaller than it (Codex review); none found, the frame is refused rather than guessed.
 */
async function surfaceUnder(target: Locator): Promise<Box> {
  const box = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (const under of document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)) {
      if (el.contains(under)) continue;
      const bg = getComputedStyle(under).backgroundColor;
      const b = under.getBoundingClientRect();
      const holds = b.left <= r.left && b.top <= r.top && b.right >= r.right && b.bottom >= r.bottom;
      if (holds && !/^(?:transparent|rgba\(.*,\s*0\))$/.test(bg)) return { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    return null;
  });
  if (!box) throw new Error("no surface under the element to frame it on");
  return box;
}
const rows = (page: Page, n: number) => page.getByTestId("thread-row").filter({ visible: true }).nth(n);
/** rows end where a row ends: no sliver of the next one (a row's own padding is its margin) */
const listRows = async (page: Page, first: number, last: number) => around([rows(page, first), rows(page, last)], { pad: 0, x: await listPane(page) });
/** a dialog on its own: the app's plain background behind it, not slivers of the dimmed list (the window keeps them) */
async function dialog(page: Page, target = page.getByRole("dialog"), window?: { width: number; height: number }): Promise<Box> {
  await page.addStyleTag({ content: "[data-slot=dialog-overlay]{background:var(--background)!important;backdrop-filter:none!important}" });
  return around([target], { pad: PAD, window });
}

const row = (page: Page, subject: string) => page.locator("[data-testid=thread-row]").filter({ has: page.getByTestId("row-subject").filter({ hasText: subject }) }).first();
async function open(page: Page, subject: string) {
  await row(page, subject).dispatchEvent("mousedown");
  await page.getByTestId("reader-subject").filter({ hasText: subject }).waitFor();
}
async function blur(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** a newsletter filed in Reading (l), and the offer to file everything like it opened */
async function fileSimilar(p: Page) {
  await open(p, "Issue 212: The quiet interface");
  await blur(p);
  await p.keyboard.press("l");
  await p.getByTestId("category-picker").waitFor();
  await p.getByTestId("category-picker").getByText("Reading", { exact: true }).click();
  await p.getByTestId("category-snackbar").waitFor();
  await p.getByTestId("snackbar-similar").click();
  await p.locator("[data-testid=snack-dock]").getByText(/Fieldnotes/).first().waitFor();
  await blur(p);
  await p.waitForTimeout(800);
}

const SHOTS: Shot[] = [
  {
    name: "inbox",
    // a bigger window than the others' (the owner's follow-up: "zoom out a bit … so it looks less filled"): the app reads
    // smaller in a picture the page shows at the same size, and its 2× file is 3040 px across, about 2.8 device pixels to
    // each of the page's at 1440 wide, so it stays sharp on Retina and when the browser zooms
    viewport: HERO_WINDOW,
    setup: (p) => open(p, "Homepage concepts, round two"),
  },
  {
    // the accounts in the sidebar and their conversations in one list, each row naming its account: a section picture in
    // the others' window, not the hero's bigger one (Codex review)
    name: "unified",
    detailsOnly: true,
    setup: (p) => open(p, "Homepage concepts, round two"),
    details: { unified: async (p) => around([p.getByTestId("sidebar-add-account"), rows(p, 6)], { pad: 0, x: [0, (await listPane(p))[1]], top: 0 }) },
  },
  { name: "inbox-macos", design: "macos", setup: (p) => open(p, "Homepage concepts, round two") },
  // the pictures are Atelier (plan 341), so Lumen, the app's default, has a picture of its own for the designs' range
  { name: "inbox-lumen", design: "lumen", setup: (p) => open(p, "Homepage concepts, round two") },
  { name: "inbox-atelier", design: "atelier", setup: (p) => open(p, "Homepage concepts, round two") },
  { name: "inbox-luma", design: "luma", setup: (p) => open(p, "Homepage concepts, round two") },
  { name: "inbox-graphite", design: "graphite", setup: (p) => open(p, "Homepage concepts, round two") },
  { name: "inbox-relief", design: "relief", setup: (p) => open(p, "Homepage concepts, round two") },
  // color themes, each a light and dark pair, in a design that isn't theirs: any palette works with any design
  { name: "palette-dracula", design: "macos", palette: { light: "apple-light", dark: "dracula" }, setup: (p) => open(p, "Lisbon offsite: flights and the plan") },
  { name: "palette-nord", design: "lumen", palette: { light: "terno-light", dark: "nord" }, setup: (p) => open(p, "Lisbon offsite: flights and the plan") },
  { name: "palette-solarized", design: "macos", palette: { light: "solarized-light", dark: "tokyo-night" }, setup: (p) => open(p, "Lisbon offsite: flights and the plan") },
  { name: "palette-catppuccin", design: "lumen", palette: { light: "catppuccin-latte", dark: "catppuccin-mocha" }, setup: (p) => open(p, "Lisbon offsite: flights and the plan") },
  { name: "palette-gruvbox", design: "atelier", palette: { light: "gruvbox-light", dark: "gruvbox-dark" }, setup: (p) => open(p, "Lisbon offsite: flights and the plan") },
  {
    name: "code",
    setup: async (p) => {
      await open(p, "Dinner Saturday?");
      await row(p, "Your Tandem verification code").getByTestId("row-code").waitFor();
    },
    // the code row first, under it the list it sits in
    details: { code: (p) => listRows(p, 0, 2) },
  },
  {
    name: "search",
    setup: async (p) => {
      await open(p, "Lisbon offsite: flights and the plan");
      await blur(p);
      if (!(await p.getByTestId("search-input").isVisible())) await p.keyboard.press("/");
      await p.getByTestId("search-input").pressSequentially("hopper ride", { delay: 30 });
      await p.getByTestId("search-stats").waitFor();
      await p.waitForTimeout(400);
    },
    // the field, what it found and the first results
    // two results: as tall as the filed newsletter beside it in Midnight's grid
    // (from the list's title: a design that keeps the field open, as Atelier does, has no search button)
    details: { search: async (p) => around([p.getByTestId("list-title").first(), rows(p, 1)], { pad: 0, x: await listPane(p), top: (await listBox(p)).y }) },
  },
  {
    // plan 341, the twelfth round: search across accounts, as the calm page says it (a word several accounts' mail holds,
    // three results); Midnight keeps "search", the same sender's rides
    name: "find",
    detailsOnly: true,
    setup: async (p) => {
      await open(p, "Lisbon offsite: flights and the plan");
      await blur(p);
      if (!(await p.getByTestId("search-input").isVisible())) await p.keyboard.press("/");
      await p.getByTestId("search-input").pressSequentially("payment", { delay: 30 });
      await p.getByTestId("search-stats").waitFor();
      await p.waitForTimeout(400);
    },
    details: { find: async (p) => around([p.getByTestId("list-title").first(), rows(p, 2)], { pad: 0, x: await listPane(p), top: (await listBox(p)).y }) },
  },
  {
    name: "palette",
    setup: async (p) => {
      await open(p, "Last chance: 30% off all outerwear");
      await blur(p);
      await p.keyboard.press("Meta+k");
      await p.getByTestId("palette-input").waitFor();
      await p.getByTestId("palette-input").pressSequentially("arch", { delay: 40 });
      await p.waitForTimeout(300);
    },
    details: { palette: (p) => dialog(p) },
  },
  {
    name: "snippets",
    setup: async (p) => {
      await open(p, "Homepage concepts, round two");
      await blur(p);
      await p.keyboard.press("r");
      await p.getByTestId("compose-body").waitFor();
      await p.keyboard.press("Meta+;");
      await p.getByTestId("palette-input").waitFor();
      await p.waitForTimeout(300);
    },
    details: { snippets: (p) => dialog(p) },
  },
  {
    name: "archive-similar",
    setup: async (p) => {
      await open(p, "Last chance: 30% off all outerwear");
      await blur(p);
      await p.keyboard.press("e");
      // plan 158: a success is one line, and what could follow opens on Similar…
      await p.getByTestId("snackbar-similar").click();
      await p.locator("[data-testid=snack-dock]").getByText(/Outfitter/).first().waitFor();
      await p.waitForTimeout(600);
    },
    details: { archive: async (p) => around([p.getByTestId("snack")], { pad: PAD, within: await surfaceUnder(p.getByTestId("snack")) }) },
  },
  { name: "file-similar", setup: fileSimilar, details: { triage: (p) => around([p.getByTestId("snack")], { pad: PAD }) } },
  {
    // the filed newsletter and what Terno offers under it, in one picture (Midnight's, as tall as search beside it): a
    // shorter window brings the snackbar up to the message (in the full one, the empty pane between is most of the frame)
    name: "file-similar-short",
    detailsOnly: true,
    viewport: FILED_WINDOW,
    setup: fileSimilar,
    details: {
      filed: async (p) => {
        const box = await around([p.getByTestId("reader-subject"), p.getByTestId("snack")], { pad: PAD + 8, window: FILED_WINDOW });
        // closer above the title: the toolbar's buttons end just over it
        return { ...box, y: box.y + 10, height: box.height - 10 };
      },
    },
  },
  {
    // plan 341: your mail stays on your computer, as Settings → Storage says it: what Terno keeps on this Mac, by mailbox
    name: "storage",
    detailsOnly: true,
    setup: async (p) => {
      await settingsTab(p, "storage");
      await p.locator("[data-testid=storage-buckets] [data-testid^=storage-bucket-]").first().waitFor();
      await p.waitForFunction(() => !document.querySelector("[data-testid=storage-tab] [data-slot=skeleton]"));
      await p.waitForTimeout(300);
    },
    // what Terno keeps on this Mac, its size and the bar under it, on Storage's own pane: below its title (from inside the
    // header's empty foot, its last 4 px), never the dialog's rounded corner nor the rows under it (they list the
    // showcase's empty Spam and Trash); even all round
    details: {
      storage: async (p) => {
        const [pane, header] = await p.getByTestId("settings-header").evaluate((el) => [el.parentElement!.getBoundingClientRect().toJSON() as Box, el.getBoundingClientRect().toJSON() as Box]);
        const top = header.y + header.height - 4;
        return around([p.getByTestId("storage-usage-summary")], { pad: 24, within: { x: pane.x, y: top, width: pane.width, height: pane.y + pane.height - top } });
      },
    },
  },
  {
    // plan 341: Settings → Agents, each agent app one click away. The rows need the desktop app's main, so the page gets
    // the stand-in the plan 330 e2e drives (a render-probe build): the eleventh round shows one connected, as after a
    // click on Add (Claude Code set up, its skill current), the other two found and not set up
    name: "agents",
    detailsOnly: true,
    probe: true,
    viewport: AGENTS_WINDOW,
    setup: async (p) => {
      // a script, not a function: the runner's name helper (__name) isn't in the page
      await p.evaluate(`window.__terno.agentAppsBridge({
        read: async (id) => ({ can: true, seq: 0, app: id === "claude-code" ? { id, status: "set-up", skill: "current" } : { id, status: "absent" } }),
        add: async () => null,
        remove: async () => null,
        addSkill: async () => null,
        onChanged: () => () => {},
      })`);
      await settingsTab(p, "agents");
      for (const id of ["claude-code", "codex", "claude-desktop"]) await p.getByTestId(`agent-app-${id}`).waitFor();
      await p.waitForTimeout(300);
    },
    // what agents may do (Allow agents, Read only) and the three apps, on the tab's own pane: from a little over its
    // first title, its cards' width, down to the last app's end (never the copy block under them, "Other apps")
    details: {
      agents: async (p) => {
        const rows = ["claude-code", "codex", "claude-desktop"].map((id) => p.getByTestId(`agent-app-${id}`));
        const card = await rows[0]!.evaluate((el) => el.parentElement!.getBoundingClientRect().toJSON() as Box);
        const tab = (await p.getByTestId("agents-tab").boundingBox())!;
        const last = (await rows[2]!.boundingBox())!;
        const y = Math.ceil(tab.y - 8);
        return { x: Math.ceil(card.x), y, width: Math.floor(card.width), height: Math.floor(last.y + last.height - y) };
      },
    },
  },
  {
    name: "shortcuts",
    viewport: SHORTCUTS_WINDOW,
    setup: async (p) => {
      await blur(p);
      await p.keyboard.press("?");
      await p.getByTestId("shortcuts-dialog").waitFor();
      await p.waitForTimeout(300);
    },
    details: { shortcuts: (p) => dialog(p, p.getByTestId("shortcuts-dialog"), SHORTCUTS_WINDOW) },
  },
];

/** every picture a shot writes: its window (unless it's only sections) and its sections */
const picturesOf = (shot: Shot) => [...(shot.detailsOnly ? [] : [shot.name]), ...Object.keys(shot.details ?? {}).map((d) => `${d}-detail`)];

async function main() {
  // a name that isn't a picture fails before anything is built or seeded, rather than "succeeding" with none (Codex review)
  const unknown = only?.filter((n) => !SHOTS.some((s) => picturesOf(s).includes(n)));
  if (unknown?.length) throw new Error(`--only: no picture named ${unknown.join(", ")} (pictures: ${SHOTS.flatMap(picturesOf).join(", ")})`);
  rmSync(raw, { recursive: true, force: true });
  mkdirSync(raw, { recursive: true });
  mkdirSync(out, { recursive: true });
  const cleanup: (() => unknown)[] = [];
  const blocked = new Set<string>();
  try {
    const template = mkdtempSync(join(tmpdir(), "terno-shots-template-"));
    cleanup.push(() => rmSync(template, { recursive: true, force: true }));
    await seedProfile(template);
    const wanted = (name: string) => !only || only.includes(name);
    const wantedShots = SHOTS.filter((s) => picturesOf(s).some(wanted));
    // the plain build for every picture; a render-probe build, apart, only for those that need it
    const webPort = wantedShots.some((s) => !s.probe) ? await serveWeb(cleanup) : 0;
    const probePort = wantedShots.some((s) => s.probe) ? await serveWeb(cleanup, { probe: true }) : 0;
    const browser = await chromium.launch();
    cleanup.push(() => browser.close());
    for (const shot of wantedShots) {
      const port = shot.probe ? probePort : webPort;
      for (const mode of shot.modes ?? (["light", "dark"] as const)) {
        // a fresh copy of the profile per picture: actions in one never show in the next
        const dir = mkdtempSync(join(tmpdir(), "terno-shots-"));
        let server: Awaited<ReturnType<typeof startDevServer>> | null = null;
        try {
          execFileSync("cp", ["-R", `${template}/.`, dir]);
          server = await startDevServer({ port: 0, dataDir: dir, token: "shots", autoSync: false, now: () => SHOWCASE_NOW });
          await server.backend.server.invoke("settings.update", pictureSettings(mode, shot) as never, ctx);
          const page = await fencedPage(browser, { webPort: port, backendUrl: server.url, mode, blocked, viewport: shot.viewport });
          await page.clock.setFixedTime(new Date(SHOWCASE_NOW));
          await openApp(page, port, server.url, "shots");
          // the app painted this picture's design in its palette (plan 341: each design in its own, Atelier's by default)
          await checkLook(page, mode, shot);
          const target = await shot.setup?.(page);
          await page.addStyleTag({ content: "*{caret-color:transparent!important}" });
          await page.mouse.move((shot.viewport ?? VIEWPORT).width - 1, (shot.viewport ?? VIEWPORT).height - 1);
          const file = join(raw, `${shot.name}-${mode}.png`);
          if (!shot.detailsOnly && wanted(shot.name)) {
            if (target) await page.locator(target).screenshot({ path: file });
            else await page.screenshot({ path: file });
          }
          for (const [detail, frame] of Object.entries(shot.details ?? {})) {
            if (wanted(`${detail}-detail`)) await page.screenshot({ path: join(raw, `${detail}-detail-${mode}.png`), clip: await frame(page) });
          }
          await page.close();
          console.log(`✓ ${shot.name} (${mode})`);
        } finally {
          await server?.close().catch((e) => console.error(e));
          rmSync(dir, { recursive: true, force: true });
        }
      }
    }
  } finally {
    await dispose(cleanup);
  }
  if (blocked.size) console.log(`(aborted requests to: ${[...blocked].join(", ")})`);
  encode(raw, { og: !only || only.includes("inbox") });
}

await main();
