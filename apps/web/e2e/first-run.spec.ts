/**
 * Plan 98: a fresh install's setup. Plan 501: what Terno is, on a sample morning that can be tried, then "What matters" on
 * the same one (where Pro is sold); the look, previewed as the whole app; Pro's offer; the first account.
 */
import { loadLocale } from "@terno/i18n";
import type { Locator, Page } from "@playwright/test";
import { sampleMailbox } from "@terno/client/first-run-sample";
import type { IncomingMessage } from "@terno/store";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, imapForm, scenario, test } from "./fixtures";

const ctx = { clientId: "setup", origin: "dev" as const };

async function settings(server: { backend: { server: { invoke: (m: string, p: unknown, c: typeof ctx) => Promise<unknown> } } }) {
  return ((await server.backend.server.invoke("app.bootstrap", {}, ctx)) as { settings: Record<string, unknown> }).settings;
}

async function open(page: Page) {
  await page.reload();
  await expect(page.getByTestId("first-run")).toBeVisible();
}

const step = (page: Page) => page.getByTestId("first-run");
const preview = (page: Page) => page.getByTestId("first-run-preview");
const hint = (page: Page) => page.getByTestId("first-run-hint");
const dots = (page: Page) => page.getByTestId("first-run-dots").locator("span");
/** Continue, until the step asked for */
async function goTo(page: Page, to: string) {
  for (let i = 0; i < 5 && (await step(page).getAttribute("data-step")) !== to; i++) await page.getByTestId("first-run-continue").click();
  await expect(step(page)).toHaveAttribute("data-step", to);
  // plan 541: what travelled there has arrived; plan 544: what slid there too
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => ["setup-step", "setup-next", "setup-back"].includes(a.id)).length)).toBe(0);
}

