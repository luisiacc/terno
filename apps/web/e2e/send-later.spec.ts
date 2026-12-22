/**
 * Plan 94: send later. The clock joined to Send opens Send now, Tomorrow at
 * 8:00 and Custom; a scheduled message leaves the composer for the strip
 * above the list, where a click offers Send now, a new time or Edit message.
 * The app's clock and the backend's are E2E_NOW: Thursday Oct 22, 2026,
 * 9:30 AM in Mexico City.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { E2E_NOW } from "./constants";
import { addRecipients, expect, focusList, ingestConversation, openRow, selectThread, test, typeTime, fresh, scenario, watchWhole } from "./fixtures";

// baselines are at twice the pixels; everything else draws at one (plan 139)
test.use({ deviceScaleFactor: 2 });

const snackWith = (page: Page, text: string | RegExp) => page.locator("[data-testid=snack]").filter({ hasText: text });
const body = (page: Page) => page.getByTestId("compose-body");
const scheduled = (page: Page) => page.getByTestId("strip-scheduled");
/** Plan 175: the scheduled send in the drafts row: the row itself while it's alone there, else in the row's dropdown. */
const openScheduled = async (page: Page) => {
  if (await page.getByTestId("strip-summary").count()) await page.getByTestId("strip-summary").click();
  await scheduled(page).click();
};
const wcag = (page: Page, root: string) => new AxeBuilder({ page }).setLegacyMode().include(root).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);