test.describe("first-run setup", () => {
  // a new install: its own defaults (Atelier in its own colors, plan 358), not a project's design
  test.use({ backendOptions: { empty: true, ownerClaims: true }, design: null });

  test("the preview's sidebar is spaced as Graphite's real one (plan 137)", async ({ app: page }) => {
    await open(page);
    await page.getByTestId("first-run-continue").click();
    await page.getByTestId("first-run-design-graphite").click();
    await expect(preview(page)).toHaveAttribute("data-design", "graphite");
    const nav = preview(page).locator("aside nav");
    await expect(nav).toHaveCSS("padding-left", "12px");
    await expect(preview(page).getByText("New message", { exact: true }).locator("xpath=../..")).toHaveCSS("padding-bottom", "0px");
    await expect(preview(page).getByText("New message", { exact: true })).toHaveCSS("font-size", "13px");
    const section = nav.getByText("Categories", { exact: true });
    await expect(section).toHaveCSS("font-size", "12px");
    await expect(section.locator("..")).toHaveCSS("margin-top", "20px");
    await expect(section.locator("..")).toHaveCSS("min-height", "26px");
  });

  test("the style tiles: one box each, one specimen size and baseline, names clear of the edges, in every style (plan 137)", async ({ app: page }) => {
    await open(page);
    await page.getByTestId("first-run-continue").click();
    const tiles = page.locator('[data-testid^="first-run-design-"]');
    const measure = () =>
      tiles.evaluateAll((els) =>
        els.map((tile) => {
          const specimen = tile.querySelector<HTMLElement>("[data-design]")!;
          const name = tile.lastElementChild as HTMLElement;
          const box = tile.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(name);
          const text = range.getBoundingClientRect();
          // an empty inline block sits on its line's baseline
          const probe = specimen.appendChild(document.createElement("span"));
          probe.style.display = "inline-block";
          const baseline = probe.getBoundingClientRect().bottom - box.top;
          probe.remove();
          return { left: box.left, width: box.width, height: box.height, size: getComputedStyle(specimen).fontSize, baseline, boxed: [specimen, specimen.parentElement!].some((el) => getComputedStyle(el).boxShadow !== "none"), inset: Math.min(text.left - box.left, box.right - text.right), clipped: name.scrollWidth > name.clientWidth };
        }),
      );
    const first = await measure();
    expect(first).toHaveLength(7);
    // in each style's own text scale: the same tiles, every name fits
    for (const id of ["lumen", "atelier", "macos", "luma", "graphite", "relief", "prism"]) {
      await page.getByTestId(`first-run-design-${id}`).click();
      await expect(preview(page)).toHaveAttribute("data-design", id);
      const now = await measure();
      expect(new Set(now.map((m) => m.size))).toEqual(new Set(["22px"]));
      expect(new Set(now.map((m) => m.baseline)).size).toBe(1);
      for (const [i, m] of now.entries()) {
        expect(m.boxed).toBe(false);
        expect(m.clipped).toBe(false);
        expect(m.inset).toBeGreaterThanOrEqual(5);
        expect([m.left, m.width, m.height]).toEqual([first[i]!.left, first[i]!.width, first[i]!.height]);
      }
    }
  });

  test("where Pro isn't sold: what Terno is, on a morning that can be read; then the look, each choice live in the app and the preview; Back keeps the picks", async ({ app: page, server }) => {
    await open(page);
    await expect(step(page)).toHaveAttribute("data-step", "welcome");
    await expect(dots(page)).toHaveCount(3);
    // plain: no AI is promised, nor a paid plan
    await expect(step(page).getByRole("heading", { name: "Terno is one email app for all your accounts" })).toBeVisible();
    await expect(step(page)).not.toContainText("Pro");
    await expect(page.getByTestId("first-run-continue")).toHaveText("Continue");
    // the defaults: Atelier in its own colors, and the morning in Split with its first email beside it
    await expect(preview(page)).toHaveAttribute("data-design", "atelier");
    await expect(preview(page)).toHaveAttribute("data-theme", "atelier-light");
    await expect(preview(page)).toHaveAttribute("data-layout", "split");
    await expect(preview(page)).toContainText("Dinner on Friday?");
    await expect(page.getByTestId("preview-list-header")).toContainText("43 unread");
    // only the rows in view are drawn
    expect(await preview(page).getByTestId("thread-row").count()).toBeLessThan(25);

    await page.getByTestId("first-run-continue").click();
    await expect(step(page)).toHaveAttribute("data-step", "look");
    await expect(page.getByTestId("first-run-layout-split")).toHaveAttribute("aria-checked", "true");

    // plan 187: how much preview Split's rows show, at once in the picture (Atelier: 76 px rows, 18 px a line; none keeps
    // 4 px between the sender and the subject)
    const lines = page.getByTestId("first-run-preview-lines");
    const row = preview(page).getByTestId("thread-row").first();
    await expect(page.getByTestId("first-run-preview-1")).toHaveAttribute("aria-pressed", "true");
    await expect(row).toHaveCSS("height", "76px");
    await page.getByTestId("first-run-preview-0").click();
    await expect(row).toHaveCSS("height", "62px");
    await expect(preview(page).getByTestId("row-snippet")).toHaveCount(0);
    await expect.poll(async () => (await settings(server)).previewLines).toBe(0);
    await page.getByTestId("first-run-preview-2").click();
    await expect(row).toHaveCSS("height", "94px");
    await expect.poll(async () => (await settings(server)).previewLines).toBe(2);

    // the look is shown on read mail but one, the same in both layouts (the owner: all of it unread overwhelms)
    const unread = preview(page).locator("[data-testid=row-from].type-row-from-strong");
    await expect(unread).toHaveText("Northwind Air");
    await expect(page.getByTestId("preview-list-header")).toContainText("1 unread");

    const below = async () => (await page.getByTestId("first-run-design-atelier").boundingBox())!.y;
    const at = await below();
    await page.getByTestId("first-run-layout-list").click();
    await expect(preview(page)).toHaveAttribute("data-layout", "list");
    await expect(unread).toHaveText("Northwind Air");
    // List's rows are one line: the choice stays where it was, off, and says why
    await expect(page.getByTestId("first-run-preview-0")).toBeDisabled();
    await expect(lines).toContainText("In List, it’s beside the subject, on one line.");
    expect(await below()).toBe(at);
    await expect(page.locator("html")).toHaveAttribute("data-layout", "list");
    await expect(preview(page)).toHaveAttribute("data-layout", "list");
    // List's full-width rows, and no conversation beside them
    await expect(preview(page).locator("[data-testid=thread-row][data-wide]").first()).toBeVisible();
    await expect(page.getByTestId("preview-conversation")).toHaveCount(0);
    await expect.poll(async () => (await settings(server)).layout).toBe("list");

    await page.getByTestId("first-run-design-lumen").click();
    await expect(page.locator("html")).toHaveAttribute("data-design", "lumen");
    await expect(preview(page)).toHaveAttribute("data-design", "lumen");
    await expect(page.getByTestId("first-run-design-lumen")).toHaveAttribute("aria-checked", "true");

    // Light and Dark are the appearance itself: the app and the picture switch together
    await expect(page.getByTestId("first-run-look-system")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("first-run-look-dark").click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(preview(page)).toHaveAttribute("data-mode", "dark");
    await expect.poll(async () => (await settings(server)).theme).toBe("dark");
    await page.getByTestId("first-run-look-light").click();
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    await expect(preview(page)).toHaveAttribute("data-mode", "light");
    await page.getByTestId("first-run-look-system").click();
    await expect.poll(async () => (await settings(server)).theme).toBe("system");

    await page.getByTestId("first-run-back").click();
    await expect(step(page)).toHaveAttribute("data-step", "welcome");
    // the morning is always tried in Split, the layout that shows an email beside its line
    await expect(preview(page)).toHaveAttribute("data-layout", "split");
    await page.getByTestId("first-run-continue").click();
    await expect(page.getByTestId("first-run-layout-list")).toHaveAttribute("aria-checked", "true");
    // Split again: the preview's choice is as it was left
    await page.getByTestId("first-run-layout-split").click();
    await expect(page.getByTestId("first-run-preview-2")).toHaveAttribute("aria-pressed", "true");
    // Compact rows are one line too (Codex review #7)
    await server.backend.server.invoke("settings.update", { density: "compact" }, ctx);
    await page.reload();
    await expect(page.getByTestId("first-run-preview-0")).toBeDisabled();
    await expect(lines).toContainText("Compact rows are one line");
    expect(await below()).toBe(at);
  });

  // the owner, 2026-12-19: the palettes are chosen here
  test("the colors are the ones in view, light or dark, named, live in the app and the picture; a style brings its own back (plan 138)", async ({ app: page, server }) => {
    await open(page);
    await goTo(page, "look");
    const name = page.getByTestId("first-run-palette-name");
    const light = page.getByTestId("first-run-palettes-light");
    // following the system (a light window): light's, the style's own first and chosen
    await expect(light).toHaveAccessibleName("Light colors");
    await expect(light.getByRole("radio")).toHaveCount(13);
    await expect(page.getByTestId("first-run-palettes-dark")).toHaveCount(0);
    await expect(page.getByTestId("theme-card-design-light")).toHaveAttribute("aria-checked", "true");
    await expect(name).toHaveText("Style colors");
    await light.getByRole("radio", { name: "GitHub" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", /^github-/);
    await expect(preview(page)).toHaveAttribute("data-theme", "github-light");
    await expect(name).toContainText("GitHub");
    await expect.poll(async () => (await settings(server)).lightTheme).toBe("github-light");

    // another style comes in its own colors, and the first gets its pick back
    await page.getByTestId("first-run-design-lumen").click();
    await expect(page.getByTestId("theme-card-design-light")).toHaveAttribute("aria-checked", "true");
    await expect(preview(page)).toHaveAttribute("data-theme", "lumen-light");
    await page.getByTestId("first-run-design-atelier").click();
    await expect(page.getByTestId("theme-card-github-light")).toHaveAttribute("aria-checked", "true");

    // Dark: dark's
    await page.getByTestId("first-run-look-dark").click();
    const dark = page.getByTestId("first-run-palettes-dark");
    await expect(dark.getByRole("radio")).toHaveCount(15);
    await expect(light).toHaveCount(0);
    await page.getByTestId("theme-card-dracula").click();
    await expect(preview(page)).toHaveAttribute("data-theme", "dracula");
    await expect(name).toHaveText("Dracula");
    // Tab goes to the chosen one, after a mode or a style that changed which it is (Codex)
    for (const [id, to] of [["first-run-look-light", "theme-card-github-light"], ["first-run-look-dark", "theme-card-dracula"]] as const) {
      await page.getByTestId(id).click();
      await expect(page.getByTestId(to)).toHaveAttribute("aria-checked", "true");
      await page.getByTestId("first-run-design-atelier").focus();
      await page.keyboard.press("Tab");
      await expect(page.getByTestId(to)).toBeFocused();
    }
    // the system again, in a light window: light's, as they were left; the Mac turning dark brings dark's
    await page.getByTestId("first-run-look-system").click();
    await expect(page.getByTestId("theme-card-github-light")).toHaveAttribute("aria-checked", "true");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.getByTestId("theme-card-dracula")).toHaveAttribute("aria-checked", "true");
  });

  test("the look is whole in a 900 px window, in both languages: every choice in view, nothing to scroll", async ({ app: page, server }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const language of ["en", "es"] as const) {
      await server.backend.server.invoke("settings.update", { language, theme: "dark" }, ctx);
      await open(page);
      await goTo(page, "look");
      await expect(page.getByTestId("first-run-palettes-dark").getByRole("radio")).toHaveCount(15);
      for (const id of ["first-run-layout-split", "first-run-preview-2", "theme-card-prism-dark", "first-run-sounds"]) await expect(page.getByTestId(id), `${language} ${id}`).toBeInViewport({ ratio: 1 });
      const over = await step(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>("*")].filter((x) => !x.closest("[data-testid=first-run-preview]") && getComputedStyle(x).overflowY === "auto").map((x) => x.scrollHeight - x.clientHeight));
      expect(Math.max(...over), language).toBeLessThanOrEqual(0);
    }
  });

  // the owner: "an example where they can touch around and feel the sound when they click"
  test("plan 501: click sounds, felt on the picture: off it's silent; on, a message, a right-click and a button each tap their own", async ({ app: page, server }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { taps: number[] };
      w.taps = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof start>) {
        w.taps.push(this.buffer?.duration ?? 0);
        return start.apply(this, args);
      };
    });
    await open(page);
    await goTo(page, "look");
    const taps = () => page.evaluate(() => (window as unknown as { taps: number[] }).taps.length);
    const last = () => page.evaluate(() => (window as unknown as { taps: number[] }).taps.at(-1));
    const at = async (locator: ReturnType<Page["locator"]>) => {
      const box = (await locator.boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    };
    const row = await at(preview(page).getByTestId("thread-row").nth(2));
    const button = await at(page.getByTestId("preview-toolbar").locator("button").first());
    const sounds = page.getByTestId("first-run-sounds");
    await expect(sounds).toHaveAttribute("aria-checked", "false");
    await expect(step(page)).toContainText("Best with headphones on.");
    await page.mouse.click(...row);
    expect(await taps()).toBe(0);

    await sounds.click();
    await expect(sounds).toHaveAttribute("aria-checked", "true");
    await expect(step(page)).toContainText("Headphones on, then press things in the picture.");
    await expect(hint(page)).toHaveText("Press a message, right-click one, then press a button: three different taps.");
    await expect.poll(async () => (await settings(server)).uiSounds).toBe(true);
    // (the files decode as it turns on: a press before they land is silent)
    await expect.poll(async () => (await page.mouse.click(...row), taps())).toBeGreaterThan(0);
    const click = await last();
    const one = async (press: () => Promise<void>) => {
      const before = await taps();
      await press();
      await expect.poll(taps).toBe(before + 1);
      return last();
    };
    const menu = await one(() => page.mouse.click(...row, { button: "right" }));
    const tap = await one(() => page.mouse.click(...button));
    expect(new Set([click, menu, tap]).size).toBe(3);
    // a press on nothing is silent, and the picture stays a picture
    const before = await taps();
    await page.mouse.click(...(await at(hint(page))));
    expect(await taps()).toBe(before);
    await expect(step(page)).toHaveAttribute("data-step", "look");

    await sounds.click();
    await expect(sounds).toHaveAttribute("aria-checked", "false");
    await expect.poll(async () => (await settings(server)).uiSounds).toBe(false);
    const off = await taps();
    await page.mouse.click(...row);
    expect(await taps()).toBe(off);
  });

  test("the account step adds the first mailbox in the same window; what's typed survives Back", async ({ app: page }) => {
    await open(page);
    await page.getByTestId("first-run-continue").click();
    await page.getByTestId("first-run-continue").click();
    await expect(step(page)).toHaveAttribute("data-step", "account");
    await imapForm(step(page));
    await page.getByTestId("imap-email").fill("ana@icloud.com");
    await page.getByTestId("first-run-back").click();
    await page.getByTestId("first-run-continue").click();
    // plan 276: back at the IMAP form it left, without moving in again (the setup's own step move is enough)
    await expect(step(page).getByTestId("add-account-way")).toHaveAttribute("data-way", "imap");
    await expect(step(page).getByTestId("add-account-way")).not.toHaveClass(/animate-in/);
    await expect(page.getByTestId("imap-email")).toHaveValue("ana@icloud.com");
    await expect(page.getByTestId("imap-host")).toHaveValue("imap.mail.me.com");
    await page.getByTestId("imap-password").fill("app-password");
    await page.getByTestId("imap-submit").click();
    await expect(step(page)).toHaveCount(0);
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("owner-email")).toHaveText("ana@icloud.com");
    // finished: it doesn't come back
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await expect(step(page)).toHaveCount(0);
  });

  test("a reload resumes on the same step; Skip ends the setup for good and keeps the picks", async ({ app: page }) => {
    await open(page);
    await page.getByTestId("first-run-continue").click();
    await page.getByTestId("first-run-design-macos").click();
    await expect(page.locator("html")).toHaveAttribute("data-design", "macos");
    await page.reload();
    await expect(step(page)).toHaveAttribute("data-step", "look");
    await page.getByTestId("first-run-skip").click();
    await expect(step(page)).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-design", "macos");
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await expect(step(page)).toHaveCount(0);
  });

  // plan 465, the owner: "do not show the christmass themes on that onboarding screen at all, so they get the animation"
  test("setup offers no Christmas palette, in December or any month; once it's done, December's sidebar has the card", async ({ app: page, server }) => {
    const christmas = async () => {
      await expect(page.getByTestId("first-run-palettes-light").getByRole("radio").first()).toBeVisible();
      for (const id of ["first-snow-light", "glass-bauble-light"]) await expect(page.getByTestId(`theme-card-${id}`)).toHaveCount(0);
    };
    await page.clock.setFixedTime(new Date(2026, 10, 20, 12));
    await open(page);
    await goTo(page, "look");
    await christmas();
    await page.clock.setFixedTime(new Date(2026, 11, 14, 12));
    await page.reload();
    await expect(step(page)).toHaveAttribute("data-step", "look");
    await christmas();
    await expect(page.getByTestId("christmas-offer")).toHaveCount(0);
    // one already chosen (in Settings, while setup waits) shows, chosen; the other doesn't (Codex)
    await server.backend.server.invoke("settings.update", { lightTheme: "first-snow-light" }, ctx);
    await page.reload();
    await expect(page.getByTestId("theme-card-first-snow-light")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("theme-card-glass-bauble-light")).toHaveCount(0);
    await server.backend.server.invoke("settings.update", { lightTheme: "design" }, ctx);
    await page.reload();
    await christmas();
    await expect(page.getByTestId("theme-card-first-snow-light")).toHaveCount(0);
    await page.getByTestId("first-run-skip").click();
    await expect(step(page)).toHaveCount(0);
    await expect(page.getByTestId("christmas-offer")).toBeVisible();
  });

  // plan 500: every structural variant the parts have (chips line, pill, sender card; rows, chips, filters), and both layouts
  for (const [design, layout] of [["atelier", "split"], ["lumen", "split"], ["macos", "split"], ["relief", "split"], ["prism", "split"], ["lumen", "list"], ["macos", "list"]] as const) {
    test(`plan 500: the picture is the app (${design}, ${layout}): its parts are the ones the window has, where the window has them`, async ({ app: page, server }) => {
      // narrower than the picture, so nothing in it can follow the window's width
      await page.setViewportSize({ width: 1100, height: 860 });
      await open(page);
      await goTo(page, "look");
      await page.getByTestId(`first-run-layout-${layout}`).click();
      await expect(preview(page)).toHaveAttribute("data-layout", layout);
      await page.getByTestId(`first-run-design-${design}`).click();
      await expect(preview(page)).toHaveAttribute("data-design", design);
      // (in the window's language: another spec in this worker may have left its own)
      await loadLocale("en");
      const sample = sampleMailbox(E2E_NOW);
      /** each part as what's seen in it, in order: glyphs (their drawing and size), colored marks and words, with their ink, and where they stand. What Pro adds and what shows only on hover aside */
      const parts = (root: string, at: Record<string, string>) =>
        page.evaluate(([root, at, plain]) => {
          const read = (selector: string) => {
            const all = [...document.querySelectorAll<HTMLElement>(`${root} ${selector}`)];
            // of the rows, one with nothing but its words
            const el = selector.includes("thread-row") ? all.find((x) => x.textContent!.includes(plain)) : all[0];
            if (!el) return [{ what: `no ${selector}`, x: 0, y: 0 }];
            const box = el.getBoundingClientRect();
            const scale = box.width / el.offsetWidth;
            const out: { what: string; x: number; y: number }[] = [];
            const skip = "[data-testid=nav-today], [data-testid=nav-people], [data-testid=new-category], [data-testid=action-summarize], [data-testid=quick-ai], [data-testid=quick-reply-all], [data-testid=row-pick], [data-testid=sync-status], [aria-live]";
            const add = (n: Element | Range, what: string) => {
              const r = n.getBoundingClientRect();
              out.push({ what, x: (r.left - box.left) / scale, y: (r.top - box.top) / scale });
            };
            const walk = (n: Element) => {
              const css = getComputedStyle(n);
              const r = n.getBoundingClientRect();
              // not drawn: hidden, or there only for screen readers (a toolbar word that doesn't fit)
              if (n.matches(skip) || css.visibility === "hidden" || css.opacity === "0" || css.display === "none" || (css.position === "absolute" && r.width / scale <= 1.5)) return;
              if (n instanceof SVGElement) return add(n, `${n.innerHTML.length}:${n.innerHTML.slice(0, 60)} ${css.width} ${css.color}`);
              if (n instanceof HTMLInputElement) return add(n, `input ${n.placeholder} ${n.offsetHeight}`);
              if (!n.childNodes.length && css.backgroundColor !== "rgba(0, 0, 0, 0)" && r.width) return add(n, `mark ${css.width} ${css.backgroundColor}`);
              for (const c of n.childNodes) {
                if (c instanceof Element) walk(c);
                else if (c.textContent?.trim()) {
                  const range = document.createRange();
                  range.selectNodeContents(c);
                  add(range, `${c.textContent.trim()} ${css.fontSize} ${css.color}`);
                }
              }
            };
            walk(el);
            return out;
          };
          return Object.fromEntries(Object.entries(at).map(([k, v]) => [k, read(v)]));
        }, [root, at, sample.threads[5]!.subject] as const);
      const split = layout === "split";
      const drawn = await parts("[data-testid=first-run-preview]", { sidebar: "aside", header: "[data-testid=preview-list-header]", row: "[data-testid=thread-row]", ...(split && { toolbar: "[data-testid=preview-toolbar]", conversation: "[data-testid=preview-conversation]" }) });
      const height = await preview(page).evaluate((el) => (el as HTMLElement).offsetHeight);
      await goTo(page, "account");
      await imapForm(step(page));
      await page.getByTestId("imap-email").fill(sample.account.email);
      await page.getByTestId("imap-password").fill("app-password");
      await page.getByTestId("imap-host").fill("imap.example.com");
      await page.getByTestId("smtp-host").fill("smtp.example.com");
      await page.getByTestId("imap-submit").click();
      await expect(step(page)).toHaveCount(0);
      // the picture's own mailbox, so its counts are held to the app's rules too
      const invoke = server.backend.server.invoke.bind(server.backend.server);
      const account = (await server.backend.store.accounts.list())[0]!;
      await invoke("accounts.update", { id: account.id, displayName: sample.account.displayName }, ctx);
      const filed = new Map<number, number>();
      for (const c of sample.categories) filed.set(c.id, ((await invoke("categories.create", { name: c.name, color: c.color, showInInbox: true }, ctx)) as { id: number }).id);
      const emails = sample.threads.map((x) => {
        const bodyText = sample.bodies.get(x.id)!;
        return { accountId: account.id, providerMsgId: `s${x.id}`, providerThreadId: `s${x.id}`, rfcMessageId: `<s${x.id}@e2e.test>`, inReplyTo: null, references: [], from: { name: x.fromName, email: x.fromEmail }, to: [{ name: sample.open.to, email: sample.account.email }], cc: [], bcc: [], subject: x.subject, date: x.lastDate, snippet: x.snippet, bodyText, bodyHtml: null, bodyState: "full", listId: null, bulk: !x.person, isRead: x.id !== sample.unread, isStarred: x.starred, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 1200 } as unknown as IncomingMessage;
      });
      await server.backend.store.sync.ingest(emails, { applyFilters: false, now: E2E_NOW, classifier: null });
      // none of the picture's mail is a newsletter's: it's all in Important, where the Inbox opens (plan 578)
      const senders = sample.threads.filter((x) => !x.person).map((x) => ({ email: x.fromEmail, name: x.fromName }));
      for (let i = 0; i < senders.length; i += 40) await invoke("today.notNewsletter", { senders: senders.slice(i, i + 40) }, ctx);
      // the picture's own size, so what depends on room (the toolbar's words, the chips) is compared like for like
      await page.setViewportSize({ width: 1280, height });
      await page.reload();
      const rows = page.getByTestId("thread-row");
      await expect(rows.first()).toContainText(sample.threads[0]!.subject);
      for (const x of sample.threads.filter((x) => x.categoryIds.length)) {
        const id = Number(await rows.filter({ hasText: x.snippet }).getAttribute("data-thread-id"));
        for (const c of x.categoryIds) await invoke("categories.addThreads", { categoryId: filed.get(c)!, threadIds: [id] }, ctx);
      }
      if (split) {
        await rows.first().click();
        await expect(page.getByTestId("reply-bar")).toBeVisible();
      }
      await expect(page.getByTestId("nav-inbox")).toContainText("1");
      await expect(page.getByTestId("sidebar").getByRole("button", { name: /^Travel/ }).first()).toContainText("1");
      await page.mouse.move(1270, height - 10);
      const at = { sidebar: "[data-testid=sidebar]", header: "[data-testid=list-header]", row: "[data-testid=thread-row]", ...(split && { toolbar: "[data-reader-toolbar]", conversation: "[data-reader-column]" }) };
      const real = await parts("#root", at);
      const whats = (p: typeof real) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.map((i) => i.what)]));
      expect(whats(drawn)).toEqual(whats(real));
      const moved = Object.entries(real).flatMap(([k, v]) => v.flatMap((r, i) => { const d = drawn[k]![i]!; return Math.abs(d.x - r.x) > 1.5 || Math.abs(d.y - r.y) > 1.5 ? [`${k}: ${r.what} at ${Math.round(d.x)},${Math.round(d.y)}, in the window ${Math.round(r.x)},${Math.round(r.y)}`] : []; }));
      expect(moved).toEqual([]);
    });
  }

  test("the look step's preview is a picture: nothing in it is focusable, announced or fetched", async ({ app: page }) => {
    await open(page);
    await goTo(page, "look");
    const frame = page.locator("[inert]").filter({ has: preview(page) });
    await expect(frame).toHaveAttribute("aria-hidden", "true");
    await expect(preview(page).locator("img, [data-testid=sender-icon]")).toHaveCount(0);
    // Tab walks the choices and the footer, never into the preview
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=first-run-preview]"))).toBe(false);
    }
  });

  test("keyboard: arrows move the choice, Enter on a choice selects it and doesn't advance; a new step is announced by its heading", async ({ app: page }) => {
    await open(page);
    await page.getByTestId("first-run-continue").click();
    await expect(step(page).getByRole("heading", { name: "Make it yours" })).toBeFocused();
    await page.getByTestId("first-run-layout-split").focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("first-run-layout-list")).toBeFocused();
    await expect(page.getByTestId("first-run-layout-list")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("first-run-layout-split")).toHaveAttribute("aria-checked", "true");
    await expect(step(page)).toHaveAttribute("data-step", "look");
  });

  test("two quick style picks end on the second, in the app, the preview and the settings", async ({ app: page, server }) => {
    await open(page);
    await page.getByTestId("first-run-continue").click();
    await page.getByTestId("first-run-design-lumen").click();
    await page.getByTestId("first-run-design-macos").click();
    await expect(page.locator("html")).toHaveAttribute("data-design", "macos");
    await expect(preview(page)).toHaveAttribute("data-design", "macos");
    await expect.poll(async () => (await settings(server)).design).toBe("macos");
  });

  test("motion off: a new step comes in without animating", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 0 }, ctx);
    await open(page);
    await page.getByTestId("first-run-continue").click();
    await expect(step(page)).toHaveAttribute("data-step", "look");
    const running = await step(page).evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length);
    expect(running).toBe(0);
  });

  // Codex code review #1: a detour to Settings unmounts the setup; what was typed comes back with it
  test("a detour to Settings keeps what was typed for the account", async ({ app: page }) => {
    await open(page);
    await page.getByTestId("first-run-continue").click();
    await page.getByTestId("first-run-continue").click();
    await imapForm(step(page));
    await page.getByTestId("imap-email").fill("ana@icloud.com");
    await page.keyboard.press("ControlOrMeta+Comma");
    await expect(page.getByTestId("settings-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(step(page)).toHaveAttribute("data-step", "account");
    await expect(page.getByTestId("imap-email")).toHaveValue("ana@icloud.com");
  });

  // Codex code review #2: a short window still reaches the last choice and the footer
  test.describe("a short window", () => {
    test.use({ viewport: { width: 900, height: 400 } });
    test("the look's last choice can be scrolled to and turned on; the footer stays in view", async ({ app: page }) => {
      await open(page);
      await goTo(page, "look");
      const last = page.getByTestId("first-run-sounds");
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await last.click();
      await expect(last).toHaveAttribute("aria-checked", "true");
      await expect(page.getByTestId("first-run-continue")).toBeInViewport({ ratio: 1 });
    });
  });

  // Codex code review #3: the chips hold the whole filter set in both layouts; List has no category tabs (categories are the sidebar's)
  test("the preview's list header is the real one: the design's filter chips in Split and List, the title, no tabs", async ({ app: page, server }) => {
    // a style that keeps its filters as chips (the default, Atelier, keeps them in a menu: plan 358)
    await server.backend.server.invoke("settings.update", { design: "lumen" }, ctx);
    await open(page);
    await goTo(page, "look");
    await expect(preview(page).getByTestId("first-run-preview-chips")).toContainText("With attachments");
    await page.getByTestId("first-run-layout-list").click();
    await expect(preview(page)).toHaveAttribute("data-layout", "list");
    await expect(preview(page).locator("section h1")).toHaveText("Inbox");
    await expect(preview(page).getByTestId("first-run-preview-tabs")).toHaveCount(0);
    await expect(preview(page).getByTestId("first-run-preview-chips")).toContainText("Unread");
  });

  test("every step is axe-clean, light and dark", async ({ app: page }) => {
    await open(page);
    for (const s of ["welcome", "look", "account"]) {
      await expect(step(page)).toHaveAttribute("data-step", s);
      await axeBothModes(page, "[data-testid=first-run]");
      if (s !== "account") await page.getByTestId("first-run-continue").click();
    }
    // plan 276: the account step's IMAP form
    await imapForm(step(page));
    await axeBothModes(page, "[data-testid=first-run]");
  });
});