/** An off switch's track against the menu it's in, each painted over what's under it as the eye sees them (a canvas reads any CSS color). */
/** A switch's knob against its track, as painted (rating round 2: on, in dark, they were the same near-white). */
async function knobContrast(control: Locator): Promise<number> {
  return control.evaluate((el) => {
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    const paint = (c: string) => { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
    // over what's under the switch: dark's off track is clear
    paint("#fff");
    const under: string[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) under.unshift(getComputedStyle(n).backgroundColor);
    const track = under.map(paint).at(-1)!;
    const knob = paint(getComputedStyle(el.querySelector("[data-slot=switch-thumb]")!).backgroundColor);
    const lum = (c: number[]) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
    const [a, b] = [lum(knob), lum(track)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

async function trackContrast(control: Locator): Promise<number> {
  return control.evaluate((el) => {
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    const paint = (c: string) => { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); };
    paint("#fff");
    const under: string[] = [];
    for (let n = el.parentElement; n; n = n.parentElement) under.unshift(getComputedStyle(n).backgroundColor);
    for (const c of under) paint(c);
    const menu = [...ctx.getImageData(0, 0, 1, 1).data];
    // dark's off track is hollow: its edge is what shows
    const { backgroundColor, borderTopColor } = getComputedStyle(el);
    paint(backgroundColor === "rgba(0, 0, 0, 0)" ? borderTopColor : backgroundColor);
    const track = [...ctx.getImageData(0, 0, 1, 1).data];
    const lum = (c: number[]) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
    const [a, b] = [lum(track), lum(menu)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

async function newMessage(page: Page, subject: string) {
  await focusList(page);
  await page.keyboard.press("c");
  await addRecipients(page, "compose-to", "ana@example.com");
  await page.getByTestId("compose-subject").fill(subject);
  await body(page).click();
  await page.keyboard.type("See you at nine.");
}

test.describe("send later", () => {
  test("send later: the clock, ⌘⇧↵ and Custom, a time that has passed", async ({ app: page, server }) => {
    await scenario("the clock: Tomorrow at 8:00 schedules it, the strip shows it at its time, Undo brings the draft back", async () => {
      await newMessage(page, "Standup notes");
      // its first open too: the choices come with the popover, no empty box first
      const whole = await watchWhole(page, "send-later-popover", "send-later-picker");
      await page.getByTestId("compose-send-later").click();
      expect(await whole()).toBe(true);
      const popover = page.getByTestId("send-later-popover");
      await expect(popover).toBeVisible();
      await expect(popover.getByTestId("send-later-now")).toContainText("Send now");
      await expect(popover.getByTestId("send-later-tomorrow")).toContainText("Tomorrow at 8:00 AM");
      await expect(popover.getByTestId("send-later-tomorrow")).toContainText("Fri, Oct 23");
      await expect(popover.getByTestId("send-later-local")).toBeVisible();
      // the first choice has the focus; arrows move through them
      await expect(popover.getByTestId("send-later-now")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(popover.getByTestId("send-later-tomorrow")).toBeFocused();
      expect((await wcag(page, "[data-testid=send-later-popover]").analyze()).violations).toEqual([]);

      await page.keyboard.press("Enter");
      await expect(snackWith(page, "Will send tomorrow at 8:00 AM")).toBeVisible();
      await expect(page.getByTestId("composer")).toHaveCount(0);
      await expect(scheduled(page)).toHaveCount(1);
      await expect(scheduled(page)).toContainText("Standup notes");
      await expect(scheduled(page).getByTestId("strip-scheduled-when")).toHaveText("Tomorrow 8:00 AM");
      // a scheduled draft isn't an editable one
      await expect(page.getByTestId("strip-item")).toHaveCount(0);

      await snackWith(page, "Will send tomorrow at 8:00 AM").getByRole("button", { name: "Undo scheduling" }).click();
      await expect(scheduled(page)).toHaveCount(0);
      await expect(page.getByTestId("composer")).toBeVisible();
      await expect(page.getByTestId("compose-subject")).toHaveValue("Standup notes");
      await expect(body(page)).toContainText("See you at nine.");
    });
    await scenario("⌘⇧↵ opens it (never sends); Custom schedules a reply at a time of your own; Send now from the strip sends it", async () => {
      await fresh(page);
      await openRow(page, 0);
      const before = await page.getByTestId("message").count();
      await page.getByTestId("quick-reply").click();
      await expect(body(page)).toBeFocused();
      await page.keyboard.type("Works for me.");
      await page.keyboard.press("Meta+Shift+Enter");
      const popover = page.getByTestId("send-later-popover");
      await expect(popover).toBeVisible();
      await expect(page.getByTestId("message")).toHaveCount(before);

      await popover.getByTestId("send-later-custom").click();
      await expect(popover.getByTestId("send-later-date")).toContainText("Fri, Oct 23");
      await typeTime(popover.getByTestId("send-later-time"), 10, 15, "AM");
      await popover.getByTestId("send-later-set").click();
      await expect(snackWith(page, "Will send tomorrow at 10:15 AM")).toBeVisible();
      await expect(page.getByTestId("composer")).toHaveCount(0);
      await expect(page.getByTestId("message")).toHaveCount(before);
      // the conversation says its reply is scheduled, above the reply bar
      await expect(page.getByTestId("reader-scheduled")).toContainText("Reply scheduled");
      await expect(page.getByTestId("reader-scheduled")).toContainText("Tomorrow at 10:15 AM");

      await openScheduled(page);
      const strip = page.getByTestId("scheduled-popover");
      await expect(strip.getByTestId("send-later-current")).toHaveText("Sends tomorrow at 10:15 AM");
      expect((await wcag(page, "[data-testid=scheduled-popover]").analyze()).violations).toEqual([]);
      await strip.getByTestId("send-later-now").click();
      await expect(scheduled(page)).toHaveCount(0);
      await expect(page.getByTestId("message")).toHaveCount(before + 1);
      await expect(page.getByTestId("reader-scheduled")).toHaveCount(0);
    });
    await scenario("a time that has passed can't be scheduled; Edit message makes it a draft again, opened", async () => {
      await fresh(page);
      await newMessage(page, "Budget");
      await page.getByTestId("compose-send-later").click();
      const popover = page.getByTestId("send-later-popover");
      await popover.getByTestId("send-later-custom").click();
      await popover.getByTestId("send-later-date").click();
      await page.getByTestId("send-later-calendar").getByRole("button", { name: /October 22/ }).click();
      await typeTime(popover.getByTestId("send-later-time"), 9, 0, "AM");
      await expect(popover.getByTestId("send-later-past")).toHaveText("Pick a time in the future.");
      await expect(popover.getByTestId("send-later-set")).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);

      await page.getByTestId("compose-send-later").click();
      await page.getByTestId("send-later-popover").getByTestId("send-later-tomorrow").click();
      await expect(page.getByTestId("drafts-strip")).toContainText(/scheduled|Budget/);
      await openScheduled(page);
      // a new message has nobody to wait for: its menu has no Don't send if they reply (plan 435, the owner's pick B1)
      await expect(page.getByTestId("scheduled-popover").getByTestId("send-later-unless-reply-switch")).toHaveCount(0);
      await page.getByTestId("scheduled-popover").getByTestId("send-later-edit").click();
      await expect(scheduled(page)).toHaveCount(0);
      await expect(page.getByTestId("composer")).toBeVisible();
      await expect(page.getByTestId("compose-subject")).toHaveValue("Budget");
    });
    await scenario("plan 435: a reply can wait for an answer: Don't send if they reply, remembered; the strip and the reader say so; a new message has no such choice", async () => {
      await fresh(page);
      await page.evaluate(() => localStorage.removeItem("terno:send-unless-reply"));
      await openRow(page, 0);
      await page.getByTestId("quick-reply").click();
      await expect(body(page)).toBeFocused();
      await page.keyboard.type("Any news?");
      await expect(body(page)).toContainText("Any news?");
      await page.keyboard.press("Meta+Shift+Enter");
      const popover = page.getByTestId("send-later-popover");
      const unless = popover.getByTestId("send-later-unless-reply-switch");
      await expect(unless).toHaveAttribute("aria-checked", "false");
      await expect(unless).toHaveAccessibleName("Don’t send if they reply");
      // set before a time is picked, so first, above the times; one line under it says what happens (rating round 2)
      expect((await unless.boundingBox())!.y).toBeLessThan((await popover.getByTestId("send-later-now").boundingBox())!.y);
      await expect(popover.getByTestId("send-later-unless-reply-hint")).toHaveText("If anyone replies, it returns to Drafts.");
      await expect(unless).toHaveAccessibleDescription("If anyone replies, it returns to Drafts.");
      // reached with the arrows, as the choices are (the first of them: ↑ from Send now); Space turns it, the popover stays.
      // The menu still opens on Send now, as before
      await expect(popover.getByTestId("send-later-now")).toBeFocused();
      // the mail's keys wait while it's open: ⌫ and e reach neither the conversation nor the draft (Codex's code review)
      const subject = await page.getByTestId("reader-subject").textContent();
      await page.keyboard.press("Backspace");
      await page.keyboard.press("e");
      await expect(popover.getByTestId("send-later-now")).toBeFocused();
      await expect(page.getByTestId("reader-subject")).toHaveText(subject!);
      await page.keyboard.press("ArrowUp");
      await expect(unless).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(popover.getByTestId("send-later-custom")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(unless).toBeFocused();
      // the keyboard's place shows on its row as on the times (the menu was opened with a shortcut: no Tab), in both modes;
      // off, its track holds 3:1 against the menu (the UI rating)
      const row = popover.getByTestId("send-later-unless-reply-row");
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        // lit: a fill of its own, not the menu's (Codex's code review: the accent is the popover in some palettes)
        const [lit, menu] = [await row.evaluate((el) => getComputedStyle(el).backgroundColor), await popover.evaluate((el) => getComputedStyle(el).backgroundColor)];
        expect(lit).not.toMatch(/^rgba\(0, 0, 0, 0\)$|^transparent$/);
        expect(lit).not.toBe(menu);
        expect(await trackContrast(unless)).toBeGreaterThanOrEqual(3);
        expect(await knobContrast(unless)).toBeGreaterThanOrEqual(3);
      }
      // and in a palette whose accent is the popover's own color
      const theme = await page.evaluate(() => { const was = document.documentElement.dataset.theme; document.documentElement.dataset.theme = "gruvbox-dark"; return was; });
      const fills = () => Promise.all([row, popover].map((l) => l.evaluate((el) => getComputedStyle(el).backgroundColor)));
      await expect.poll(async () => { const [lit, menu] = await fills(); return lit !== menu; }).toBe(true);
      expect(await trackContrast(unless)).toBeGreaterThanOrEqual(3);
      await page.evaluate((was) => { document.documentElement.dataset.theme = was; }, theme);
      await page.emulateMedia({ colorScheme: "light" });
      await page.keyboard.press("Space");
      await expect(unless).toHaveAttribute("aria-checked", "true");
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        expect((await wcag(page, "[data-testid=send-later-popover]").analyze()).violations).toEqual([]);
        // The checked thumb must remain distinct from its track in both modes.
        expect(await knobContrast(unless)).toBeGreaterThanOrEqual(3);
        expect(await unless.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe("none");
        expect(await trackContrast(unless)).toBeGreaterThanOrEqual(3);
      }
      await page.emulateMedia({ colorScheme: "light" });
      await popover.getByTestId("send-later-tomorrow").click();
      await expect(snackWith(page, "Will send tomorrow at 8:00 AM unless they reply")).toBeVisible();
      // one short form and one time format wherever it's described: the snack, the reader, the strip, the picker
      await expect(page.getByTestId("reader-scheduled")).toContainText("Reply scheduled·Tomorrow at 8:00 AM·unless they reply");
      await expect(page.getByTestId("reader-scheduled")).toHaveAccessibleName(/sends tomorrow at 8:00 AM unless they reply$/);
      // (other drafts from the scenarios before: the row is in the strip's dropdown)
      if (await page.getByTestId("strip-summary").count()) await page.getByTestId("strip-summary").click();
      await expect(scheduled(page).getByTestId("strip-scheduled-when")).toHaveText("Tomorrow 8:00 AM · if no reply");
      await scheduled(page).click();
      await expect(page.getByTestId("scheduled-popover").getByTestId("send-later-current")).toHaveText("Sends tomorrow at 8:00 AM unless they reply");
      await page.keyboard.press("Escape");

      // the owner's pick B1: the scheduled reply's own menu (the reader's line) turns its condition in place, first, as in
      // the composer's picker (rating round 2); the menu stays open, and its header, the reader's line and the strip follow.
      // The line says a menu opens there at rest: a chevron (rating round 2)
      await expect(page.getByTestId("reader-scheduled-chevron")).toBeVisible();
      await page.getByTestId("reader-scheduled").click();
      const menu = page.getByTestId("scheduled-popover");
      const own = menu.getByTestId("send-later-unless-reply-switch");
      await expect(own).toHaveAttribute("aria-checked", "true");
      await expect(own).toHaveAccessibleName("Don’t send if they reply");
      expect((await own.boundingBox())!.y).toBeLessThan((await menu.getByTestId("send-later-now").boundingBox())!.y);
      await expect(menu.getByTestId("send-later-unless-reply-hint")).toBeVisible();
      // it opens with no row lit: a Return sends nothing (rating round 2: it opened on Send now)
      await expect(menu.getByTestId("send-later-picker")).toBeFocused();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Space");
      // nor does it reach the app's shortcuts behind the menu (Return opened the next conversation; ⌫ would trash it,
      // Codex's code review)
      await page.keyboard.press("Backspace");
      await page.keyboard.press("e");
      await expect(menu.getByTestId("send-later-picker")).toBeFocused();
      await expect(page.getByTestId("reader-scheduled")).toBeVisible();
      expect(await server.backend.store.scheduled.list()).toHaveLength(1);
      // the arrows go in from there: ↓ the first choice (the switch), ↑ from it the last (Edit message), ↓ back
      await page.keyboard.press("ArrowDown");
      await expect(own).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(menu.getByTestId("send-later-edit")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(own).toBeFocused();
      await page.keyboard.press("Space");
      await expect(own).toHaveAttribute("aria-checked", "false");
      await expect(own).toBeFocused();
      await expect(menu).toBeVisible();
      await expect(menu.getByTestId("send-later-current")).toHaveText("Sends tomorrow at 8:00 AM");
      await expect(page.getByTestId("reader-scheduled")).toContainText("Reply scheduled·Tomorrow at 8:00 AM");
      await expect(page.getByTestId("reader-scheduled")).not.toContainText("unless they reply");
      await expect.poll(async () => (await server.backend.store.scheduled.list()).map((x) => x.unlessAfter)).toEqual([null]);
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        expect((await wcag(page, "[data-testid=scheduled-popover]").analyze()).violations).toEqual([]);
      }
      await page.emulateMedia({ colorScheme: "light" });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(page.getByTestId("reader-scheduled")).toBeFocused();
      // the strip followed; its own row's menu turns it back on, and the strip and the reader follow again
      if (await page.getByTestId("strip-summary").count()) await page.getByTestId("strip-summary").click();
      await expect(scheduled(page).getByTestId("strip-scheduled-when")).toHaveText("Tomorrow 8:00 AM");
      await scheduled(page).click();
      await menu.getByTestId("send-later-unless-reply-switch").click();
      await expect(menu.getByTestId("send-later-unless-reply-switch")).toHaveAttribute("aria-checked", "true");
      await expect(menu.getByTestId("send-later-current")).toHaveText("Sends tomorrow at 8:00 AM unless they reply");
      await expect(page.getByTestId("reader-scheduled")).toContainText("Reply scheduled·Tomorrow at 8:00 AM·unless they reply");
      await expect.poll(async () => (await server.backend.store.scheduled.list()).map((x) => x.unlessAfter === null)).toEqual([false]);
      await page.keyboard.press("Escape");
      if (await page.getByTestId("strip-summary").count()) await page.getByTestId("strip-summary").click();
      await expect(scheduled(page).getByTestId("strip-scheduled-when")).toHaveText("Tomorrow 8:00 AM · if no reply");
      await page.keyboard.press("Escape");
      // the remembered choice for the next reply is the composer's own: the switch here left it as it was
      expect(await page.evaluate(() => localStorage.getItem("terno:send-unless-reply"))).toBe("1");

      // remembered on this device for the next reply; a new message never offers it
      await newMessage(page, "Budget");
      await page.getByTestId("compose-send-later").click();
      await expect(page.getByTestId("send-later-popover").getByTestId("send-later-unless-reply-switch")).toHaveCount(0);
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => localStorage.getItem("terno:send-unless-reply"))).toBe("1");
      await page.evaluate(() => localStorage.removeItem("terno:send-unless-reply"));
    });
  });

  test("plan 435 (the UI rating): alone in the strip, a long subject gives way: the time and “if no reply” read whole at 1440 and 1100 px, the subject keeping room", async ({ app: page, server }) => {
    const subject = "Signed contract for the Lisbon project and the revised schedule for the second phase of the work";
    const thread = await ingestConversation(server, { subject, count: 2, now: E2E_NOW });
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await selectThread(page, thread, `subject:"Signed contract for the Lisbon"`);
    await page.getByTestId("quick-reply").click();
    await expect(body(page)).toBeFocused();
    await page.keyboard.type("Any news?");
    await page.keyboard.press("Meta+Shift+Enter");
    const popover = page.getByTestId("send-later-popover");
    const unless = popover.getByTestId("send-later-unless-reply-switch");
    if ((await unless.getAttribute("aria-checked")) !== "true") await unless.click();
    await popover.getByTestId("send-later-tomorrow").click();
    // the strip hides while searching: the cleared query shows it, with this reply alone in it
    await page.getByTestId("search-input").fill("");
    await expect(scheduled(page)).toHaveCount(1);
    const when = scheduled(page).getByTestId("strip-scheduled-when");
    for (const width of [1440, 1100]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(when).toHaveText("Tomorrow 8:00 AM · if no reply");
      // the subject keeps room to be told apart (rating round 2: "Re: Si…" at 1100, now "Re: Signed co…")
      expect(await scheduled(page).locator("span.font-medium").evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(96);
      // whole: nothing cut off, and inside the row; it's the subject that ends in "…"
      // (to the sub-pixel: a sliver short shows the ellipsis, which scrollWidth's whole pixels don't see)
      expect(await when.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width - el.getBoundingClientRect().width; })).toBeLessThanOrEqual(0.01);
      const [w, row] = [(await when.boundingBox())!, (await scheduled(page).boundingBox())!];
      expect(w.x + w.width).toBeLessThanOrEqual(row.x + row.width);
      expect(await scheduled(page).locator("span.font-medium").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    }
    await page.evaluate(() => localStorage.removeItem("terno:send-unless-reply"));
  });

  test("with nobody to send to, the outlined halves keep the group's corners, so a focus ring inside one isn't clipped (plan 173, Codex review)", { tag: "@design" }, async ({ app: page }) => {
    await focusList(page);
    await page.keyboard.press("c");
    const corners = await page.getByTestId("compose-send-group").evaluate((g) => {
      const r = (el: Element, k: string) => getComputedStyle(el).getPropertyValue(k);
      return [r(g, "border-top-left-radius"), r(g.querySelector("[data-testid=compose-send]")!, "border-top-left-radius"), r(g.querySelector("[data-testid=compose-send-later]")!, "border-top-right-radius")];
    });
    expect(new Set(corners).size, corners.join(" ")).toBe(1);
  });

  test("Send and the clock are one filled shape: no seam, a hairline that hides on hover or open, a ring Tab can see", { tag: "@design" }, async ({ app: page }) => {
    await newMessage(page, "Seam");
    const group = page.getByTestId("compose-send-group");
    const send = page.getByTestId("compose-send");
    const clock = page.getByTestId("compose-send-later");
    const style = (l: typeof send, pseudo?: string) =>
      l.evaluate((el, p) => {
        const s = getComputedStyle(el, p);
        return { bg: s.backgroundColor, border: `${s.borderLeftWidth} ${s.borderRightWidth}`, opacity: s.opacity, content: s.content, width: s.width, height: s.height, shadow: s.boxShadow };
      }, pseudo);
    const token = (name: string) =>
      page.evaluate((n) => {
        const probe = document.body.appendChild(document.createElement("span"));
        probe.style.color = `var(--${n})`;
        const c = getComputedStyle(probe).color;
        probe.remove();
        return c;
      }, name);
    const divider = async () => (await style(clock, "::before")).opacity;

    // the group paints the fill; the halves are clear and borderless, so nothing shows through where they meet
    expect((await style(group)).bg).not.toBe("rgba(0, 0, 0, 0)");
    for (const half of [send, clock]) expect(await style(half)).toMatchObject({ bg: "rgba(0, 0, 0, 0)", border: "0px 0px" });
    const [s, c] = [await send.boundingBox(), await clock.boundingBox()];
    expect(Math.abs(s!.x + s!.width - c!.x)).toBeLessThan(0.5);
    // at rest the divider paints: a short line in a real color
    const line = await style(clock, "::before");
    expect(line).toMatchObject({ content: '""', opacity: "1" });
    expect(line.bg).not.toBe("rgba(0, 0, 0, 0)");
    expect(parseFloat(line.width)).toBeGreaterThan(0);
    expect(parseFloat(line.height)).toBeGreaterThan(0);
    expect(parseFloat(line.height)).toBeLessThan(c!.height);
    await expect(group).toHaveScreenshot("send-group-rest.png");

    // hovering either half takes the line away and fills that half
    await send.hover();
    await expect.poll(divider).toBe("0");
    await expect.poll(async () => (await style(send)).bg).toBe(await token("primary-hover"));
    await clock.hover();
    await expect.poll(divider).toBe("0");
    await expect.poll(async () => (await style(clock)).bg).toBe(await token("primary-hover"));
    await expect(group).toHaveScreenshot("send-group-clock-hover.png");
    // and the open picker keeps it away with the pointer gone
    await clock.click();
    await expect(page.getByTestId("send-later-popover")).toBeVisible();
    await page.mouse.move(0, 0);
    await expect.poll(divider).toBe("0");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("send-later-popover")).toHaveCount(0);
    await expect.poll(divider).toBe("1");

    // the group clips, so Tab's ring is drawn inside each half, in the text's color
    const ink = await token("primary-foreground");
    await send.focus();
    await page.keyboard.press("Tab");
    await expect(clock).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute("data-focus-ring", "");
    for (const half of [clock, send]) {
      if (half === send) await page.keyboard.press("Shift+Tab");
      await expect(half).toBeFocused();
      const ring = (await style(half)).shadow;
      expect(ring).toContain("inset");
      expect(ring).toContain(ink);
    }
  });
});