/** Plan 498: an Inbox whose mail hasn't come never says it's read to the end. */
test.describe("after the setup: an empty Inbox", () => {
  test.use({ backendOptions: { empty: true, ownerClaims: true, network: true }, design: null });

  test("with no account it leads to one; while its mail comes it says so; then the mail, or, with none, the Inbox's own words", async ({ app: page, server }) => {
    const empty = page.getByTestId("list-empty");
    await open(page);
    await page.getByTestId("first-run-skip").click();
    await expect(step(page)).toHaveCount(0);
    await expect(empty).toContainText("Add your first account");
    await expect(page.getByText("caught up")).toHaveCount(0);
    await axeBothModes(page, "[data-testid=thread-list]");
    await page.getByTestId("list-add-account").click();
    const dialog = page.getByTestId("add-account-dialog");
    await imapForm(dialog);
    await dialog.getByTestId("imap-email").fill("ana@icloud.com");
    await dialog.getByTestId("imap-password").fill("right-password");
    let release!: () => void;
    server.net.hold = new Promise<void>((r) => (release = r));
    await dialog.getByTestId("imap-submit").click();
    await expect(dialog).toHaveCount(0);
    await expect(empty).toContainText("Bringing in your mail");
    await expect(page.getByTestId("list-add-account")).toHaveCount(0);
    await expect(page.getByTestId("first-sync-pill")).toBeVisible();
    await expect(page.getByText("caught up")).toHaveCount(0);
    await axeBothModes(page, "[data-testid=thread-list]");
    server.net.hold = null;
    release();
    await expect(empty).toContainText("Inbox is empty");
    // plan 578: the pills where the subtitle was, with nothing to count
    await expect(page.getByTestId("inbox-pill-main")).toHaveText("Important");
  });

  test("a first download that fails says the mail isn't here, with a way to why", async ({ app: page, server }) => {
    server.net.refused.add("ana@icloud.com");
    await open(page);
    await page.getByTestId("first-run-skip").click();
    await server.backend.store.accounts.create({ kind: "imap", email: "ana@icloud.com", displayName: "Ana", color: "brown", now: Date.now() }).then(({ account }) => server.backend.store.accounts.setSyncState(account.id, { status: "error", lastError: "boom" }));
    await page.reload();
    await expect(page.getByTestId("list-empty")).toContainText("Your mail isn’t here yet");
    await expect(page.getByText("caught up")).toHaveCount(0);
    await page.getByTestId("list-account-settings").click();
    await expect(page.getByTestId("settings-dialog")).toBeVisible();
    await expect(page.getByTestId("tab-accounts")).toHaveAttribute("aria-selected", "true");
  });
});

/** Plan 297: Pro's offer, after the look and before the account, where the build sells Pro (the owner, 2026-11-28). */
async function toPro(page: Page) {
  await open(page);
  await expect(dots(page)).toHaveCount(5);
  await goTo(page, "pro");
}

async function addAccount(page: Page) {
  await expect(step(page)).toHaveAttribute("data-step", "account");
  await imapForm(step(page));
  await page.getByTestId("imap-email").fill("ana@icloud.com");
  await page.getByTestId("imap-password").fill("app-password");
}

/**
 * The tab behind Pro's six: on the chosen row, in the preview's tint. Joined (the preview beside the column, nothing
 * between), it ends at the preview's left edge; otherwise it is a rounded fill. Either way the column never scrolls
 * sideways, and the chosen row's ink stands apart from the others' (the tint is all but the dialog's colour in dark).
 */
async function tabOn(page: Page, joined?: boolean) {
  const tab = page.getByTestId("first-run-pro-tab");
  const chosen = page.getByTestId("first-run-pro-features").locator("[aria-checked=true]");
  await expect
    .poll(async () => {
      const [at, row] = await Promise.all([tab.boundingBox(), chosen.boundingBox()]);
      return [Math.round(at!.y - row!.y), Math.round(at!.height - row!.height)];
    })
    .toEqual([0, 0]);
  const facts = await tab.evaluate((el) => {
    let box = el.parentElement;
    while (box && getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
    // the pane beside the column
    const pane = box!.closest("[data-testid=first-run]")!.querySelector<HTMLElement>("[data-testid=first-run-pane]")!;
    const ink = (sel: string) => getComputedStyle(el.parentElement!.querySelector(sel)!.querySelector("[data-name]")!).color;
    return {
      joined: el.hasAttribute("data-joined"),
      gap: Math.round(pane.getBoundingClientRect().left - el.getBoundingClientRect().right),
      gutter: box!.offsetWidth - box!.clientWidth,
      sideways: box!.scrollWidth - box!.clientWidth,
      same: getComputedStyle(el).backgroundColor === getComputedStyle(pane).backgroundColor,
      inkApart: ink("[aria-checked=true]") !== ink("[aria-checked=false]"),
    };
  });
  expect(facts).toMatchObject({ sideways: 0, same: true, inkApart: true });
  if (joined !== undefined) expect(facts.joined).toBe(joined);
  // joined only with nothing between, and then flush with the preview
  if (facts.joined) expect([facts.gap, facts.gutter]).toEqual([0, 0]);
}

/** Plan 501: setup's first steps can be tried, on sample mail that nothing real hears of. */
test.describe("first-run setup: trying it (plan 501)", () => {
  test.use({ backendOptions: { empty: true, ownerClaims: true, pro: true }, design: null });
  const line = (page: Page, text: string) => preview(page).getByTestId("wm-item-open").filter({ hasText: text });

  test("a morning read, then the three that need you; a line opens its email, an answer its reply; nothing is asked of the app", async ({ app: page, server }) => {
    await open(page);
    const before = { opened: server.opened.length, stored: await page.evaluate(() => JSON.stringify(localStorage)), settings: await settings(server) };
    const asked: string[] = [];
    const invoke = server.backend.server.invoke.bind(server.backend.server);
    server.backend.server.invoke = ((m: string, ...rest: unknown[]) => (asked.push(m), (invoke as (...a: unknown[]) => unknown)(m, ...rest))) as never;

    await scenario("welcome: says what Terno is; an email opens beside the list and counts as read", async () => {
      await expect(step(page).getByRole("heading", { name: "Terno is an email app that finds the emails that need you" })).toBeVisible();
      await expect(step(page)).toContainText("43 unread emails");
      await expect(hint(page)).toHaveText("Sample mail. Press any email to open it.");
      const inbox = page.getByTestId("preview-list-header");
      await expect(inbox).toContainText("43 unread");
      await preview(page).getByRole("option").filter({ hasText: "Lumio Energy" }).click();
      await expect(page.getByTestId("preview-conversation")).toContainText("If you pay this week there’s no late fee.");
      await expect(inbox).toContainText("42 unread");
      // the arrows open the next, as the app's list, and the last is reached by scrolling only
      await preview(page).getByRole("listbox").focus();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByTestId("preview-conversation")).toContainText("Ten reads for your weekend");
      await page.keyboard.press("End");
      const last = preview(page).getByRole("option", { selected: true });
      await expect(last).toBeInViewport();
      // a screen reader hears its place in the whole morning; scrolled out of it, the list names no row that isn't there
      await expect(last).toHaveAttribute("aria-posinset", "43");
      await expect(last).toHaveAttribute("aria-setsize", "43");
      const list = preview(page).getByRole("listbox");
      await expect(list).toHaveAttribute("aria-activedescendant", /^thread-/);
      await list.evaluate((el) => el.scrollTo(0, 0));
      await expect(list).not.toHaveAttribute("aria-activedescendant", /.*/);
      await list.focus();
      await page.keyboard.press("Home");
      await expect(page.getByTestId("preview-conversation")).toContainText("Dinner on Friday?");
      // without Pro, the sidebar has no "What matters": it comes with its own step
      await expect(preview(page).locator("aside")).not.toContainText("What matters");
    });

    await scenario("a press on what's only drawn is answered in words", async () => {
      const archive = (await page.getByTestId("preview-toolbar").locator("button").first().boundingBox())!;
      await page.mouse.click(archive.x + archive.width / 2, archive.y + archive.height / 2);
      await expect(hint(page)).toHaveText("That part isn’t in this sample. Try an email.");
      await expect(hint(page)).toHaveRole("status");
      await preview(page).getByRole("option").first().click();
      await expect(hint(page)).toHaveText("Sample mail. Press any email to open it.");
    });

    await scenario("What matters: the three, each an email; Maya's answered", async () => {
      await expect(page.getByTestId("first-run-continue")).toHaveText("Continue");
      await page.getByTestId("first-run-continue").click();
      await expect(step(page)).toHaveAttribute("data-step", "matters");
      // said before any press: it's practice
      await expect(step(page)).toContainText("nothing is sent");
      await expect(step(page)).toContainText("part of Terno Pro, the paid plan");
      await expect(preview(page).getByTestId("wm-item-open")).toHaveCount(4);
      await line(page, "Can you make dinner").click();
      await expect(page.getByTestId("preview-conversation")).toContainText("Can you make it? I’ll book a table for six.");
      await expect(hint(page)).toHaveText("Practice mail. Pick an answer: nothing is sent.");
      await preview(page).getByTestId("reply-ready-answer-no").click();
      await expect(preview(page)).toContainText("I can’t make it on Friday.");
      await expect(hint(page)).toHaveText("Terno wrote this for you to check. Practice mail: nothing is sent.");
      await axeBothModes(page, "[data-testid=first-run]");
      await preview(page).getByTestId("reply-ready-use").click();
      await expect(hint(page)).toContainText("You change it and send it yourself. Nothing was sent here.");
    });

    await scenario("the bill has no answers to pick; the other 40 are in the Inbox, with the three", async () => {
      await line(page, "Pay €184.20").click();
      await expect(page.getByTestId("preview-conversation")).toContainText("A reminder about your account");
      await expect(preview(page).getByTestId("reply-ready")).toHaveCount(0);
      await line(page, "40 automated messages").click();
      await expect(hint(page)).toHaveText("Those 40 are here in your Inbox, with the three that need you.");
      await expect(page.getByTestId("preview-list-header")).toContainText("41 unread");
      await preview(page).getByRole("button", { name: /^What matters/ }).click();
      await expect(preview(page).getByTestId("wm-item-open")).toHaveCount(4);
    });

    // it reached no store and no backend, and nothing about it is kept
    // (the app behind may read as it settles; nothing is written, opened or asked of AI)
    expect(asked.filter((m) => !/(^app|\.(list|get|counts?|status|summary|state|page))/i.test(m))).toEqual([]);
    expect(server.opened.length).toBe(before.opened);
    expect(await settings(server)).toEqual(before.settings);
    // (the diagnostics' record of this tab aside: a read by the app behind that ends late, as on a busy machine, is noted there)
    const kept = (stored: string) => Object.fromEntries(Object.entries(JSON.parse(stored) as Record<string, string>).filter(([key]) => !key.startsWith("terno:diag:")));
    expect({ ...kept(await page.evaluate(() => JSON.stringify(localStorage))), "terno:first-run": "welcome" }).toEqual({ "terno:first-run": "welcome", ...kept(before.stored) });
  });

  test("by keyboard alone: a line, an answer, the draft; focus stays in the picture", async ({ app: page }) => {
    await open(page);
    await goTo(page, "matters");
    await line(page, "Daniel asks which launch date").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("preview-conversation")).toContainText("Do you want the 14th or the 21st?");
    const inside = () => page.evaluate(() => !!document.activeElement?.closest("[data-testid=first-run-preview]"));
    const answer = preview(page).getByTestId("reply-ready-answer-yes");
    for (let i = 0; i < 12 && !(await answer.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(answer).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(preview(page)).toContainText("Let’s go with the 14th.");
    expect(await inside()).toBe(true);
  });

  test("too narrow for a picture, the words stand alone and ask for no press; what happens next sits under the account's form", async ({ app: page }) => {
    await page.setViewportSize({ width: 700, height: 900 });
    await open(page);
    await expect(step(page)).toContainText("The email app is free");
    // no picture, so nothing is said of one
    await expect(step(page).getByText("43 unread emails")).toBeHidden();
    await expect(preview(page)).toBeHidden();
    await goTo(page, "matters");
    await expect(step(page)).not.toContainText("Try it");
    await page.evaluate(() => localStorage.setItem("terno:first-run", "account"));
    await page.reload();
    const next = page.getByTestId("first-run-next").filter({ visible: true });
    await next.scrollIntoViewIfNeeded();
    await expect(next).toContainText("Connecting moves and deletes nothing");
  });

  test("every step fits a 720 px window in Spanish: nothing cut, no sideways scroll, the first two whole", async ({ app: page, server }) => {
    await page.setViewportSize({ width: 1180, height: 720 });
    await server.backend.server.invoke("settings.update", { language: "es" }, ctx);
    await open(page);
    for (const s of ["welcome", "matters", "look", "pro", "account"]) {
      await page.evaluate((to) => localStorage.setItem("terno:first-run", to), s);
      await page.reload();
      await expect(step(page)).toHaveAttribute("data-step", s);
      const over = await step(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>("*")].filter((x) => !x.closest("[data-testid=first-run-preview]") && getComputedStyle(x).overflowY === "auto").map((x) => ({ down: x.scrollHeight - x.clientHeight, side: x.scrollWidth - x.clientWidth })));
      for (const o of over) expect(o.side, s).toBeLessThanOrEqual(0);
      if (s === "welcome" || s === "matters") for (const o of over) expect(o.down, s).toBeLessThanOrEqual(0);
      for (const b of await step(page).getByRole("button").filter({ visible: true }).all()) expect(await b.evaluate((el) => !!el.closest("[data-testid=first-run-preview]") || el.scrollWidth <= el.clientWidth + 1), `${s} ${await b.textContent()}`).toBe(true);
    }
  });
});

test.describe("first-run setup: Pro's offer", () => {
  test.use({ backendOptions: { empty: true, ownerClaims: true, pro: true }, design: null });

  test("before the account: six examples to click through; a reload comes back to it; Continue without Pro goes on to the account, and the sidebar offers Pro after", async ({ app: page, server }) => {
    await toPro(page);
    const pro = page.getByTestId("first-run-pro-preview");
    await expect(page.getByTestId("first-run-get-pro")).toHaveText("Get Pro · $11.99 a month");
    // Gemini's review (2026-12-07): the title says Terno is at its best with Pro, the line under it that Pro is the AI (not
    // why it's paid: the owner); each row leads with the feature's name; the terms are two whole lines; Free is two lines about Free
    await expect(page.getByRole("heading", { name: "Terno is at its best with Pro" })).toBeVisible();
    await expect(step(page)).toContainText("The email app is free. Pro adds Terno’s AI.");
    await expect(page.getByTestId("first-run-pro-features").getByRole("radio")).toHaveText([
      "What mattersOnly the emails that need you, urgent first",
      "PeopleWho’s waiting on you, longest first",
      "SummariesLong threads distilled to what’s yours",
      "Reply readyDrafts waiting in your own voice",
      "Follow-upsYour promises and theirs, kept until done",
      "Ask your mailPlain-English answers citing your emails",
    ]);
    // each is named by its name alone, what it does its description (the Codex code review #6)
    await expect(page.getByTestId("first-run-pro-people")).toHaveAccessibleName("People");
    await expect(page.getByTestId("first-run-pro-people")).toHaveAccessibleDescription("Who’s waiting on you, longest first");
    // the refund in plain terms and the mail's privacy in plain sight, beside the button (Gemini's and Claude's review)
    await expect(page.getByTestId("first-run-pro-terms")).toHaveText("Full refund on request within 14 days · Cancel anytime");
    await expect(page.getByTestId("first-run-pro-privacy")).toHaveText("Your mailbox is kept on your Mac · AI gets only what it needs");
    await expect(page.getByTestId("pro-interval-year")).toHaveText("YearlySave $48.89");
    await expect(page.getByTestId("first-run-pro-checkout")).toHaveText("You pay in your browser · What the AI reads, and who runs it");
    // in the setup's column every terms line is whole on one line
    for (const id of ["first-run-pro-terms", "first-run-pro-privacy", "first-run-pro-checkout"]) {
      const lines = await page.getByTestId(id).evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
      expect(lines, id).toBe(1);
    }
    await expect(page.getByTestId("first-run-pro-free")).toHaveText("Without Pro you get the whole email app: all your accounts in one Inbox, search, rules and every style. No AI reads your mail. You can get Pro later in Settings.");
    // the preview: no label over its headline (the tab names the feature), its notes in a row under the example
    await expect(pro.locator("header").first().locator("> *")).toHaveText(["43 emails arrived. Three need you.", "You’d find them by reading all 43. “What matters” shows only the three, with what each one asks and when."]);
    const notes = await pro.getByTestId("first-run-pro-notes").locator("li").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(notes).size).toBe(1);
    expect(await pro.getByTestId("first-run-pro-notes").evaluate((el) => el.getBoundingClientRect().top >= el.parentElement!.querySelector("[data-testid=first-run-pro-example]")!.getBoundingClientRect().bottom)).toBe(true);
    await expect(pro).toContainText("Sample mail. With Pro, your inbox works this way as soon as you connect.");
    // a 900 px-tall window holds the whole column without scrolling
    const fits = await page.getByTestId("first-run-pro-buy").evaluate((el) => {
      let box = el.parentElement;
      while (box && getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
      return box !== null && box.scrollHeight <= box.clientHeight;
    });
    expect(fits).toBe(true);
    // where the mail goes is a block on request, not fine print; Esc closes it and leaves the setup where it was
    const data = page.getByTestId("first-run-pro-data-popover");
    await page.getByTestId("first-run-pro-data").click();
    await expect(data).toBeVisible();
    await expect(data.getByRole("heading", { name: "What the AI reads, and who runs it" })).toBeVisible();
    for (const text of ["Terno’s AI reads nothing until you turn Pro on.", "OpenAI (GPT): summaries, reading what you ask a draft to say, Reply ready’s check,", "Anthropic (Claude): drafts, learning how you write,", "stores none of it", "You choose the accounts", "The AI never sends an email.", "stays on your Mac", "Have your own Claude or OpenAI key"]) await expect(data).toContainText(text);
    await axeBothModes(page, "[data-testid=first-run-pro-data-popover]");
    await page.keyboard.press("Escape");
    await expect(data).toHaveCount(0);
    await expect(step(page)).toHaveAttribute("data-step", "pro");
    // Get Pro, or Continue without Pro (the owner, 2026-12-07) where Continue sits; Back to the look; no Skip
    await expect(page.getByTestId("first-run-free")).toHaveText("Continue without Pro");
    // quiet, as Back beside it: the outline drew the eye to the way out, where Continue sat a step before
    const rest = (id: string) => page.getByTestId(id).evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderTopColor]);
    expect(await rest("first-run-free")).toEqual(await rest("first-run-back"));
    expect((await rest("first-run-free"))[0]).toBe("rgba(0, 0, 0, 0)");
    await expect(page.getByTestId("first-run-skip")).toHaveCount(0);
    await expect(page.getByTestId("first-run-continue")).toHaveCount(0);
    // the first example shows until another is picked; each is drawn by the app's own components, in sample mail
    await expect(page.getByTestId("first-run-pro-whatMatters")).toHaveAttribute("aria-checked", "true");
    await expect(pro).toHaveAttribute("data-feature", "whatMatters");
    await tabOn(page, true);
    await expect(pro.getByTestId("wm-item").first()).toBeVisible();
    for (const [feature, text] of [["people", "Sara Lindqvist"], ["summary", "Halden renewal"], ["reply", "Book the six"], ["followups", "Jonas Weber"], ["ask", "€612.40"]] as const) {
      await page.getByTestId(`first-run-pro-${feature}`).click();
      await expect(pro).toHaveAttribute("data-feature", feature);
      await expect(pro).toContainText(text);
      // the example gives way before its notes do, but never over its own buttons (the Codex code review #7)
      const button = { reply: "reply-ready-use", followups: "followup-nudge" }[feature as string];
      if (button) {
        const [inner, frame] = await Promise.all([pro.getByTestId(button).boundingBox(), pro.getByTestId("first-run-pro-example").boundingBox()]);
        expect(inner!.y + inner!.height).toBeLessThanOrEqual(frame!.y + frame!.height);
      }
    }
    await tabOn(page, true);
    // arrows move between them, as any radio group
    await page.keyboard.press("ArrowUp");
    await expect(pro).toHaveAttribute("data-feature", "followups");
    // the preview is a picture: nothing in it takes focus or is read out
    await expect(pro.locator("xpath=ancestor-or-self::*[@inert]")).not.toHaveCount(0);
    await axeBothModes(page, "[data-testid=first-run]");
    // while the setup offers it, the sidebar doesn't too
    await expect(page.getByTestId("pro-offer")).toHaveCount(0);
    await page.getByTestId("first-run-back").click();
    await expect(step(page)).toHaveAttribute("data-step", "look");
    await page.getByTestId("first-run-continue").click();

    await page.reload();
    await expect(step(page)).toHaveAttribute("data-step", "pro");
    await tabOn(page, true);
    await page.getByTestId("first-run-free").click();
    await addAccount(page);
    await page.getByTestId("imap-submit").click();
    await expect(step(page)).toHaveCount(0);
    expect(server.opened).toEqual([]);
    await expect(page.getByTestId("pro-offer")).toBeVisible();
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await expect(step(page)).toHaveCount(0);
  });

  test("the Codex code review: a refused checkout says why beside Get Pro; too narrow for the preview, the example sits in the column", async ({ app: page, server }) => {
    await toPro(page);
    const options = server.backend.options as { openExternal?: (url: string) => Promise<void> };
    options.openExternal = async () => {
      throw new Error("no browser");
    };
    // twice at once: one request (#6)
    await page.getByTestId("first-run-get-pro").dblclick();
    await expect(page.getByTestId("first-run-pro-error")).toHaveText("Terno couldn’t open the checkout in your browser. Try again.");
    await expect(step(page)).toHaveAttribute("data-step", "pro");
    // #9: the preview beside the column is gone; the one under the six follows the choice
    await page.setViewportSize({ width: 700, height: 900 });
    const narrow = page.getByTestId("first-run-pro-narrow").getByTestId("first-run-pro-preview");
    await expect(narrow).toHaveAttribute("data-feature", "whatMatters");
    await page.getByTestId("first-run-pro-people").click();
    await expect(narrow).toHaveAttribute("data-feature", "people");
    await tabOn(page, false);
    // the example under the six still reads: at about half its size, not a third (the Codex code review #2)
    const scale = await narrow.evaluate((el) => el.getBoundingClientRect().width / el.offsetWidth);
    expect(scale).toBeGreaterThanOrEqual(0.45);
    // and the footer's block still opens from the bottom of the column
    await page.getByTestId("first-run-pro-data").click();
    await expect(page.getByTestId("first-run-pro-data-popover")).toBeInViewport();
    await page.keyboard.press("Escape");
    // wide again but short: the column scrolls, and a scrollbar that takes room leaves nothing to join (never a gap)
    await page.setViewportSize({ width: 1400, height: 560 });
    await tabOn(page);
  });

  test("in Spanish, the column still fits a 900 px-tall window and each term stays on its line (the Codex code review #3, #4)", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { language: "es" }, ctx);
    await toPro(page);
    await expect(page.getByRole("heading", { name: "Terno da lo mejor de sí con Pro" })).toBeVisible();
    const fits = await page.getByTestId("first-run-pro-buy").evaluate((el) => {
      let box = el.parentElement;
      while (box && getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
      return box !== null && box.scrollHeight <= box.clientHeight;
    });
    expect(fits).toBe(true);
    for (const id of ["first-run-pro-terms", "first-run-pro-privacy", "first-run-pro-checkout"]) {
      const lines = await page.getByTestId(id).evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
      expect(lines, id).toBe(1);
    }
  });

  test("the Codex code review #4: a detour to Settings while the account connects still ends the setup", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-free").click();
    await addAccount(page);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const options = server.backend.options as { providers: typeof server.backend.options.providers };
    options.providers = { ...options.providers, verifyImap: () => gate };
    await page.getByTestId("imap-submit").click();
    await page.getByTestId("imap-email").focus();
    await page.keyboard.press("ControlOrMeta+Comma");
    await expect(page.getByTestId("settings-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    // back while it's still connecting: the connection is still the setup's (no second submit)
    await expect(step(page)).toHaveAttribute("data-step", "account");
    await expect(page.getByTestId("first-run-skip")).toBeDisabled();
    release();
    await expect(step(page)).toHaveCount(0);
  });

  test("plan 498: Esc on Pro is Continue without Pro, and a click outside is nothing; neither ends the setup", async ({ app: page }) => {
    await toPro(page);
    await page.mouse.click(5, 450);
    await expect(step(page)).toHaveAttribute("data-step", "pro");
    await page.keyboard.press("Escape");
    await expect(step(page)).toHaveAttribute("data-step", "account");
    await page.mouse.click(5, 450);
    await expect(step(page)).toHaveAttribute("data-step", "account");
  });

  test("plan 498: Get Pro, Back, then without it: the account ends the setup, with no purchase to wait for", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-get-pro").click();
    await expect(step(page)).toHaveAttribute("data-step", "account");
    expect(server.opened).toHaveLength(1);
    await expect(dots(page)).toHaveCount(6);
    await page.getByTestId("first-run-back").click();
    await page.getByTestId("first-run-free").click();
    await expect(dots(page)).toHaveCount(5);
    // kept over a reload
    await page.reload();
    await addAccount(page);
    await page.getByTestId("imap-submit").click();
    await expect(step(page)).toHaveCount(0);
    await expect(page.getByTestId("setup-confirm")).toHaveCount(0);
  });

  test("plan 498: paid before the account connects: either way it ends on Pro, said once the setup closes", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-get-pro").click();
    await addAccount(page);
    server.cloud!.pay();
    await page.getByTestId("imap-submit").click();
    await expect(page.getByTestId("setup-confirm").or(page.getByTestId("pro-welcome"))).toBeVisible();
    if (await page.getByTestId("setup-confirm").isVisible()) await page.getByTestId("first-run-finish").click();
    await expect(page.getByTestId("pro-welcome")).toContainText("You’re on Terno Pro");
    await expect(step(page)).toHaveCount(0);
  });

  test("plan 498: Settings opened while the account connects: the form is still connecting, and a refusal is still said", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-free").click();
    await addAccount(page);
    let refuse!: (e: Error) => void;
    let asked = 0;
    const options = server.backend.options as { providers: typeof server.backend.options.providers };
    options.providers = { ...options.providers, verifyImap: () => (asked++, new Promise<void>((_, reject) => (refuse = reject))) };
    const detour = async () => {
      await page.getByTestId("imap-email").focus();
      await page.keyboard.press("ControlOrMeta+Comma");
      await expect(page.getByTestId("settings-dialog")).toBeVisible();
    };
    // the smallest window: the form is taller than it
    await page.setViewportSize({ width: 980, height: 600 });
    await page.getByTestId("imap-submit").click();
    await expect.poll(() => asked).toBe(1);
    await detour();
    await page.keyboard.press("Escape");
    const submit = page.getByTestId("imap-submit");
    await expect(submit).toHaveAttribute("aria-busy", "true");
    await page.getByTestId("imap-password").press("Enter");
    // refused while the setup is away
    await detour();
    refuse(new Error("The server said no."));
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("add-account-error")).toContainText("The server said no.");
    await expect(page.getByTestId("add-account-error")).toBeInViewport({ ratio: 1 });
    await expect(submit).not.toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("first-run-skip")).toBeEnabled();
    expect(asked).toBe(1);
  });

  test("plan 498 (Codex's critique): connected while Settings is open, the setup is over when it closes, for good", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-free").click();
    await addAccount(page);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const options = server.backend.options as { providers: typeof server.backend.options.providers };
    options.providers = { ...options.providers, verifyImap: () => gate };
    await page.getByTestId("imap-submit").click();
    await page.getByTestId("imap-email").focus();
    await page.keyboard.press("ControlOrMeta+Comma");
    await expect(page.getByTestId("settings-dialog")).toBeVisible();
    release();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("terno:first-run"))).toBe("done");
    await page.keyboard.press("Escape");
    await expect(step(page)).toHaveCount(0);
    // the sidebar's Pro box waits for the setup to let go
    await expect(page.getByTestId("pro-offer")).toBeVisible();
  });

  test("plan 498: in a 720 px-tall window the whole offer is in view, in both languages", async ({ app: page, server }) => {
    await page.setViewportSize({ width: 1180, height: 720 });
    for (const language of ["en", "es"]) {
      await server.backend.server.invoke("settings.update", { language }, ctx);
      await page.evaluate(() => localStorage.setItem("terno:first-run", "pro"));
      await page.reload();
      await expect(step(page)).toHaveAttribute("data-step", "pro");
      for (const id of ["first-run-pro-whatMatters", "first-run-get-pro", "first-run-pro-terms", "first-run-pro-privacy", "first-run-pro-checkout", "first-run-pro-free", "first-run-free"]) await expect(page.getByTestId(id), `${language} ${id}`).toBeInViewport({ ratio: 1 });
      // each still says what it does, to a screen reader
      await expect(page.getByTestId("first-run-pro-people")).toHaveAccessibleDescription(/\S/);
      await tabOn(page, true);
    }
  });

  test("the Codex code review #5: another window's step and end reach this one", async ({ app: page }) => {
    await toPro(page);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(other.getByTestId("first-run")).toHaveAttribute("data-step", "pro");
    await other.getByTestId("first-run-free").click();
    await expect(step(page)).toHaveAttribute("data-step", "account");
    await other.getByTestId("first-run-skip").click();
    await expect(step(page)).toHaveCount(0);
    await other.close();
  });

  test("plan 307: Pro bought yearly from setup: the choice, the button and a month of it; the server is asked for yearly and its checkout opens", async ({ app: page, server }) => {
    await toPro(page);
    const cloud = server.cloud!;
    await expect(page.getByTestId("first-run-get-pro")).toHaveText("Get Pro · $11.99 a month");
    // the line under the button keeps its room unseen: choosing yearly moves nothing (the owner)
    await expect(page.getByTestId("first-run-pro-per-month")).toBeHidden();
    const before = await page.getByTestId("first-run-get-pro").boundingBox();
    await page.getByTestId("pro-interval-year").click();
    await expect(page.getByTestId("first-run-get-pro")).toHaveText("Get Pro · $94.99 a year");
    await expect(page.getByTestId("first-run-pro-per-month")).toHaveText("$7.92 a month, billed yearly");
    await expect(page.getByTestId("first-run-pro-per-month")).toBeVisible();
    expect((await page.getByTestId("first-run-get-pro").boundingBox())!.y).toBe(before!.y);
    await expect(page.getByTestId("first-run-pro-terms")).toHaveText("Full refund on request within 14 days · Cancel anytime");
    await axeBothModes(page, "[data-testid=first-run]");
    await page.getByTestId("first-run-get-pro").click();
    await expect.poll(() => server.opened).toEqual([cloud.checkoutUrl]);
    expect(cloud.calls.find((c) => c.path === "/v1/checkout")?.body).toEqual({ interval: "year", tier: "pro", revision: 1 });
  });

  test("plan 298, plan 344: Get Pro, the account, paid, Pro by itself with Terno AI, its welcome after the setup; My Account shows Pro and opens the portal", async ({ app: page, server }) => {
    const cloud = server.cloud!;
    await toPro(page);
    await page.getByTestId("first-run-get-pro").click();
    await expect(step(page)).toHaveAttribute("data-step", "account");
    expect(server.opened).toEqual(["https://checkout.creem.io/p/terno-e2e"]);
    // a purchase begun: its confirmation is a step of its own after the account
    await expect(dots(page)).toHaveCount(6);
    await addAccount(page);
    await page.getByTestId("imap-submit").click();
    await expect(step(page)).toHaveAttribute("data-step", "confirm");
    await expect(page.getByTestId("plan-pending")).toContainText("Your checkout is open in your browser");
    await expect(page.getByTestId("first-run-back")).toHaveCount(0);

    // paid in the browser (Creem's checkout completed); Check again, as the window's return would. Plan 344: Pro starts
    // by itself, with no code, and Terno AI with it
    cloud.pay();
    await page.getByTestId("plan-check").click();
    await expect(page.getByTestId("setup-pro-on")).toHaveText("Pro is on, and so is Terno AI.");
    expect(cloud.calls.map((c) => c.path)).not.toContain("/v1/auth/code");
    await axeBothModes(page, "[data-testid=first-run]");
    // the welcome waits for the setup's end
    await expect(page.getByTestId("pro-welcome")).toHaveCount(0);
    await page.getByTestId("first-run-finish").click();
    await expect(step(page)).toHaveCount(0);
    const welcome = page.getByTestId("pro-welcome");
    await expect(welcome).toContainText("You’re on Terno Pro");
    await expect(welcome).toContainText("Know who’s waiting for your reply");
    await axeBothModes(page, "[data-testid=pro-welcome]");
    await page.getByTestId("pro-welcome-start").click();
    await expect(welcome).toHaveCount(0);
    // under Pro nothing offers it
    await expect(page.getByTestId("pro-offer")).toHaveCount(0);

    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-current")).toHaveAttribute("data-tier", "pro");
    await expect(page.getByTestId("plan-current")).toContainText("Pro · renews November 21");
    // signed in as the owner's own address: the account card says it, with Sign out (plan 320's staging run)
    await expect(page.getByTestId("plan-terno-account")).toHaveCount(0);
    await expect(page.getByTestId("owner-card").getByTestId("owner-email")).toHaveText("ana@icloud.com");
    await expect(page.getByTestId("owner-card").getByTestId("plan-sign-out")).toBeVisible();
    await expect(page.getByTestId("plan-offer")).toHaveCount(0);
    await axeBothModes(page, "[data-testid=settings-dialog]");
    await page.getByTestId("plan-manage").click();
    await expect.poll(() => server.opened.at(-1)).toBe(cloud.portalUrl);
  });
});

test.describe("first-run setup: Pro bought in it (plan 501)", () => {
  // a new install hasn't been asked what it opens on (plan 207)
  test.use({ backendOptions: { empty: true, ownerClaims: true, pro: true }, design: null, firstScreen: null, today: true });

  test("the account step says the checkout is open and nothing's charged; paid, Terno opens on What matters, and doesn't ask what's been answered", async ({ app: page, server }) => {
    await toPro(page);
    await expect(page.getByTestId("first-run-checkout")).toHaveCount(0);
    await page.getByTestId("first-run-get-pro").click();
    await expect(page.getByTestId("first-run-checkout")).toContainText("Nothing is charged until then.");
    await expect(page.getByTestId("first-run-next")).toContainText("Then “What matters” fills in");
    await expect(page.getByTestId("first-run-next")).toContainText("goes through Terno’s relay, which stores none of it");
    await addAccount(page);
    await page.getByTestId("imap-submit").click();
    await expect(step(page)).toHaveAttribute("data-step", "confirm");
    // a checkout only open decides nothing (Codex's code review)
    expect((await settings(server)).firstScreen).toBeNull();
    server.cloud!.pay();
    await page.getByTestId("plan-check").click();
    await expect(page.getByTestId("setup-pro-on")).toBeVisible();
    await page.getByTestId("first-run-finish").click();
    await page.getByTestId("pro-welcome-start").click();
    await expect(page.getByTestId("pro-welcome")).toHaveCount(0);
    await expect(page.getByTestId("nav-today")).toHaveAttribute("aria-current", /.+/);
    expect((await settings(server)).firstScreen).toBe("whatMatters");
    await expect(page.getByTestId("first-screen-question")).toHaveCount(0);
  });

  test("paid before the account is added: it says the payment arrived, and asks for nothing more (Codex's code review)", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-get-pro").click();
    server.cloud!.pay();
    // as coming back to the window asks
    await server.backend.server.invoke("plan.claimStatus", {}, { clientId: "e2e", origin: "dev" });
    await expect(page.getByTestId("first-run-checkout")).toContainText("Payment received");
    await expect(page.getByTestId("first-run-checkout")).not.toContainText("charged");
  });

  test("passed over, then paid in the checkout left open, after the setup: it still opens on What matters (Codex's code review)", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-get-pro").click();
    await page.getByTestId("first-run-back").click();
    await page.getByTestId("first-run-free").click();
    await addAccount(page);
    await page.getByTestId("imap-submit").click();
    await expect(step(page)).toHaveCount(0);
    server.cloud!.pay();
    await server.backend.server.invoke("plan.claimStatus", {}, { clientId: "e2e", origin: "dev" });
    await page.getByTestId("pro-welcome-start").click();
    await expect.poll(async () => (await settings(server)).firstScreen).toBe("whatMatters");
    await expect(page.getByTestId("first-screen-question")).toHaveCount(0);
  });

  test("without Pro, nothing about the first screen is decided, and the account step says no AI reads mail", async ({ app: page, server }) => {
    await toPro(page);
    await page.getByTestId("first-run-free").click();
    await expect(page.getByTestId("first-run-checkout")).toHaveCount(0);
    await expect(page.getByTestId("first-run-next")).toContainText("No AI reads your mail");
    await addAccount(page);
    await page.getByTestId("imap-submit").click();
    await expect(step(page)).toHaveCount(0);
    expect((await settings(server)).firstScreen).toBeNull();
  });
});

// Plan 306: setup's moves. The owner's exception to the 100 ms cap, setup only (240 ms); with motion off, nothing moves.
test.describe("first-run setup: its moves (plan 306)", () => {
  test.use({ backendOptions: { empty: true, ownerClaims: true, pro: true }, design: null, reducedMotion: "no-preference" });

  /** records, from now, every setup move that plays and what it plays on (one runs 240 ms: by the time a check answers it may be over) */
  const record = (page: Page) =>
    page.evaluate(() => {
      const w = window as unknown as { __moves?: { kinds: string[]; on: Record<string, number[]>; stop: boolean } };
      if (w.__moves) w.__moves.stop = true;
      const rec = (w.__moves = { kinds: [] as string[], on: {} as Record<string, number[]>, stop: false });
      const tick = () => {
        if (rec.stop) return;
        for (const a of document.getAnimations()) {
          if (!a.id.startsWith("setup-")) continue;
          if (!rec.kinds.includes(a.id)) rec.kinds.push(a.id);
          const effect = a.effect as KeyframeEffect;
          const el = effect.target as HTMLElement;
          const row = el.closest<HTMLElement>("[data-thread-id]");
          const what = "rowAvatar" in el.dataset ? "avatar" : el.dataset.testid === "row-subject" ? "subject" : (el.dataset.setupMorph ?? (el === row ? "row" : "other"));
          const t = effect.getTiming();
          // each thing moving, with its moves' lengths (delay included)
          const lengths = (rec.on[`${"setupGhost" in el.dataset ? "old " : ""}${what}${effect.pseudoElement ?? ""}${row ? ` ${row.dataset.threadId}` : ""}`] ??= []);
          const length = Number(t.duration) + Number(t.delay ?? 0);
          if (!lengths.includes(length)) lengths.push(length);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  const moved = (page: Page) =>
    page.evaluate(() => {
      const { kinds, on } = (window as unknown as { __moves: { kinds: string[]; on: Record<string, number[]> } }).__moves;
      return { kinds, on };
    });
  /** nothing left once it's over: no animation held, no copy */
  const settled = (page: Page) => page.evaluate(() => document.getAnimations().filter((a) => a.id.startsWith("setup-")).length + document.querySelectorAll("[data-setup-ghost]").length);
  /** holds the next move `at` ms in, from its first frame, until `finish` */
  const hold = (page: Page, at: number) =>
    page.evaluate((ms) => {
      const own = Element.prototype.animate;
      Element.prototype.animate = function (this: Element, ...args: Parameters<typeof own>) {
        const a = own.apply(this, args);
        if (a.id.startsWith("setup-")) {
          a.pause();
          a.currentTime = ms;
        }
        return a;
      };
      (window as unknown as { __own: typeof own }).__own = own;
    }, at);
  const finish = async (page: Page) => {
    await page.evaluate(() => {
      Element.prototype.animate = (window as unknown as { __own: typeof Element.prototype.animate }).__own;
      for (const a of document.getAnimations()) if (a.id.startsWith("setup-")) a.finish();
    });
    await expect.poll(() => settled(page)).toBe(0);
  };

  test("the owner's jump: while the preview's lines change, only the rows move; the sidebar, the header and the open email are the same pixels throughout", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 100 }, ctx);
    await open(page);
    await goTo(page, "look");
    const boxes = await Promise.all(["aside", "[data-testid=preview-list-header]", "[data-setup-morph=reader]"].map(async (s) => (await preview(page).locator(s).boundingBox())!));
    // (a px in from each edge: the picture's edges fall between pixels)
    const still = async () => Promise.all(boxes.map(async (b) => (await page.screenshot({ animations: "allow", clip: { x: Math.ceil(b.x) + 1, y: Math.ceil(b.y) + 1, width: Math.floor(b.width) - 3, height: Math.floor(b.height) - 3 } })).toString("base64")));
    await page.evaluate(() => document.fonts.ready);
    // the step's own entrance over
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
    const before = await still();
    for (const n of [2, 0, 1]) {
      await hold(page, 60);
      await page.getByTestId(`first-run-preview-${n}`).click();
      await expect.poll(() => settled(page)).toBeGreaterThan(0);
      expect((await still()).map((shot, i) => shot === before[i]), `${n} lines, under way`).toEqual([true, true, true]);
      await finish(page);
      expect((await still()).map((shot, i) => shot === before[i]), `${n} lines, after`).toEqual([true, true, true]);
    }
  });

  test("the line that goes closes where it was; a second choice meanwhile goes on from where the rows are", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 100, previewLines: 2 }, ctx);
    await open(page);
    await goTo(page, "look");
    const second = preview(page).getByTestId("thread-row").nth(1);
    const top = async () => (await second.boundingBox())!.y;
    const words = (await second.getByTestId("row-snippet").boundingBox())!;
    const first = await top();
    await hold(page, 0);
    await page.getByTestId("first-run-preview-0").click();
    const old = second.locator("[data-setup-ghost]");
    await expect(old).toHaveCount(1);
    const was = (await old.getByTestId("row-snippet").boundingBox())!;
    expect(Math.abs(was.x - words.x)).toBeLessThan(0.1);
    expect(Math.abs(was.y - words.y)).toBeLessThan(0.1);
    expect(Math.abs((await top()) - first)).toBeLessThan(0.1);
    // partway, then another choice: its first frame is where the rows stood
    await page.evaluate(() => document.getAnimations().forEach((a) => a.id.startsWith("setup-") && (a.currentTime = 50)));
    const partway = await top();
    expect(partway).toBeLessThan(first - 5);
    await page.getByTestId("first-run-preview-1").click();
    // the new line is in, the words that were going still there, going
    await expect(second.getByTestId("row-snippet")).toHaveCount(2);
    await expect(old).toHaveCount(1);
    expect(Math.abs((await top()) - partway)).toBeLessThan(0.1);
    await finish(page);
  });

  test("List and back at once: the list closes from as far as it had opened; Pro's example that goes fades where it was, and a third choice never shows the second", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 100 }, ctx);
    await open(page);
    await goTo(page, "look");
    const clip = (selector: string) => page.locator(selector).last().evaluate((el) => parseFloat(getComputedStyle(el).clipPath.split(" ")[1] ?? "0"));
    const at = (ms: number) => page.evaluate((t) => document.getAnimations().forEach((a) => a.id.startsWith("setup-") && (a.currentTime = t)), ms);
    await hold(page, 0);
    await page.getByTestId("first-run-layout-list").click();
    await expect(preview(page)).toHaveAttribute("data-layout", "list");
    await at(50);
    const opened = await clip("[data-setup-morph=list]:not([data-setup-ghost])");
    expect(opened).toBeGreaterThan(50);
    await page.getByTestId("first-run-layout-split").click();
    await expect(preview(page)).toHaveAttribute("data-layout", "split");
    expect(Math.abs((await clip("[data-setup-ghost][data-setup-morph=list]")) - opened)).toBeLessThan(0.1);
    await finish(page);

    await goTo(page, "pro");
    const features = page.getByTestId("first-run-pro-features").getByRole("radio");
    const example = page.getByTestId("first-run-pro-preview");
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
    const was = (await example.boundingBox())!;
    await hold(page, 0);
    await features.nth(2).click();
    const copies = page.locator("[data-setup-ghost]");
    await expect(copies).toHaveCount(1);
    expect(await copies.getByTestId("first-run-pro-preview").or(copies.and(example)).first().boundingBox()).toEqual(was);
    await at(40);
    await features.nth(3).click();
    await expect(copies).toHaveCount(2);
    // the first still going, the second never seen
    expect(await copies.evaluateAll((els) => els.map((el) => Number(getComputedStyle(el).opacity) > 0))).toEqual([true, false]);
    await finish(page);
  });

  for (const [design, moves] of [["lumen", "avatar"], ["macos", "row::after"]] as const) {
    test(`a row's own shape moves with it (${design}): its ${moves === "avatar" ? "avatar, centred" : "hairline, at its foot"}`, async ({ app: page, server }) => {
      await server.backend.server.invoke("settings.update", { motionMs: 100, design }, ctx);
      await open(page);
      await goTo(page, "look");
      await expect(preview(page)).toHaveAttribute("data-design", design);
      const drawn = await preview(page).getByTestId("thread-row").count();
      await record(page);
      await page.getByTestId("first-run-preview-2").click();
      await expect.poll(async () => Object.keys((await moved(page)).on).filter((k) => k.startsWith(`${moves} `)).length).toBeGreaterThanOrEqual(drawn - 1);
      await expect.poll(() => settled(page)).toBe(0);
    });
  }

  test("the preview's lines, Split and List, and Pro's examples move inside their picture, then leave nothing behind; a Look choice repaints without remounting the picture", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 100 }, ctx);
    await open(page);
    await goTo(page, "look");
    // the preview's lines: every row but the first slides; none leaves or comes as more or fewer fit
    const rows = preview(page).getByTestId("thread-row");
    const drawn = await rows.count();
    for (const n of [2, 0]) {
      await record(page);
      await page.getByTestId(`first-run-preview-${n}`).click();
      await expect.poll(async () => Object.entries((await moved(page)).on).filter(([k]) => /^row -?\d+$/.test(k)).map(([, v]) => v)).toEqual(Array(drawn - 1).fill([240]));
      expect((await moved(page)).kinds).toEqual(["setup-lines"]);
      // with no preview the subject sits 4 px lower: it glides there with its row
      expect(Object.keys((await moved(page)).on).filter((k) => k.startsWith("subject "))).toHaveLength(n === 0 ? drawn : 0);
      await expect.poll(() => settled(page)).toBe(0);
      await expect(rows).toHaveCount(drawn);
    }

    // the list opens over the reader that goes, then the old list closes and the reader slides back in
    await record(page);
    await page.getByTestId("first-run-layout-list").click();
    await expect.poll(async () => (await moved(page)).on).toMatchObject({ list: [240], rows: [240], "old list": [108], "old reader": [240] });
    await expect.poll(() => settled(page)).toBe(0);
    await expect(preview(page)).toHaveAttribute("data-layout", "list");
    await record(page);
    await page.getByTestId("first-run-layout-split").click();
    await expect.poll(async () => (await moved(page)).on).toMatchObject({ reader: [240], rows: [240], "old list": [108, 240] });
    await expect.poll(() => settled(page)).toBe(0);
    await expect(preview(page)).toHaveAttribute("data-layout", "split");

    // the same picture, repainted (each choice remounted it, fading in from transparent: the flash)
    await preview(page).evaluate((el) => ((el as unknown as { kept: boolean }).kept = true));
    await record(page);
    await page.getByTestId("first-run-design-graphite").click();
    await expect(preview(page)).toHaveAttribute("data-design", "graphite");
    await page.getByTestId("first-run-look-dark").click();
    await expect(preview(page)).toHaveAttribute("data-mode", "dark");
    expect(await preview(page).evaluate((el) => (el as unknown as { kept?: boolean }).kept === true)).toBe(true);
    expect((await moved(page)).kinds).toEqual([]);

    // Pro's examples (once the step has slid in)
    await goTo(page, "pro");
    const features = page.getByTestId("first-run-pro-features").getByRole("radio");
    await record(page);
    await features.nth(2).click();
    await expect.poll(async () => (await moved(page)).on).toEqual({ other: [240], "old other": [108] });
    expect((await moved(page)).kinds).toEqual(["setup-pro"]);
    await expect.poll(() => settled(page)).toBe(0);
    await expect(features.nth(2)).toHaveAttribute("aria-checked", "true");
    // the example shown is the one picked
    await expect(page.getByTestId("first-run-pro-preview")).toHaveAttribute("data-feature", (await features.nth(2).getAttribute("data-testid"))!.replace("first-run-pro-", ""));
    // the tab behind the rows slides with it, on the same 240 ms, through the rows between: held halfway, then finished
    // (the choice lands in the move's update, a frame or two after the click)
    const slide = await page.getByTestId("first-run-pro-tab").evaluate(
      (tab) =>
        new Promise<{ duration: number; between: boolean; landed: number }>((done) => {
          const rows = [...tab.parentElement!.querySelectorAll<HTMLElement>("[data-feature]")];
          const from = tab.getBoundingClientRect().top;
          const to = rows.at(-1)!.getBoundingClientRect().top;
          const tick = () => {
            const move = tab.getAnimations().find((a) => (a as CSSTransition).transitionProperty === "transform");
            if (!move) return requestAnimationFrame(tick);
            move.pause();
            move.currentTime = 120;
            const top = tab.getBoundingClientRect().top;
            move.finish();
            done({ duration: Number(move.effect!.getTiming().duration), between: top > from + 1 && top < to - 1, landed: Math.round(tab.getBoundingClientRect().top - to) });
          };
          rows.at(-1)!.click();
          requestAnimationFrame(tick);
        }),
    );
    expect(slide).toEqual({ duration: 240, between: true, landed: 0 });
  });

  test("plan 544: Continue slides the step in from the right as the old one leaves to the left, each within its side; Back the other way; nothing is left", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 100 }, ctx);
    await open(page);
    await goTo(page, "matters");
    const title = () => step(page).locator("[data-setup-leaves=''] > [data-setup-slide]:not([data-setup-ghost]) h2");
    const rest = (await title().boundingBox())!.x;
    for (const [press, kind, to, side] of [["first-run-continue", "setup-next", "look", 1], ["first-run-back", "setup-back", "matters", -1]] as const) {
      await hold(page, 60);
      await page.getByTestId(press).click();
      await expect(step(page)).toHaveAttribute("data-step", to);
      // the new step on its way in, from its side; the old one a copy going the other way, clipped to the column and the pane
      expect(Math.sign((await title().boundingBox())!.x - rest)).toBe(side);
      const old = step(page).locator("[data-setup-leaves=''] > [data-setup-ghost] h2");
      expect(Math.sign((await old.boundingBox())!.x - rest)).toBe(-side);
      expect(await page.locator("[data-setup-ghost]").evaluateAll((els) => els.map((el) => el.parentElement!.getAnimations().some((a) => a.id.startsWith("setup-"))))).toEqual([true, true]);
      expect(await page.evaluate((id) => document.getAnimations().filter((a) => a.id === id).length, kind)).toBeGreaterThan(0);
      await finish(page);
      expect((await title().boundingBox())!.x).toBeCloseTo(rest, 0);
      await expect(title()).toBeFocused();
    }
  });

  test("plan 544 (Codex): pressed again halfway, the step goes on from where it was; Back twice reaches the first step; a step another window moves to comes in with its fade", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 100 }, ctx);
    await open(page);
    await goTo(page, "matters");
    const title = () => step(page).locator("[data-setup-leaves=''] > [data-setup-slide]:not([data-setup-ghost]) h2");
    const errors: Error[] = [];
    page.on("pageerror", (e) => errors.push(e));
    // Continue held 60 ms in; then Back, its own move held at its first frame: the look's words leave from where they were
    await hold(page, 60);
    await page.getByTestId("first-run-continue").click();
    await expect(step(page)).toHaveAttribute("data-step", "look");
    const was = (await title().boundingBox())!.x;
    await page.evaluate(() => { for (const a of document.getAnimations()) if (a.id === "setup-next") a.pause(); });
    await page.evaluate(() => {
      const own = (window as unknown as { __own: typeof Element.prototype.animate }).__own;
      Element.prototype.animate = function (this: Element, ...args: Parameters<typeof own>) {
        const a = own.apply(this, args);
        if (a.id === "setup-back") {
          a.pause();
          a.currentTime = 0;
        }
        return a;
      };
    });
    await page.getByTestId("first-run-back").click();
    await expect(step(page)).toHaveAttribute("data-step", "matters");
    const leaving = step(page).locator("[data-setup-leaves=''] > [data-setup-ghost] h2", { hasText: "Make it yours" });
    expect(Math.abs((await leaving.boundingBox())!.x - was)).toBeLessThanOrEqual(1);
    // and Back again, the copies still there: on to the first step
    await page.getByTestId("first-run-back").click();
    await expect(step(page)).toHaveAttribute("data-step", "welcome");
    await finish(page);
    expect(errors).toEqual([]);

    // slid to the look here, then moved on to Pro by another window: Pro fades in as before
    await goTo(page, "look");
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(other.getByTestId("first-run")).toHaveAttribute("data-step", "look");
    await other.getByTestId("first-run-continue").click();
    await expect(step(page)).toHaveAttribute("data-step", "pro");
    await expect(step(page).locator("[data-setup-leaves=''] > [data-setup-slide]:not([data-setup-ghost])")).toHaveClass(/animate-in/);
    await other.close();
  });

  test("with motion off, a choice applies at once and nothing moves", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 0 }, ctx);
    await open(page);
    await goTo(page, "look");
    await record(page);
    await page.getByTestId("first-run-preview-2").click();
    await expect(preview(page).getByTestId("thread-row").first()).toHaveCSS("height", "94px");
    await page.getByTestId("first-run-layout-list").click();
    await expect(preview(page)).toHaveAttribute("data-layout", "list");
    await page.waitForTimeout(300);
    expect(await moved(page)).toEqual({ kinds: [], on: {} });
    // and Pro's tab jumps to the row chosen
    await goTo(page, "pro");
    const tab = page.getByTestId("first-run-pro-tab");
    const slides = tab.evaluate(
      (el) =>
        new Promise<number>((done) => {
          let seen = 0;
          const started = performance.now();
          const tick = () => {
            seen += el.getAnimations().length;
            if (performance.now() - started < 400) requestAnimationFrame(tick);
            else done(seen);
          };
          requestAnimationFrame(tick);
        }),
    );
    await page.getByTestId("first-run-pro-ask").click();
    expect(await slides).toBe(0);
    await tabOn(page, true);
  });
});

// Plan 541: setup is the window, opens on the dawn through Terno's T, once, and what a step shares with the next goes there.
test.describe("first-run setup: its opening (plan 541)", () => {
  test.use({ backendOptions: { empty: true, ownerClaims: true, pro: true }, design: null, reducedMotion: "no-preference" });
  const opening = (page: Page) => page.getByTestId("setup-opening");
  const playing = (page: Page, id: string) => page.evaluate((name) => document.getAnimations().filter((a) => a.id === name).length, id);
  /** as on a new install; `held`: a move named so stops at its start, until `release` */
  async function fresh(page: Page, held?: "setup-opening" | "setup-step" | "setup-gather") {
    await page.addInitScript(() => {
      const own = Element.prototype.animate;
      Element.prototype.animate = function (this: Element, ...args: Parameters<typeof own>) {
        const a = own.apply(this, args);
        if (a.id === sessionStorage.getItem("held")) a.pause();
        return a;
      };
    });
    await page.evaluate((name) => {
      sessionStorage.setItem("held", name ?? "");
      if (name === undefined || name === "setup-opening") localStorage.removeItem("terno:first-run");
    }, held);
    await page.reload();
  }
  const release = (page: Page) =>
    page.evaluate(() => {
      sessionStorage.setItem("held", "");
      for (const a of document.getAnimations()) if (a.id.startsWith("setup-")) a.finish();
    });

  test("a new install opens on it, over the whole window, with the first step focused under it; Esc ends it and not the setup; a reload doesn't bring it back", async ({ app: page }) => {
    await fresh(page, "setup-opening");
    await expect(opening(page)).toBeVisible();
    // Windows drops a dialog by half its buttons' band: this one is the window
    await page.evaluate(() => document.documentElement.style.setProperty("--dialog-shift", "26px"));
    const window = page.viewportSize()!;
    for (const part of [opening(page), step(page)]) expect(await part.boundingBox()).toEqual({ x: 0, y: 0, ...window });
    await expect(step(page).getByRole("heading").first()).toBeFocused();
    await expect(opening(page)).toHaveAttribute("aria-hidden", "true");
    // begun as it starts: closed halfway, or in another window, it isn't seen again
    expect(await page.evaluate(() => localStorage.getItem("terno:first-run"))).toBe("welcome");
    // held down, it's still that one press
    for (let i = 0; i < 3; i++) await page.keyboard.down("Escape");
    await expect(opening(page)).toHaveCount(0);
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    await expect(step(page)).toHaveAttribute("data-step", "welcome");
    expect(await page.evaluate(() => localStorage.getItem("terno:first-run"))).toBe("welcome");
    expect(await playing(page, "setup-opening")).toBe(0);
    await page.reload();
    await expect(step(page)).toBeVisible();
    await expect(opening(page)).toHaveCount(0);
  });

  test("a press ends it, and presses nothing under it; ⌘, goes to Settings, and setup comes back at its first step", async ({ app: page }) => {
    await fresh(page, "setup-opening");
    await expect(opening(page)).toBeVisible();
    const box = (await page.getByTestId("first-run-continue").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(opening(page)).toHaveCount(0);
    await expect(step(page)).toHaveAttribute("data-step", "welcome");

    await fresh(page, "setup-opening");
    await expect(opening(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.getByTestId("tab-account")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(step(page)).toHaveAttribute("data-step", "welcome");
    await expect(opening(page)).toHaveCount(0);
  });

  test("left alone it ends by itself and leaves nothing; with motion off it's never there", async ({ app: page, server }) => {
    await fresh(page);
    await expect(opening(page)).toBeVisible();
    await expect(opening(page)).toHaveCount(0);
    expect(await playing(page, "setup-opening")).toBe(0);
    await server.backend.server.invoke("settings.update", { motionMs: 0 }, ctx);
    await fresh(page, "setup-opening");
    await expect(step(page)).toBeVisible();
    await expect(opening(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("terno:first-run"))).toBe("welcome");
  });

  test("Continue: the app's picture, the mark and the button leave from where they were, and arrive with nothing left; Back halfway goes on from there", async ({ app: page }) => {
    await fresh(page, "setup-step");
    await expect(step(page)).toBeVisible();
    const parts = { picture: preview(page), mark: page.getByTestId("first-run-mark"), button: page.getByTestId("first-run-continue") };
    const places = async () => Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([name, part]) => { const b = (await part.boundingBox())!; return [name, [b.x, b.y, b.width].map(Math.round)] as const; })));
    // scrolled to its end, what the first step showed leaves as it was
    await preview(page).getByRole("listbox").focus();
    await page.keyboard.press("End");
    const from = await places();
    await parts.button.click();
    await expect(step(page)).toHaveAttribute("data-step", "matters");
    const near = (a: Record<string, number[]>, b: Record<string, number[]>) => Object.entries(a).flatMap(([k, v]) => v.map((n, i) => Math.abs(n - b[k]![i]!))).every((d) => d <= 1);
    expect(near(await places(), from)).toBe(true);
    // what wasn't there comes in: it isn't laid over what goes
    expect(await page.getByTestId("first-run-back").evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
    expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll("[data-setup-ghost] [role=listbox]")].map((el) => el.scrollTop)))).toBeGreaterThan(0);

    // halfway, Back: from where they are, and only this step's side fading
    await page.evaluate(() => { for (const a of document.getAnimations()) if (a.id === "setup-step") a.currentTime = 100; });
    const halfway = await places();
    const drawn = (selector: string) => page.evaluate((s) => Math.round(document.querySelector(s)!.getBoundingClientRect().width), selector);
    const surface = await drawn("[data-testid=first-run] > :not([data-setup-ghost]) [data-setup-surface]");
    expect(near(halfway, from)).toBe(false);
    await page.getByTestId("first-run-back").click();
    await expect(step(page)).toHaveAttribute("data-step", "welcome");
    expect(near(await places(), halfway)).toBe(true);
    // the copy that goes with the picture is as large as the picture was
    expect(Math.abs((await drawn("[data-setup-ghost] [data-setup-surface]")) - surface)).toBeLessThanOrEqual(1);
    await expect(page.locator("[data-setup-ghost]").filter({ hasText: "Terno is an email app" })).toHaveCount(0);
    await release(page);
    await expect(page.locator("[data-setup-ghost]")).toHaveCount(0);
    expect(near(await places(), from)).toBe(true);
  });

  // plan 543
  const cards = (page: Page) => page.locator("[data-setup-gather]");
  const at = (page: Page, ms: number) => page.evaluate((to) => { for (const a of document.getAnimations()) if (a.id === "setup-gather") a.currentTime = to; }, ms);

  test("Continue: the Inbox arrives as it was, its three emails lift out of it, and each lands on its own line of “What matters”; nothing is left", async ({ app: page }) => {
    await fresh(page, "setup-gather");
    await expect(step(page)).toBeVisible();
    // another email open, far down the list: the three are there all the same
    await preview(page).getByRole("listbox").focus();
    await page.keyboard.press("End");
    await page.getByTestId("first-run-continue").click();
    await expect(cards(page)).toHaveCount(3);
    const boxes = async (of: Locator) => Object.fromEntries(await of.evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return [(el as HTMLElement).dataset.setupGather ?? (el as HTMLElement).dataset.threadId!, [b.x, b.y, b.width, b.height]]; }))) as Record<string, number[]>;
    const ids = await cards(page).evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.setupGather!));
    await expect(cards(page).filter({ hasText: "Dinner on Friday?" })).toHaveCount(1);
    await expect(cards(page).filter({ hasText: "A reminder about your account" })).toHaveCount(1);
    await expect(cards(page).filter({ hasText: "Q3 roadmap, final draft" })).toHaveCount(1);
    // each starts on its own email in the Inbox, as that row's fill
    const start = await boxes(cards(page));
    const inbox = await boxes(page.locator("[data-setup-ghost] > * [role=option][data-thread-id], [data-setup-ghost] [role=listbox] [data-thread-id]"));
    const scale = await cards(page).first().evaluate((el) => el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth);
    for (const id of ids) [6, 1, -14, -2].forEach((inset, i) => expect(Math.abs(start[id]![i]! - inbox[id]![i]! - inset * scale), `${id} ${i}`).toBeLessThanOrEqual(1));
    /** how each card is, the first down the list first, and what's under it: its email's row in the copy, its line */
    const seen = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("[data-setup-gather]")]
          .sort((a, b) => a.offsetTop - b.offsetTop)
          .map((el) => {
            const line = [...document.querySelectorAll<HTMLElement>("[data-testid=wm-item], [data-row-id]")].find((x) => x.dataset.threadId === el.dataset.setupGather && !x.closest("[data-setup-ghost]"))!;
            return { lifted: Number(getComputedStyle(el).scale) > 1.04, line: getComputedStyle(line).opacity };
          }),
      );
    // one after another, down the list; no line is there before its card
    for (const [ms, lifted] of [[100, [false, false, false]], [385, [true, false, false]], [615, [true, true, false]], [1000, [true, true, true]]] as const) {
      await at(page, ms);
      expect(await seen(), `${ms} ms`).toEqual(lifted.map((l) => ({ lifted: l, line: "0" })));
    }
    // the line under the picture is this step's from the start, and the replies aren't there yet
    await expect(page.getByTestId("first-run-hint")).toHaveText("Sample mail. Press a line to open its email.");
    await at(page, 2299);
    const lines = preview(page).locator("[data-testid=wm-item]:not([data-digest])");
    const [ends, real] = [await boxes(cards(page)), await boxes(lines)];
    for (const id of ids) ends[id]!.forEach((n, i) => expect(Math.abs(n - real[id]![i]!), `${id} ${i}`).toBeLessThanOrEqual(1));
    await release(page);
    await expect(page.locator("[data-setup-ghost]")).toHaveCount(0);
    expect(await playing(page, "setup-gather")).toBe(0);
    await expect(lines).toHaveCount(3);
    // it's the step as it always was
    await lines.filter({ hasText: "Can you make dinner" }).getByRole("button").click();
    await expect(preview(page)).toContainText("I’ll be there");
  });

  test("a press on the picture goes to the end of it, on its way there too, and presses nothing; Back, Continue and motion off", async ({ app: page, server }) => {
    const lines = preview(page).getByTestId("wm-item");
    const first = async () => { const b = (await lines.first().boundingBox())!; await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    for (const held of ["setup-gather", "setup-step"] as const) {
      await page.evaluate(() => localStorage.setItem("terno:first-run", "welcome"));
      await fresh(page, held);
      await page.getByTestId("first-run-continue").click();
      if (held === "setup-gather") await expect(cards(page)).toHaveCount(3);
      const box = (await preview(page).boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
      // (the film would stop at its start: were it to play after all, its cards would stay)
      if (held === "setup-step")
        await page.evaluate(() => {
          sessionStorage.setItem("held", "setup-gather");
          for (const a of document.getAnimations()) if (a.id === "setup-step") a.finish();
        });
      await expect(page.locator("[data-setup-ghost]")).toHaveCount(0);
      await expect(cards(page)).toHaveCount(0);
      await expect(lines).toHaveCount(4);
      // nothing opened, and the next press is an ordinary one
      await expect(preview(page).getByTestId("preview-conversation")).toHaveCount(0);
      expect(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=first-run-preview]"))).toBe(false);
      await first();
      await expect(preview(page).getByTestId("preview-conversation")).toBeVisible();
    }
    // Continue halfway goes on to the look; Back from there finds the three lines at once
    await page.evaluate(() => localStorage.setItem("terno:first-run", "welcome"));
    await fresh(page, "setup-gather");
    await page.getByTestId("first-run-continue").click();
    await expect(cards(page)).toHaveCount(3);
    await page.getByTestId("first-run-continue").click();
    await expect(step(page)).toHaveAttribute("data-step", "look");
    await expect(page.locator("[data-setup-ghost]")).toHaveCount(0);
    await page.getByTestId("first-run-back").click();
    await expect(lines).toHaveCount(4);
    await expect(cards(page)).toHaveCount(0);
    // off: straight to them, the Inbox not there even for a moment
    await server.backend.server.invoke("settings.update", { motionMs: 0 }, ctx);
    await page.evaluate(() => localStorage.setItem("terno:first-run", "welcome"));
    await fresh(page, "setup-gather");
    await expect(preview(page).getByRole("listbox")).toBeVisible();
    await page.evaluate(() => {
      const seen = ((window as unknown as { inboxes: number }).inboxes = 0);
      new MutationObserver(() => ((window as unknown as { inboxes: number }).inboxes += document.querySelectorAll("[data-step=matters] [role=listbox]").length)).observe(document.body, { childList: true, subtree: true, attributes: true });
      return seen;
    });
    await page.getByTestId("first-run-continue").click();
    await expect(lines).toHaveCount(4);
    await expect(cards(page)).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { inboxes: number }).inboxes)).toBe(0);
  });

  test("what stops it halfway: motion reduced, a resized window; a right press spends no key; Tab passes over a picture on its way", async ({ app: page }) => {
    const lines = preview(page).getByTestId("wm-item");
    const film = async (held: "setup-gather" | "setup-step") => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => localStorage.setItem("terno:first-run", "welcome"));
      await fresh(page, held);
      await page.getByTestId("first-run-continue").click();
      if (held === "setup-gather") await expect(cards(page)).toHaveCount(3);
      else await expect.poll(() => playing(page, "setup-step")).toBeGreaterThan(0);
    };
    const size = page.viewportSize()!;
    for (const stop of [() => page.emulateMedia({ reducedMotion: "reduce" }), () => page.setViewportSize({ ...size, height: size.height - 80 })]) {
      await film("setup-gather");
      await stop();
      await expect(page.locator("[data-setup-ghost]")).toHaveCount(0);
      expect(await playing(page, "setup-gather")).toBe(0);
      await expect(lines).toHaveCount(4);
    }
    await page.setViewportSize(size);

    await film("setup-gather");
    const box = (await preview(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3, { button: "right" });
    await expect(cards(page)).toHaveCount(0);
    await lines.first().getByRole("button").first().focus();
    await page.keyboard.press("Enter");
    await expect(preview(page).getByTestId("preview-conversation")).toBeVisible();

    await film("setup-step");
    await expect(step(page).getByRole("heading").first()).toBeFocused();
    const on = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.testid);
    // (the dialog hands the focus round from its start to its end)
    for (const next of ["first-run-continue", "first-run-back", "first-run-skip"]) {
      await page.keyboard.press("Shift+Tab");
      await expect.poll(on).toBe(next);
    }
    await release(page);
    await expect(lines).toHaveCount(4);
    expect(await on()).toBe("first-run-skip");
  });

  test("a window too small for the picture keeps what was opened in it; one too short for the words scrolls to Continue and Skip", async ({ app: page }) => {
    await open(page);
    const subject = preview(page).getByRole("option").nth(2);
    await subject.click();
    await expect(subject).toHaveAttribute("aria-selected", "true");
    await page.setViewportSize({ width: 700, height: 560 });
    await expect(preview(page)).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 820 });
    await expect(subject).toHaveAttribute("aria-selected", "true");
    // a 1280 px window at 300 %
    await page.setViewportSize({ width: 400, height: 240 });
    for (const id of ["first-run-continue", "first-run-skip"]) {
      await page.getByTestId(id).focus();
      await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    }
    expect(await step(page).evaluate((el) => el.scrollTop)).toBe(0);
    await page.getByTestId("first-run-continue").click();
    await expect(step(page)).not.toHaveAttribute("data-step", "welcome");
  });

  test("the look is chosen by picture: arrows go through the modes, each in its own colors", async ({ app: page }) => {
    await open(page);
    await goTo(page, "look");
    const modes = page.getByTestId("first-run-look-mode");
    await expect(modes.getByRole("radio")).toHaveCount(3);
    await page.getByTestId("first-run-look-system").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("first-run-look-light")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    // the Light tile stays light in a dark window
    const ground = (id: string) => page.getByTestId(id).locator("[data-theme]").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await ground("first-run-look-light")).not.toBe(await ground("first-run-look-dark"));
    await expect(page.getByTestId("first-run-layout-split")).toHaveAccessibleName(/Split/);
  });
});
