/**
 * Plan 475: Calendar. Off by default (no switch, its keys do nothing); on in Settings → Calendar, the sidebar's switch,
 * ⌘2 / ⌘1 and g c / g m go between Mail and Calendar, and Mail is where it was. An event made with c, named and saved,
 * shows in Day, Week, Month and List; Delete removes it and ⌘Z puts it back exactly. In a reply, the palette's Insert free
 * times… puts a free stretch of this week at the caret, as text. Guests added to it are told only by Send invitations
 * (stage 6), and deleting it then asks whether to tell them. Stage 5: what syncing between devices says shows (its answers
 * stubbed on the backend: a second device's sync is the backend's own tests').
 */
import type { Locator, Page } from "@playwright/test";
import { seedDemo, seedDemoCalendar } from "@terno/backend";
import { draftOf } from "@terno/client/calendar/editing";
import { msg } from "@terno/store/conformance";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, focusList, fresh, openRow, scenario, selectedId, test } from "./fixtures";

/** a line of the event's card, opened (plan 531) */
async function detail(page: Page, name: string) {
  const line = page.getByTestId(name === "options" ? "calendar-options" : "calendar-section-" + name);
  await expect(line).toBeVisible();
  if (await line.getAttribute("aria-expanded") !== "true") await line.click();
  await expect(line).toHaveAttribute("aria-expanded", "true");
}

/** ⋯ in the event's card, and one of its things */
async function more(page: Page, item: "calendar-menu-options" | "calendar-email-guests" | "calendar-email-details" | "calendar-delete") {
  await page.getByTestId("calendar-more-actions").click();
  await page.getByTestId(item).click();
  await expect(page.getByTestId("calendar-card-menu")).toHaveCount(0);
}

/** Repeat and availability: its line when something is set, else ⋯ */
async function scheduling(page: Page) {
  if (!await page.getByTestId("calendar-options").isVisible()) await more(page, "calendar-menu-options");
  await detail(page, "options");
}

const SHOTS = process.env.CALENDAR_SHOTS;

const titleInset = (event: Locator) => event.evaluate((el) => {
  const style = getComputedStyle(el);
  return parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
});

/** stage 5: the backend's calendar sync, its answers stubbed for a scenario and put back after */
type SyncStub = Record<"conflictOf" | "info" | "resolve" | "retry", unknown>;
async function stubbed(server: { backend: unknown }, stubs: Partial<SyncStub>, run: () => Promise<void>): Promise<void> {
  const sync = (server.backend as { calendarSync: SyncStub }).calendarSync;
  const was = Object.fromEntries(Object.keys(stubs).map((k) => [k, sync[k as keyof SyncStub]]));
  Object.assign(sync, stubs);
  try {
    await run();
  } finally {
    Object.assign(sync, was);
  }
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}-light.png` });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.screenshot({ path: `${SHOTS}/${name}-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
};

async function holdCalendarRange(backend: unknown, run: (release: () => void) => Promise<void>) {
  const service = (backend as { calendar: { range(...args: unknown[]): Promise<unknown> } }).calendar;
  const original = service.range;
  let release!: () => void;
  const delay = new Promise<void>((resolve) => { release = resolve; });
  service.range = async (...args) => {
    await delay;
    return original.apply(service, args);
  };
  try {
    await run(release);
  } finally {
    release();
    service.range = original;
  }
}

test.describe("calendar", () => {
  test("off by default; on in Settings; Mail or Calendar keeps Mail's place; an event made, shown in every view, deleted and undone", async ({ app: page, server }) => {
    const surface = page.getByTestId("calendar-surface");
    const events = page.getByTestId("calendar-event");

    await scenario("off by default: no switch, and ⌘2 stays in Mail", async () => {
      await expect(page.getByTestId("surface-switch")).toHaveCount(0);
      await page.keyboard.press("Meta+2");
      await expect(surface).toHaveCount(0);
    });

    const opened = await openRow(page, 1);

    await scenario("turned on in Settings → Calendar", async () => {
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-calendar").click();
      await expect(page.getByTestId("calendar-use")).not.toBeChecked();
      await expect(page.getByTestId("calendar-use-row")).toContainText("Off");
      await expect(page.getByTestId("calendar-list")).toHaveCount(0);
      await page.getByTestId("calendar-use").click();
      await expect(page.getByTestId("calendar-use-row")).toContainText("On");
      await expect(page.getByTestId("calendar-defaults")).toContainText("Week starts on");
      // the Terno calendar made for it
      await expect(page.getByTestId("calendar-list").locator("[data-testid^=calendar-item-]").first()).toBeVisible();
      const target = page.getByTestId("calendar-import-target");
      await expect(target).toBeVisible();
      const name = await target.innerText();
      await expect(page.getByTestId("calendar-list").getByRole("switch").first()).toHaveAccessibleName(`Show ${name} in Calendar`);
      const file = { name: "coffee.ics", mimeType: "text/calendar", buffer: Buffer.from([
        "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:coffee@example.test",
        "DTSTART:20261230T120000Z", "DTEND:20261230T130000Z", "SUMMARY:Coffee", "END:VEVENT", "END:VCALENDAR", "",
      ].join("\r\n")) };
      const input = page.getByTestId("calendar-import-file");
      await input.setInputFiles(file);
      await expect(page.getByTestId("calendar-import-review")).toContainText(name);
      await expect(page.getByTestId("calendar-import-preview")).toContainText("Coffee");
      await expect(page.getByTestId("calendar-import-preview")).not.toContainText("DTSTART");
      await shot(page, "import-review");
      await page.getByTestId("calendar-import-review").getByRole("button", { name: "Import events" }).click();
      await expect(page.getByText(`Added 1 event to ${name}`, { exact: true }).first()).toBeVisible();
      await input.setInputFiles(file);
      await expect(page.getByTestId("calendar-import-review")).toContainText(name);
      await page.getByTestId("calendar-import-review").getByRole("button", { name: "Import events" }).click();
      await expect(page.getByText(`No changes to ${name}. Previously imported events aren’t duplicated.`, { exact: true }).first()).toBeVisible();
      // the sidebar's menu for a calendar is here too: Rename, its color, Delete; and Add calendars under the list
      const more = page.locator("[data-testid^=calendar-more-]").first();
      const menu = page.getByTestId("calendar-item-menu");
      await more.click();
      await shot(page, "settings-calendar-menu");
      await menu.getByRole("menuitemradio", { name: "Violet" }).click();
      await more.click();
      await expect(menu.getByRole("menuitemradio", { name: "Violet" })).toBeChecked();
      await menu.getByRole("menuitem", { name: "Rename" }).click();
      const nameField = page.locator("[data-testid^=calendar-name-]").first();
      await nameField.fill("Discard this name");
      await nameField.press("Escape");
      await expect(more).toBeFocused();
      await expect(target).toHaveText(name);
      const adding = page.getByTestId("settings-calendar-add");
      await adding.click();
      const add = page.getByTestId("calendar-add-dialog");
      await add.getByRole("button", { name: "New calendar" }).click();
      await add.getByRole("textbox").fill("Climbing");
      await add.getByRole("button", { name: "Create" }).click();
      await expect(add).toHaveCount(0);
      await expect(adding).toBeFocused();
      const climbing = page.getByTestId("calendar-list").locator("[data-testid^=calendar-item-]").filter({ hasText: "Climbing" });
      await climbing.getByRole("button", { name: /^More for/ }).click();
      await menu.getByRole("menuitem", { name: "Delete calendar" }).click();
      await page.getByTestId("calendar-delete-dialog").getByRole("button", { name: "Delete calendar" }).click();
      await expect(climbing).toHaveCount(0);
      await expect(adding).toBeFocused();
      const defaults = page.getByTestId("calendar-defaults");
      await defaults.getByRole("button", { name: /Calendar defaults/ }).click();
      // all of it comes into view, not only its heading
      await expect(defaults.getByRole("combobox", { name: "Event time zone" })).toBeInViewport({ ratio: 1 });
      await shot(page, "defaults");
      await defaults.getByRole("button", { name: /Calendar defaults/ }).click();
      await shot(page, "settings");
      await axeBothModes(page, "[data-testid=settings-dialog]");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("surface-switch")).toBeVisible();
      await expect(page.getByTestId("surface-mail")).toHaveText("Mail");
      await expect(page.getByTestId("surface-calendar")).toHaveAccessibleName("Calendar");
    });

    await scenario("the switch shows Calendar over Mail; ⌘1 and g c / g m switch; Mail is as it was", async () => {
      await page.getByTestId("surface-calendar").click();
      await expect(surface).toBeVisible();
      await expect(surface.getByTestId("surface-calendar")).toHaveText("Calendar");
      await expect(surface.getByTestId("calendar-today")).toBeFocused();
      await expect(page.getByTestId("calendar-time-grid")).toBeVisible();
      // Mail under it paints nothing, not even a part that sets its own visibility (an open fold) through a translucent window
      await expect(page.locator("[data-covered-by-calendar]")).toHaveCSS("opacity", "0");
      await expect(page.getByTestId("calendar-range")).not.toBeEmpty();
      await page.keyboard.press("Meta+1");
      await expect(surface).toHaveCount(0);
      expect(await selectedId(page)).toBe(opened);
      await page.keyboard.press("g");
      await page.keyboard.press("c");
      await expect(surface).toBeVisible();
      await page.keyboard.press("g");
      await page.keyboard.press("m");
      await expect(surface).toHaveCount(0);
      expect(await selectedId(page)).toBe(opened);
      await page.keyboard.press("Meta+2");
      await expect(surface).toBeVisible();
    });

    await scenario("c makes an event: named, saved with Enter, shown in the week", async () => {
      const focusedOnMount = await page.evaluateHandle(() => {
        let focused = false;
        const observer = new MutationObserver(() => {
          const field = document.querySelector("[data-testid=calendar-title]");
          if (!field) return;
          observer.disconnect();
          focused = document.activeElement === field;
        });
        observer.observe(document.body, { childList: true, subtree: true });
        return () => focused;
      });
      await page.keyboard.press("c");
      const title = page.getByTestId("calendar-title");
      await title.waitFor();
      await page.keyboard.type("Design review");
      expect.soft(await focusedOnMount.evaluate((read) => read())).toBe(true);
      await expect(title).toBeFocused();
      await expect(title).toHaveValue("Design review");
      await expect(page.getByTestId("calendar-keep")).toHaveText("Add event");
      await shot(page, "new-event");
      await title.press("Enter");
      await expect(page.getByTestId("calendar-detail-title")).toHaveText("Design review");
      await expect(surface.getByTestId("snack-message")).toHaveText("Added “Design review”");
      await expect(page.getByTestId("calendar-now")).toHaveCSS("z-index", "auto");
      await expect(surface.getByTestId("snack-action")).toBeVisible();
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(1);
      await expect(events.filter({ hasText: "Design review" })).toHaveAttribute("data-selected", "true");
      await shot(page, "week-inspector");
      await page.setViewportSize({ width: 1100, height: 700 });
      await shot(page, "week-compact");
      // Saving replaces the preview. After a resize the card must still touch the real event.
      await expect.poll(async () => {
        const card = (await page.getByTestId("calendar-inspector").boundingBox())!;
        const button = (await events.filter({ hasText: "Design review" }).boundingBox())!;
        return Math.min(Math.abs(card.x - button.x - button.width), Math.abs(button.x - card.x - card.width));
      }).toBeLessThan(20);
      await expect(page.getByTestId("calendar-sidebar").getByRole("checkbox").first()).toBeVisible();
      await expect(page.getByTestId("calendar-inspector")).toHaveAttribute("role", "dialog");
      const timed = events.filter({ hasText: "Design review" });
      await expect.poll(() => timed.evaluate((el) => el.scrollHeight <= el.clientHeight && Array.from(el.children).every((child) => child.scrollHeight <= child.clientHeight || child.classList.contains("sr-only")))).toBe(true);
      await page.setViewportSize({ width: 1440, height: 900 });
      await axeBothModes(page, "[data-testid=calendar-surface]");
      await page.getByTestId("calendar-day-column").first().click({ position: { x: 8, y: 760 } });
      await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
      const block = events.filter({ hasText: "Design review" });
      await expect(block).toHaveCSS("border-width", "0px");
      const inset = await titleInset(block);
      // Drag inside the same day and time slot, leaving the appointment in place.
      await block.hover();
      const box = (await block.boundingBox())!;
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2);
      await expect(page.getByTestId("calendar-ghost")).toBeVisible();
      const draggingInset = await titleInset(block);
      await page.mouse.up();
      expect(draggingInset).toBe(inset);
      // The first real move after creating and closing an event must survive the save and reread.
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await page.keyboard.press("Meta+,");
      await page.getByTestId("tab-calendar").click();
      const work = page.getByTestId("calendar-list").locator("[data-testid^=calendar-item-]").first();
      await work.getByRole("button", { name: /^More for/ }).click();
      await page.getByTestId("calendar-item-menu").getByRole("menuitem", { name: "Rename" }).click();
      const rename = work.getByRole("textbox");
      await rename.fill("Work");
      await rename.press("Enter");
      await expect(work.getByRole("switch")).toHaveAccessibleName(/Show Work/);
      await work.getByRole("switch").click();
      await expect(block).toHaveCount(0);
      await work.getByRole("switch").click();
      await page.keyboard.press("Escape");
      await expect(block).toHaveAccessibleDescription(/Work/);
      await block.hover();
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 24, { steps: 4 });
      const ghost = page.getByTestId("calendar-ghost");
      await expect(ghost).toBeInViewport();
      const target = (await ghost.boundingBox())!;
      await page.mouse.up();
      await expect(surface.getByTestId("snack-message")).toHaveText(/^Moved to .*10:30.*11:30.*Design review/);
      await expect.poll(async () => (await block.boundingBox())?.y).toBe(target.y);
      await page.keyboard.press("Meta+z");
      await expect.poll(async () => (await block.boundingBox())?.y).toBe(box.y);
      await page.emulateMedia({ colorScheme: "light" });
      await block.press("Enter");
      await expect(page.getByTestId("calendar-edit")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(title).toBeFocused();
      await expect(block).not.toHaveCSS("box-shadow", "none");
      expect(await titleInset(block)).toBe(inset);
      await title.press("Escape");
      await expect(block).toBeFocused();
    });

    await scenario("Day, Month and List show it too", async () => {
      for (const [key, testId] of [["d", "calendar-time-grid"], ["m", "calendar-month"], ["l", "calendar-agenda"]] as const) {
        await page.keyboard.press(key);
        await expect(page.getByTestId(testId)).toBeVisible();
        await expect(page.getByTestId(testId).getByTestId("calendar-event").filter({ hasText: "Design review" })).toHaveCount(1);
        // Day lists the day's events beside its hours
        if (key === "d") await expect(page.getByTestId("calendar-day-list").getByTestId("calendar-event").filter({ hasText: "Design review" })).toHaveCount(1);
        if (key !== "d") await shot(page, key === "m" ? "month" : "list");
        if (key === "m") {
          const review = events.filter({ hasText: "Design review" });
          await review.click();
          await expect(page.getByTestId("calendar-inspector")).toBeVisible();
          await page.setViewportSize({ width: 1100, height: 800 });
          await expect.poll(() => review.evaluate((el) => {
            const time = el.lastElementChild!;
            const title = time.previousElementSibling!;
            return title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight
              && time.getBoundingClientRect().width > 0 && time.getBoundingClientRect().top === title.getBoundingClientRect().top;
          })).toBe(true);
          await shot(page, "month-compact");
          await page.keyboard.press("Escape");
          await page.setViewportSize({ width: 1440, height: 900 });
        }
      }
      await page.keyboard.press("w");
      await shot(page, "week");
    });

    await scenario("? in Calendar opens the keys with Calendar's own first; in Mail they come last", async () => {
      const first = page.getByTestId("shortcuts-dialog").locator("h3").first();
      await page.keyboard.press("?");
      await expect(first).toHaveText("Calendar");
      await shot(page, "shortcuts");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Meta+1");
      await page.keyboard.press("?");
      await expect(first).toBeVisible();
      await expect(first).not.toHaveText("Calendar");
      // open for good, with the focus in it: Esc before that goes to the page
      await expect.poll(() => page.getByTestId("shortcuts-dialog").evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(first).toHaveCount(0);
      await page.keyboard.press("Meta+2");
    });

    await scenario("Delete removes it; ⌘Z puts it back", async () => {
      await events.filter({ hasText: "Design review" }).click();
      await expect(page.getByTestId("calendar-inspector")).toBeVisible();
      await more(page, "calendar-delete");
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(0);
      // what had the focus went with it: the dates take it, never the page (plan 529)
      await expect(page.getByTestId("calendar-range")).toBeFocused();
      await page.keyboard.press("Meta+z");
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(1);
      await events.filter({ hasText: "Design review" }).focus();
      await page.keyboard.press("Delete");
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(0);
      await expect(page.getByTestId("calendar-range")).toBeFocused();
      await page.keyboard.press("Meta+z");
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(1);
      await expect(page.locator("body")).not.toBeFocused();
    });

    await scenario("stage 5: an event changed on another device too asks Keep mine or Use the other device's; held changes say so in Settings, with Try again", async () => {
      const asked: string[] = [];
      await stubbed(server, { conflictOf: async () => "deleted", resolve: async (_c: unknown, _uid: string, keep: string) => void asked.push(keep), info: () => ({ held: 2, full: true }), retry: () => void asked.push("retry") }, async () => {
        await events.filter({ hasText: "Design review" }).click();
        const banner = page.getByTestId("calendar-device-conflict");
        await expect(banner).toHaveText(/This event was deleted on another of your devices\./);
        await page.getByTestId("calendar-device-conflict-mine").click();
        await expect.poll(() => asked).toEqual(["mine"]);
        await page.keyboard.press("Escape");
        await page.keyboard.press("Meta+1");
        await page.getByTestId("open-settings").click();
        await page.getByTestId("tab-calendar").click();
        await expect(page.getByTestId("calendar-sync-held")).toContainText("2 calendar changes haven’t reached your other devices");
        await page.getByTestId("calendar-sync-retry").click();
        await expect.poll(() => asked).toEqual(["mine", "retry"]);
        await page.keyboard.press("Escape");
        await page.keyboard.press("Meta+2");
      });
    });

    await scenario("notes typed in an event that turns read only meanwhile are kept and said, with Discard what I typed; closing never drops them (Astra's verification of the phone tab's fixes, #3)", async () => {
      const service = (server.backend as { calendar: { event: (...a: unknown[]) => Promise<Record<string, unknown> | null>; syncChanged: () => Promise<void> } }).calendar;
      const event = service.event;
      await events.filter({ hasText: "Design review" }).click();
      await detail(page, "notes");
      await page.getByTestId("calendar-notes").fill("Bring the slides");
      // its calendar became one Terno can't change, elsewhere (the event as the backend now reads it), and the calendars changed
      service.event = async (...a: unknown[]) => {
        const e = await event.apply(service, a);
        return e && { ...e, writable: false };
      };
      try {
        await service.syncChanged();
        const stranded = page.getByTestId("calendar-stranded");
        await expect(stranded).toContainText("This event can’t be changed here any more");
        const notes = page.getByTestId("calendar-notes");
        await expect(notes).toHaveValue("Bring the slides");
        await expect(notes).toBeEnabled();
        await expect(notes).not.toBeEditable();
        await notes.selectText();
        expect(await notes.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("Bring the slides");
        await page.getByTestId("calendar-inspector-close").click();
        await expect(stranded).toBeVisible();
        await events.filter({ hasText: "Design review" }).click({ button: "right" });
        const menu = page.getByTestId("calendar-event-menu");
        await expect(menu.getByRole("menuitem", { name: "Delete event" })).toBeDisabled();
        await expect(menu.getByRole("menuitem", { name: "Duplicate event" })).toBeDisabled();
        await expect(menu.getByRole("menuitem", { name: "Copy details" })).toBeEnabled();
        await page.keyboard.press("Escape");
        await expect(notes).toHaveValue("Bring the slides");
        await shot(page, "calendar-stranded");
        await axeBothModes(page, "[data-testid=calendar-inspector]");
        await page.getByTestId("calendar-stranded-discard").click();
        await expect(stranded).toHaveCount(0);
        await expect(page.getByTestId("calendar-inspector")).not.toContainText("Bring the slides");
        const anchor = events.filter({ hasText: "Design review" });
        await anchor.evaluate((el) => el.scrollIntoView({ block: "end" }));
        await expect.poll(async () => {
          const card = (await page.getByTestId("calendar-inspector").boundingBox())!;
          const button = (await anchor.boundingBox())!;
          return card.y + card.height > button.y && card.y < button.y + button.height;
        }).toBe(true);
        await page.getByTestId("calendar-inspector-close").click();
        await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
      } finally {
        service.event = event;
      }
    });

    await scenario("guests are saved without being told; Send invitations; a change asks for an update; deleting asks whether to tell them (stage 6)", async () => {
      await page.getByTestId("calendar-toggle-sidebar").click();
      await events.filter({ hasText: "Design review" }).click();
      await detail(page, "guests");
      await page.getByTestId("calendar-guests-input").click();
      await page.keyboard.type("ana@example.org,");
      const send = page.getByTestId("calendar-send-invites");
      await expect(send).toBeEnabled();
      await expect(page.getByTestId("calendar-guests-input")).toBeFocused();
      await page.keyboard.type("unfinished");
      await expect(send).toBeDisabled();
      await page.getByTestId("calendar-guests-input").fill("");
      await expect(send).toBeEnabled();
      // left, the guests are saved: nobody is told yet
      await page.getByTestId("calendar-section-guests").focus();
      const invites = page.getByTestId("calendar-invites");
      await expect(invites).toHaveAttribute("data-state", "unsent");
      await expect(invites).toContainText("Not sent yet");
      await expect(invites).toHaveRole("status");
      await page.getByTestId("calendar-inspector-close").click();
      await page.getByTestId("calendar-toggle-sidebar").click();
      await expect(page.getByTestId("calendar-pending-update")).toContainText("Invitations not sent");
      const pending = page.getByTestId("calendar-pending-update");
      // its room opens and closes with its event's card (plan 536): none is left, above the calendars either
      const room = pending.locator("xpath=../..");
      const under = async () => (await page.locator("#calendar-list-heading").boundingBox())!.y;
      const open = await under();
      await pending.press("Enter");
      await expect(pending).toBeHidden();
      expect(await room.evaluate((el) => el.getBoundingClientRect().height)).toBe(0);
      expect(await under()).toBeLessThan(open - 40);
      await expect(invites).toHaveAttribute("data-state", "unsent");
      // Simulate Escape in the gap between hiding the opener and focusing the inspector.
      await page.getByTestId("calendar-inspector-close").evaluate((el) => { el.focus(); el.blur(); });
      await page.keyboard.press("Escape");
      await expect(pending).toBeFocused();
      await pending.click();
      await expect(invites).toHaveAttribute("data-state", "unsent");
      await detail(page, "guests");
      const field = page.getByTestId("calendar-guests-input");
      await field.press("Backspace");
      await page.keyboard.press("Backspace");
      await expect(send).toHaveCount(0);
      const home = (await server.backend.server.invoke("calendar.state", {}, { clientId: "setup", origin: "dev" })).calendars.find((c) => c.name === "Work");
      const organizer = (await server.backend.store.accounts.list()).find((a) => a.id === home?.accountId);
      await field.fill(organizer!.email);
      await expect(send, "only the organizer").toHaveCount(0);
      await field.fill("ana@example.org");
      const foot = page.getByTestId("calendar-card-foot");
      const height = (await foot.boundingBox())!.height;
      await send.click();
      // the foot says how it went, in the button's place: no snack as well, and it keeps its height
      await expect(invites).toHaveAttribute("data-state", "sent");
      await expect(invites).toHaveRole("status");
      await expect(invites).toContainText("Invitation sent to 1 guest");
      await expect(send).toBeHidden();
      await expect(page.getByTestId("snack-message").filter({ hasText: "Sending" })).toHaveCount(0);
      expect((await foot.boundingBox())!.height).toBe(height);
      await shot(page, "invitation-sent");
      await page.getByTestId("calendar-locked").click();
      await expect(page.getByText(/Its guests were invited/)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("calendar-guest-answers")).toContainText("No answer yet");
      await page.setViewportSize({ width: 1100, height: 700 });
      await scheduling(page);
      await expect(page.getByTestId("calendar-visibility")).toBeInViewport({ ratio: 1 });
      await expect(invites).toBeInViewport({ ratio: 1 });
      await shot(page, "options-with-guests");
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.getByTestId("calendar-guest-summary")).toBeVisible();
      await expect(page.getByTestId("calendar-guest-summary")).toHaveText("1 waiting");
      await page.getByTestId("calendar-section-guests").press("Enter");
      // the answers are read first: the field waits to be asked
      await expect(page.getByTestId("calendar-section-guests")).toBeFocused();
      // open, the line is only a title: who's coming is said once, in the list under it
      await expect(page.getByTestId("calendar-guest-summary")).toBeHidden();
      await expect(page.getByTestId("calendar-section-guests")).toHaveAccessibleName("Guests");
      await expect(page.getByTestId("calendar-inspector").getByText("ana@example.org").filter({ visible: true })).toHaveCount(1);
      await field.click();
      await expect(field).toHaveAccessibleName("Add more people");
      await expect(field).toHaveAttribute("placeholder", "Add more people");
      await expect(page.getByTestId("calendar-guests").getByText("Add more people", { exact: true })).toHaveCount(0);
      await page.keyboard.type("bob@example.org,");
      await expect(page.getByTestId("calendar-time-grid")).toBeVisible();
      await expect(field).toHaveAccessibleName("Add more people");
      await expect(field).not.toHaveAttribute("placeholder");
      await shot(page, "guest-chip");
      await expect(send).toHaveText("Send update");
      await expect(page.getByTestId("calendar-guests-input")).toBeFocused();
      await expect(invites).toHaveAttribute("data-state", "changed");
      await expect(page.getByTestId("calendar-guest-answers")).toContainText("ana@example.org");
      await expect(page.getByTestId("calendar-guest-answers")).not.toContainText("bob@example.org");
      await expect(page.getByTestId("calendar-guests")).toContainText("bob@example.org");
      for (let n = 0; n < 5; n++) await page.keyboard.type(`another.long.attendee.${n}@example.org,`);
      await expect(page.getByTestId("calendar-guests").getByTestId("recipient-chip")).toHaveCount(6);
      const position = (await send.boundingBox())!;
      await page.mouse.move(position.x + 8, position.y + 8);
      await page.mouse.down();
      await expect(field).toBeFocused();
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await expect(invites).toHaveAttribute("data-state", "changed");
      await send.click();
      await expect(invites).toHaveAttribute("data-state", "sent");
      await expect(invites).toContainText("Update sent to 7 guests");
      await expect(page.getByTestId("calendar-guest-answers")).toContainText("bob@example.org");
      await shot(page, "invites");
      await axeBothModes(page, "[data-testid=calendar-inspector]");
      await page.getByTestId("calendar-edit").click();
      const title = page.getByTestId("calendar-title");
      await title.fill("Design review, moved");
      await title.press("Enter");
      await expect(invites).toHaveAttribute("data-state", "changed");
      await expect(page.getByTestId("calendar-send-invites")).toHaveText("Send update");
      await page.getByTestId("calendar-inspector-close").click();
      await expect(page.getByTestId("calendar-pending-update")).toBeVisible();
      await shot(page, "pending");
      // dragged, it has no card open: its row stays
      await page.evaluate(() => {
        const row = { least: Infinity };
        Object.assign(window, { row });
        const room = document.querySelector("[data-testid=calendar-pending-update]")!.parentElement!.parentElement!;
        const look = () => { row.least = Math.min(row.least, room.getBoundingClientRect().height); if (!document.querySelector("[data-testid=calendar-inspector]")) requestAnimationFrame(look); };
        look();
      });
      const whole = await room.evaluate((el) => el.getBoundingClientRect().height);
      const moved = events.filter({ hasText: "Design review" }).first();
      await moved.scrollIntoViewIfNeeded();
      const from = (await moved.boundingBox())!;
      await page.mouse.move(from.x + 20, from.y + 8);
      await page.mouse.down();
      await page.mouse.move(from.x + 20, from.y + 48, { steps: 4 });
      await page.mouse.up();
      await expect(page.getByTestId("snack-message")).toContainText("Moved to");
      expect(await page.evaluate(() => (window as unknown as { row: { least: number } }).row.least)).toBeCloseTo(whole);
      await page.getByTestId("calendar-pending-update").click();
      await shot(page, "send-update");
      await expect(invites).toHaveAttribute("data-state", "changed");
      // sent with a key, focus goes to what's said in the button's place, and an edit brings the button back
      await send.press("Enter");
      await expect(invites).toHaveAttribute("data-state", "sent");
      await expect(invites).toBeFocused();
      await page.getByTestId("calendar-edit").click();
      await title.fill("Design review, moved again");
      await title.press("Enter");
      await expect(send).toBeVisible();
      await expect(invites).toHaveAttribute("data-state", "changed");
      await more(page, "calendar-delete");
      await expect(page.getByTestId("calendar-tell")).toBeVisible();
      await shot(page, "invites-delete");
      await page.getByTestId("calendar-tell-yes").click();
      await expect(page.getByTestId("snack-message")).toHaveText("Deleted “Design review, moved again”. Telling its guests.");
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(0);
      await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
    });

    await scenario("all-day events have no stripe in the week band or across the month", async () => {
      await page.keyboard.press("c");
      await page.getByTestId("calendar-section-when").click();
      await page.getByTestId("calendar-all-day").click();
      await expect(page.getByTestId("calendar-options")).toContainText("Free");
      const title = page.getByTestId("calendar-title");
      await title.fill("Studio holiday");
      await title.press("Enter");
      const holiday = (view: string) => page.getByTestId(view).getByRole("button", { name: /Studio holiday/ });
      await expect(holiday("calendar-band")).toBeVisible();
      await page.getByTestId("calendar-inspector-close").click();
      for (const view of ["calendar-band", "calendar-month"]) {
        if (view === "calendar-month") await page.keyboard.press("m");
        const event = holiday(view);
        await expect(event).toHaveCSS("border-width", "0px");
        const inset = await titleInset(event);
        await event.hover();
        await expect(event).toHaveCSS("opacity", "1");
        await event.click();
        await expect(event).not.toHaveCSS("box-shadow", "none");
        expect(await titleInset(event)).toBe(inset);
        await page.getByTestId("calendar-inspector-close").click();
      }
      await page.keyboard.press("w");
    });

    await scenario("a free slot opens its day without creating an event", async () => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-calendar-ask").click();
      await page.getByTestId("calendar-ask-free").click();
      const free = page.getByTestId("palette-free-0");
      const day = (await free.innerText()).slice(0, 3);
      const weekday = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].find((name) => name.startsWith(day))!;
      await page.getByTestId("palette-input").fill(weekday);
      await free.click();
      await expect(page.getByTestId("calendar-view-day")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
      await page.keyboard.press("w");
    });

    await scenario("in a reply, Insert free times… puts a free stretch at the caret (plan 475 §6.3)", async () => {
      await page.keyboard.press("Meta+1");
      await expect(surface).toHaveCount(0);
      // the switch gives Mail its focus back in the next frame: a key pressed before it would race it (no person can)
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await focusList(page);
      await page.keyboard.press("r");
      const body = page.getByTestId("compose-body");
      await expect(body).toBeFocused();
      await page.keyboard.type("Could we meet ");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-input").fill("free times");
      await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-testid", "palette-draft-free-times");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("palette-page")).toContainText("Free in the next 7 days");
      const first = page.getByTestId("palette-free-0");
      await expect(first).toBeVisible();
      const text = (await first.innerText()).trim();
      await shot(page, "free-times");
      await axeBothModes(page, "[role=dialog]");
      // a search narrows the rows: "All of these" goes, and Enter puts in only the one found (Astra's review #3)
      await expect(page.getByTestId("palette-free-all")).toBeVisible();
      const secondSlot = page.getByTestId("palette-free-1");
      const second = (await secondSlot.innerText()).trim();
      await secondSlot.hover();
      await expect(secondSlot).toHaveAttribute("aria-selected", "true");
      await holdCalendarRange(server.backend, async (release) => {
        const [cal] = (await server.backend.server.invoke("calendar.state", {}, { clientId: "setup", origin: "dev" })).calendars;
        await server.backend.calendar.updateCalendar(cal!.id, { name: "Test calendar" });
        const list = page.locator("[data-slot=command-list]");
        await expect(list).toHaveAttribute("aria-busy", "true");
        await page.keyboard.press("Enter");
        await expect(secondSlot).toHaveAttribute("aria-selected", "true");
        release();
        await expect(list).not.toHaveAttribute("aria-busy", "true");
        await expect(secondSlot).toHaveAttribute("aria-selected", "true");
      });
      await page.getByTestId("palette-input").fill(text);
      await expect(page.getByTestId("palette-free-all")).toHaveCount(0);
      await expect(page.getByRole("option", { selected: true })).toHaveText(text);
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("palette-input")).toHaveCount(0);
      await expect(body).toContainText(`Could we meet ${text}`);
      await expect(body).not.toContainText(second);
      await expect(body).toBeFocused();
      await page.keyboard.press("Escape");
      await openRow(page, 1);
    });

    await scenario("turned off: Calendar goes, Mail shows where it was", async () => {
      await page.keyboard.press("Meta+,");
      await page.getByTestId("tab-calendar").click();
      await page.getByTestId("calendar-use").click();
      await page.keyboard.press("Escape");
      await expect(surface).toHaveCount(0);
      await expect(page.getByTestId("surface-switch")).toHaveCount(0);
      expect(await selectedId(page)).toBe(opened);
    });

    await scenario("disabling Calendar elsewhere dismisses both Calendar palette pages", async () => {
      const enable = (calendarEnabled: boolean) => server.backend.server.invoke("settings.update", { calendarEnabled }, { clientId: "setup", origin: "dev" });
      for (const free of [false, true]) {
        server.backend.server.emit("settings", await enable(true));
        await expect(page.getByTestId("surface-switch").filter({ visible: true })).toBeVisible();
        await page.keyboard.press("Meta+2");
        await page.getByTestId("calendar-open-ask").click();
        if (free) await page.getByTestId("calendar-ask-free").click();
        await expect(page.getByTestId("palette-input")).toBeFocused();
        server.backend.server.emit("settings", await enable(false));
        await expect(page.getByTestId("palette-input")).toHaveCount(0);
        await expect(surface).toHaveCount(0);
      }
    });
  });
});

/** How an event's time reads on its one line: whole, wrapped out of view, or cut (never). */
const clockShown = (clock: Locator) => clock.evaluate((el) => {
  const line = el.parentElement!.getBoundingClientRect(), c = el.getBoundingClientRect();
  if (c.top >= line.bottom - 1) return "out";
  return c.right <= line.right + 1 && c.bottom <= line.bottom + 1 ? "whole" : "cut";
});

test("Mail and Calendar share the Mac window button line, even with Spaces and a narrow Spanish sidebar", { tag: "@design" }, async ({ app: page, server }) => {
  const dev = { clientId: "setup", origin: "dev" as const };
  await server.backend.server.invoke("settings.update", { calendarEnabled: true, useSpaces: true, language: "es" }, dev);
  await page.setViewportSize({ width: 980, height: 700 });
  await fresh(page);
  await page.evaluate(() => document.documentElement.classList.add("is-mac"));
  const group = page.getByTestId("surface-switch").filter({ visible: true });
  const selected = group.locator("button[aria-pressed=true]");
  const check = async (label: string) => {
    await expect(selected).toHaveText(label);
    await expect(selected).toHaveAccessibleName(label);
    const rect = (await group.boundingBox())!;
    expect(rect.x).toBeGreaterThanOrEqual(84);
    expect(Math.abs(rect.y + rect.height / 2 - 26)).toBeLessThanOrEqual(0.5);
    expect(await selected.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return Array.from(el.querySelectorAll("span, svg")).every((child) => {
        const r = child.getBoundingClientRect();
        return r.left >= box.left && r.right <= box.right;
      });
    })).toBe(true);
    return rect;
  };
  const mail = await check("Correo");
  const spaces = page.getByTestId("space-square-new");
  await expect(spaces).toBeVisible();
  expect((await spaces.boundingBox())!.y).toBeGreaterThanOrEqual(mail.y + mail.height);
  const other = group.getByTestId("surface-calendar");
  await other.hover();
  const tip = page.locator("[data-slot=tooltip-content]");
  await expect(tip).toContainText("Calendario");
  const spaceBox = (await spaces.boundingBox())!;
  expect((await tip.boundingBox())!.y).toBeGreaterThanOrEqual(spaceBox.y + spaceBox.height);
  await other.press("Enter");
  expect(await check("Calendario")).toEqual(mail);
  await expect(page.getByTestId("calendar-open-ask")).toHaveAccessibleName("Consultar agenda");
  const askLabel = page.getByTestId("calendar-open-ask-label");
  expect(await askLabel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot(page, "footer-es");
  await page.getByTestId("calendar-view-day").click();
  const workHours = page.getByRole("button", { name: "Horario laboral" });
  await expect(workHours).toBeInViewport();
  await workHours.click();
  await expect(page.getByTestId("work-hours-popup")).toBeInViewport({ ratio: 0.99 });
  await shot(page, "hours-small-es");
  await page.keyboard.press("Escape");
  await page.getByTestId("calendar-view-week").click();
  const checkbox = page.getByTestId("calendar-sidebar").getByRole("checkbox").first();
  const seeAll = page.getByRole("button", { name: "Ver todos", exact: true });
  const label = page.getByRole("heading", { name: "Calendarios", exact: true });
  const position = async () => Promise.all([label.boundingBox(), checkbox.boundingBox()]);
  const before = await position();
  await expect(seeAll).toHaveCount(0);
  await checkbox.press("Space");
  await expect(seeAll).toBeVisible();
  expect(await position()).toEqual(before);
  const box = (await seeAll.boundingBox())!;
  const title = (await label.boundingBox())!;
  const sidebar = (await page.getByTestId("calendar-sidebar").boundingBox())!;
  expect(box.x).toBeGreaterThan(title.x + title.width);
  expect(box.x + box.width).toBeLessThanOrEqual(sidebar.x + sidebar.width);
  await shot(page, "see-all-es");
  await checkbox.press("Shift+Tab");
  const addCalendar = page.getByRole("button", { name: "Añadir calendarios", exact: true });
  await expect(addCalendar).toBeFocused();
  await addCalendar.press("Shift+Tab");
  const sets = page.getByRole("button", { name: "Grupos de calendarios" });
  await expect(sets).toBeFocused();
  await sets.press("Shift+Tab");
  await expect(seeAll).toBeFocused();
  await seeAll.press("Space");
  await expect(seeAll).toHaveCount(0);
  await expect(checkbox).toBeFocused();
  expect(await position()).toEqual(before);
  await checkbox.press("Shift+F10");
  const menu = page.getByTestId("calendar-row-menu");
  await expect(menu.getByText("Mostrar solo este calendario")).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "Cobalto" })).toBeVisible();
  // The portal can paint one frame before keyboard focus enters the menu.
  await expect(page.locator('[data-testid="calendar-row-menu"]:focus-within')).toBeVisible();
  await shot(page, "calendar-row-menu-es");
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitemradio", { name: "Pizarra" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitemradio", { name: "Orquídea" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(menu.getByRole("menuitemradio", { name: "Azul cielo" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(checkbox).toBeFocused();
  await page.getByTestId("calendar-open-ask").click();
  await expect(page.getByRole("dialog", { name: "Consultar agenda" })).toHaveAccessibleDescription("Busca un evento o cambia las preferencias de Calendario…");
  await page.getByTestId("calendar-ask-free").click();
  await expect(page.getByTestId("palette-input")).toHaveAccessibleName("Busca un día o una hora…");
  await page.getByTestId("palette-input").fill("lunes");
  await expect(page.getByRole("option", { name: /lun/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  expect(await selected.locator("span.truncate").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const font = await page.addStyleTag({ content: "[data-testid=surface-switch] button { font-family: Menlo, monospace }" });
  await check("Calendario");
  await font.evaluate((el) => el.remove());
  await page.keyboard.press("c");
  await expect(page.getByTestId("calendar-inspector")).toBeVisible();
  await expect(page.getByTestId("calendar-sidebar")).toBeVisible();
  await check("Calendario");
  await page.getByTestId("calendar-section-when").click();
  await page.getByTestId("calendar-end-date").click();
  const dates = page.getByTestId("calendar-end-picker");
  await expect(dates.getByRole("button", { name: /^Próxima semana/ })).toBeInViewport({ ratio: 1 });
  expect(await dates.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await shot(page, "event-date-es");
  await dates.getByRole("button", { name: /^Próximo mes/ }).click();
  await expect(page.getByTestId("calendar-end-date")).toContainText("22 nov");
  await page.evaluate(() => { document.documentElement.dataset.theme = "first-snow-light"; });
  expect(await selected.evaluate((el) => {
    const css = getComputedStyle(el);
    return css.getPropertyValue("--ring") === css.getPropertyValue("--sidebar-ring");
  })).toBe(true);
  const bar = page.getByTestId("calendar-main");
  const add = bar.getByTestId("calendar-new");
  expect((await add.boundingBox())!.x + (await add.boundingBox())!.width).toBeLessThanOrEqual((await bar.boundingBox())!.x + (await bar.boundingBox())!.width);
  await group.getByTestId("surface-mail").click();
  await check("Correo");
  await expect(other).toBeFocused();
});

test("Calendar moves just the active view and date heading on pointer navigation", { tag: "@design" }, async ({ app: page, server }) => {
  const settings = (motionMs: 0 | 100) => server.backend.server.invoke("settings.update", { calendarEnabled: true, motionMs }, { clientId: "setup", origin: "dev" });
  await settings(100);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const thumb = page.getByTestId("calendar-view-thumb");
  const range = page.getByTestId("calendar-range");
  const aligned = async (view: string) => {
    const button = page.getByTestId(`calendar-view-${view}`);
    await expect(button).toHaveAttribute("aria-pressed", "true");
    const box = (await button.boundingBox())!;
    await expect.poll(async () => Math.abs((await thumb.boundingBox())!.x - box.x)).toBeLessThan(1);
    expect(Math.abs((await thumb.boundingBox())!.width - box.width)).toBeLessThan(1);
  };
  await aligned("week");
  const hours = page.getByTestId("calendar-hours");
  await hours.evaluate((el) => { el.scrollTop = 285; });
  const sidebar = page.getByTestId("calendar-toggle-sidebar");
  const width = (await hours.boundingBox())!.width;
  await sidebar.click();
  await expect(page.getByTestId("calendar-sidebar")).toBeHidden();
  await expect(page.getByTestId("calendar-main").getByTestId("surface-mail")).toBeVisible();
  expect((await hours.boundingBox())!.width).toBeGreaterThan(width);
  await shot(page, "wide-week");
  // on a Mac the whole bar is on the window buttons' line, not only the switch (plan 477)
  await page.evaluate(() => document.documentElement.classList.add("is-mac"));
  for (const id of ["surface-switch", "calendar-toggle-sidebar", "calendar-today", "calendar-prev", "calendar-next", "calendar-range", "calendar-views", "calendar-new"]) {
    const box = (await page.getByTestId("calendar-main").getByTestId(id).boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - 26), id).toBeLessThanOrEqual(0.75);
  }
  await page.evaluate(() => document.documentElement.classList.remove("is-mac"));
  await sidebar.click();
  await expect(hours).toHaveJSProperty("scrollTop", 285);
  await page.evaluate(() => {
    document.addEventListener("transitionrun", (e) => {
      if (e.propertyName !== "translate" || !(e.target instanceof HTMLElement)) return;
      const item = e.target.closest<HTMLElement>("[data-testid=calendar-view-thumb], [data-testid=calendar-range]");
      if (item) item.dataset.moves = String(Number(item.dataset.moves || 0) + 1);
    });
  });
  await page.getByTestId("calendar-view-month").click();
  await expect(thumb).toHaveAttribute("data-moves", "1");
  await aligned("month");
  await page.getByTestId("calendar-next").click();
  await expect(range).toHaveAttribute("data-moves", "1");
  const anchor = page.locator('[data-testid="calendar-month-day"][data-selected]');
  await expect(anchor.getByRole("button").first()).toHaveText("22");
  await page.keyboard.press("k");
  await page.keyboard.press("w");
  await aligned("week");
  await expect(hours).toHaveJSProperty("scrollTop", 285);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await page.getByTestId("calendar-view-month").click();
  const today = page.getByTestId("calendar-month").getByRole("button", { name: "Thursday, October 22", exact: true });
  const inks = () => today.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect.poll(() => page.locator("html").evaluate((el) => el.classList.contains("dark"))).toBe(colorScheme === "dark");
    const rest = await inks();
    await today.hover();
    await page.mouse.down();
    expect(await inks()).toEqual(rest);
    await page.mouse.move(1, 1);
    await page.mouse.up();
  }
  await today.press("Enter");
  await expect(page.getByTestId("calendar-view-day")).toBeFocused();
  await aligned("day");
  await expect(range).toContainText("Thursday, October 22");
  const toggle = page.getByTestId("calendar-toggle-agenda");
  const agenda = page.getByTestId("calendar-day-list");
  const grid = page.getByTestId("calendar-time-grid");
  const initial = (await grid.boundingBox())!.width;
  await toggle.click();
  await expect(agenda).toBeHidden();
  expect((await grid.boundingBox())!.width).toBeGreaterThan(initial);
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(agenda).toBeVisible();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await toggle.click();
  await agenda.evaluate((el) => el.addEventListener("transitionrun", () => {
    el.getAnimations().forEach((a) => a.pause());
    el.setAttribute("data-revealed", "true");
  }, { once: true }));
  await toggle.click();
  await expect(agenda).toHaveAttribute("data-revealed", "true");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(agenda).toHaveCSS("opacity", "1");
  await expect.poll(() => agenda.evaluate((el) => el.getAnimations().length)).toBe(0);
  await page.getByTestId("calendar-view-list").click();
  await aligned("list");
  await page.getByTestId("calendar-prev").click();
  await shot(page, "toolbar-list");
  await expect(thumb).toHaveAttribute("data-moves", "1");
  await expect(range).toHaveAttribute("data-moves", "1");
  await settings(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await page.getByTestId("calendar-view-month").click();
  await aligned("month");
  await expect(thumb).toHaveCSS("transition-duration", "0s");

  // The all-day band is taller in Week than in Day. Restore the bottom once the range loads.
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  for (let n = 1; n <= 4; n++) {
    await rpc.invoke("calendar.save", { draft: { title: "Friday " + n, calendarId, allDay: true,
      start: { kind: "date", date: "2026-10-23" }, end: { kind: "date", date: "2026-10-24" } } }, dev);
  }
  const friday = page.getByTestId("calendar-band").getByText("Friday 1", { exact: true });
  await page.getByTestId("calendar-view-week").click();
  await expect(friday).toBeVisible();
  const bottom = await hours.evaluate((el) => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
  await page.getByTestId("calendar-view-day").click();
  await expect(friday).toHaveCount(0);
  await page.getByTestId("calendar-view-week").click();
  await expect(friday).toBeVisible();
  await expect(hours).toHaveJSProperty("scrollTop", bottom);

  // Paging changes the page once: never the next dates with the last ones' events, the all-day band folded for a frame.
  for (const [title, start, end] of [["Sprint", "2026-10-27", "2026-10-28"], ["Offsite", "2026-10-28", "2026-10-29"]] as const) {
    await rpc.invoke("calendar.save", { draft: { title, calendarId, allDay: true, start: { kind: "date", date: start }, end: { kind: "date", date: end } } }, dev);
  }
  for (const day of [20, 27]) {
    await rpc.invoke("calendar.save", { draft: { title: `Review ${day}`, calendarId, allDay: false,
      start: { kind: "floating", local: `2026-10-${day}T10:00` }, end: { kind: "floating", local: `2026-10-${day}T11:00` } } }, dev);
  }
  await expect(page.getByTestId("calendar-event")).toHaveCount(1);
  await page.evaluate(() => {
    const seen: string[] = [];
    const count = (selector: string) => document.querySelectorAll(selector).length;
    const watch = () => {
      const now = [document.querySelector("[data-testid=calendar-day-head]")?.textContent, count("[data-testid=calendar-band] button"), count("[data-testid=calendar-hours] [data-testid=calendar-event]")].join(" ");
      if (seen.at(-1) !== now) seen.push(now);
    };
    watch();
    new MutationObserver(watch).observe(document.querySelector("[data-testid=calendar-time-grid]")!, { childList: true, subtree: true, characterData: true });
    Object.assign(window, { pagesDrawn: seen });
  });
  const sprint = page.getByTestId("calendar-band").getByText("Sprint", { exact: true });
  // again only when a busy machine's read passed the hold's limit
  await expect(async () => {
    await page.evaluate(() => (window as unknown as { pagesDrawn: string[] }).pagesDrawn.splice(0, Infinity));
    await page.getByTestId("calendar-next").click();
    await expect(sprint).toBeVisible();
    await page.getByTestId("calendar-prev").click();
    await expect(friday).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { pagesDrawn: string[] }).pagesDrawn)).toEqual(["Sun25 2 1", "Sun18 4 1"]);
  }).toPass({ timeout: 5000 });
  // a drag ends as the page is asked for, not when it's drawn
  const column = (await page.getByTestId("calendar-day-column").first().boundingBox())!;
  const hoursBox = (await hours.boundingBox())!;
  await page.mouse.move(column.x + 20, hoursBox.y + 40);
  await page.mouse.down();
  await page.mouse.move(column.x + 20, hoursBox.y + 140);
  await expect(page.getByTestId("calendar-create-time")).toBeVisible();
  await holdCalendarRange(server.backend, async (release) => {
    expect(await page.evaluate(() => new Promise((resolve) => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
      requestAnimationFrame(() => resolve([document.querySelector("[data-testid=calendar-day-head]")?.textContent, document.querySelectorAll("[data-testid=calendar-create-time]").length]));
    }))).toEqual(["Sun18", 0]);
    release();
  });
  await page.mouse.up();
  await expect(sprint).toBeVisible();
  await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
  await page.getByTestId("calendar-prev").click();
  await expect(friday).toBeVisible();
  // a slow read doesn't keep the dates left behind
  await holdCalendarRange(server.backend, async (release) => {
    await page.getByTestId("calendar-next").click();
    await expect(page.getByTestId("calendar-day-head").first()).toHaveText("Sun25");
    release();
  });
  await expect(sprint).toBeVisible();
  await shot(page, "paged-week");
});

test("the surface pill slides between Mail and Calendar only on pointer activation", { tag: "@design" }, async ({ app: page, server }) => {
  const dev = { clientId: "setup", origin: "dev" as const };
  const settings = (motionMs: 0 | 100) => server.backend.server.invoke("settings.update", { calendarEnabled: true, motionMs }, dev);
  await settings(100);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 980, height: 700 });
  await page.addInitScript(() => {
    // Freeze just this animation before its first paint, including on the other surface's newly mounted switch.
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const a = animate.call(this, frames, options);
      if (a.id === "surface-slide") {
        document.documentElement.dataset.slideStarted = "true";
        a.pause();
        a.currentTime = 0;
      }
      return a;
    };
  });
  await fresh(page);
  await page.evaluate(() => document.documentElement.classList.add("is-mac"));
  const group = page.getByTestId("surface-switch").filter({ visible: true });
  const mail = group.getByTestId("surface-mail");
  const calendar = group.getByTestId("surface-calendar");
  const active = group.locator("[aria-pressed=true]");
  const moving = () => group.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.id === "surface-slide").length);
  const seek = (fraction: number) => group.evaluate((el, f) => {
    const a = el.getAnimations({ subtree: true }).find((a) => a.id === "surface-slide")!;
    const duration = Number(a.effect!.getTiming().duration);
    if (f === 1) a.finish();
    else a.currentTime = duration * f;
    return duration;
  }, fraction);
  const x = async (el: Locator) => (await el.boundingBox())!.x;
  expect(await moving()).toBe(0);
  const left = await x(active);
  await calendar.click();
  await expect(calendar).toHaveAttribute("aria-pressed", "true");
  expect(await moving()).toBe(1);
  const pill = active.locator("span").first();
  expect(await x(pill)).toBeCloseTo(left, 0);
  const right = await x(active);
  expect(await seek(0.05)).toBe(100);
  const between = await x(pill);
  expect(between).toBeGreaterThan(left);
  expect(between).toBeLessThan(right);
  const button = (await mail.boundingBox())!;
  // The moving pill still covers the other button's center but must not intercept its click.
  expect(between).toBeLessThan(button.x + button.width / 2);
  await mail.click();
  await expect(mail).toHaveAttribute("aria-pressed", "true");
  expect(await moving()).toBe(1);
  expect(await x(pill)).toBeCloseTo(between, 0);
  await seek(1);
  expect(await x(pill)).toBeCloseTo(left, 0);
  await shot(page, "surface-mail");

  await calendar.press("Enter");
  await expect(calendar).toHaveAttribute("aria-pressed", "true");
  expect(await moving()).toBe(0);
  await page.keyboard.press("c");
  await expect(page.getByTestId("calendar-inspector")).toBeVisible();
  await expect(page.getByTestId("calendar-sidebar")).toBeVisible();
  expect(await moving()).toBe(0);
  await mail.click();
  expect(await moving()).toBe(1);
  await seek(1);
  await calendar.click();
  expect(await moving()).toBe(1);
  await seek(0.3);
  await shot(page, "surface-slide");
  await seek(1);
  await shot(page, "surface-compact");
  await page.getByTestId("calendar-today").press("Meta+1");
  await expect(mail).toHaveAttribute("aria-pressed", "true");
  expect(await moving()).toBe(0);

  // A failed mount cannot leave a slide waiting for an unrelated retry.
  await page.evaluate("window.__terno.throwIn('calendar')");
  await calendar.click();
  await page.getByTestId("calendar-boundary-retry").press("Enter");
  await expect(calendar).toHaveAttribute("aria-pressed", "true");
  expect(await moving()).toBe(0);
  await mail.click();
  await seek(0.3);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  expect(await moving()).toBe(0);
  await calendar.click();
  expect(await moving()).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await settings(0);
  await fresh(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await calendar.click();
  await expect(calendar).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-slide-started", "true");
});

test("switch hints respect disabled letter keys and Calendar availability preserves New Space", async ({ app: page, server }) => {
  const update = (calendarEnabled: boolean) => server.backend.server.invoke("settings.update", { calendarEnabled, useSpaces: true, characterKeys: false }, { clientId: "setup", origin: "dev" });
  await update(true);
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "Linux" }));
  await fresh(page);
  const calendar = page.getByTestId("surface-calendar").filter({ visible: true });
  const tip = page.locator("[data-slot=tooltip-content]");
  await calendar.hover();
  await expect(tip).toHaveText("Calendar");
  await page.getByTestId("space-square-new").click();
  const account = page.locator("[data-testid^=space-new-account-]").first();
  await account.click();
  const name = page.getByTestId("space-new-name");
  await name.fill("Design");
  for (const enabled of [false, true]) {
    server.backend.server.emit("settings", await update(enabled));
    await expect(calendar).toHaveCount(Number(enabled));
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Design");
    await expect(account).toBeChecked();
  }
});

test("right-click and keyboard event actions across Calendar views", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  const add = (title: string, hour: number) => rpc.invoke("calendar.save", { draft: {
    calendarId, title, allDay: false, location: "Studio A",
    start: { kind: "zoned", local: `2026-10-22T${hour}:00`, zone: "UTC" },
    end: { kind: "zoned", local: `2026-10-22T${hour + 1}:00`, zone: "UTC" },
  } }, dev);
  await add("Site review", 16);
  await rpc.invoke("calendar.save", { draft: {
    calendarId, title: "Overnight", allDay: false,
    start: { kind: "zoned", local: "2026-10-22T23:00", zone: "America/Mexico_City" },
    end: { kind: "zoned", local: "2026-10-23T12:00", zone: "America/Mexico_City" },
  } }, dev);
  await rpc.invoke("calendar.save", { draft: { title: "Festival", calendarId, allDay: true, start: { kind: "date", date: "2026-10-22" }, end: { kind: "date", date: "2026-10-25" } } }, dev);
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (value: string) => { document.body.dataset.copied = value; } },
  }));
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const menu = page.getByTestId("calendar-event-menu");
  const item = (name: string) => menu.getByRole("menuitem", { name });
  const event = (view: string, title: string) => page.getByTestId(view).getByRole("button", { name: new RegExp(title) });
  const week = event("calendar-time-grid", "Site review");
  const title = page.getByTestId("calendar-title");
  const close = page.getByTestId("calendar-inspector-close");

  await page.getByTestId("calendar-day-column").first().click({ button: "right", position: { x: 8, y: 600 } });
  await expect(menu).toHaveCount(0);
  await week.click({ button: "right" });
  await expect(menu).toHaveAccessibleName("Site review");
  await expect(item("Delete event")).toBeEnabled();
  await expect(title).toHaveCount(0);
  await shot(page, "event-menu");
  await axeBothModes(page, "[data-testid=calendar-event-menu]");
  await page.keyboard.press("Escape");
  await expect(week).toBeFocused();
  // the event is drawn again in Day and keeps the focus, with no tooltip over its neighbours; an arrow onto it shows one
  await page.mouse.move(0, 0);
  const tip = page.locator("[data-slot=tooltip-content][data-open]");
  await week.press("d");
  await expect(page.getByTestId("calendar-day-head")).toHaveCount(1);
  await expect(week).toBeFocused();
  await page.waitForTimeout(400);
  await expect(tip).toHaveCount(0);
  await week.press("ArrowDown");
  await expect(tip).toContainText("Overnight");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("w");
  await expect(page.getByTestId("calendar-day-head")).toHaveCount(7);
  await expect(week).toBeFocused();
  await week.press("Shift+F10");
  await item("Copy details").click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", /Site review\n.*2026.*\nStudio A/);

  await week.click({ button: "right" });
  await item("Export event").click();
  const review = page.getByTestId("calendar-file-review");
  await expect(review.getByRole("textbox")).toHaveValue(/Site review/);
  await expect(review.getByRole("textbox")).not.toHaveValue(/Studio A/);
  const download = review.getByRole("button", { name: "Download file" });
  await expect(download).toBeDisabled();
  await review.getByText("Include locations without links").click();
  await expect(review.getByRole("textbox")).toHaveValue(/Studio A/);
  await shot(page, "file-review");
  await axeBothModes(page, "[data-testid=calendar-file-review]");
  await review.getByText(/Include the dates marked/).click();
  const file = page.waitForEvent("download");
  await download.click();
  expect((await file).suggestedFilename()).toBe("schedule.ics");
  await expect(review).toHaveCount(0);
  await week.press("Enter");
  // a day-long festival isn't a clash with an hour's meeting (plan 529)
  await expect(page.getByTestId("calendar-edit")).toBeFocused();
  await expect(page.getByTestId("calendar-conflict")).toHaveCount(0);
  await page.getByTestId("calendar-edit").press("Backspace");
  await expect(week).toHaveCount(0);
  await page.keyboard.press("z");
  await expect(week).toHaveCount(1);

  await event("calendar-band", "Festival").click({ button: "right" });
  await item("Open event").click();
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Festival");
  await expect(page.getByTestId("calendar-edit")).toBeFocused();
  await week.click({ button: "right" });
  await page.keyboard.press("Escape");
  await expect(week).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Festival");
  await week.click({ button: "right" });
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Festival");
  await item("Duplicate event").click();
  await expect(title).toHaveValue("Site review");
  await title.fill("Second review");
  await title.press("Enter");
  await expect(event("calendar-time-grid", "Second review")).toBeVisible();
  await close.click();
  await page.keyboard.press("l");
  const checkDivider = async (view: string, height: number) => {
    const agenda = page.getByTestId("calendar-agenda");
    // the date sits beside its first event, on the same line
    const heading = (await agenda.getByTestId("calendar-agenda-day").first().locator("span").first().boundingBox())!;
    const first = (await agenda.getByTestId("calendar-event").first().boundingBox())!;
    expect(Math.abs(first.y + first.height / 2 - heading.y - heading.height / 2)).toBeLessThan(2);
    expect(heading.x + heading.width).toBeLessThanOrEqual(first.x);
    const selected = event(view, "Site review");
    const neighbor = event(view, "Second review");
    await neighbor.hover({ position: { x: 16, y: 12 } });
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect.poll(() => page.locator("html").evaluate((el) => el.classList.contains("dark"))).toBe(colorScheme === "dark");
      for (const button of [selected, neighbor]) {
        await expect(button).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        await expect(button).toHaveCSS("border-bottom-width", "1px");
        await expect(button).toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");
        await expect(button).toHaveCSS("background-clip", "padding-box");
      }
      const a = (await selected.boundingBox())!;
      const b = (await neighbor.boundingBox())!;
      expect([a.height, b.height, Math.abs(a.y - b.y)]).toEqual([height, height, height]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${view}-divider-${colorScheme}.png` });
    }
  };
  const festival = event("calendar-agenda", "Festival");
  await expect(festival).toHaveCount(3);
  await expect(event("calendar-agenda", "Overnight").last()).toContainText("Ends at");
  await expect(festival.nth(1)).toContainText("Continues");
  const row = event("calendar-agenda", "Site review");
  const rowPosition = await row.boundingBox();
  await row.click();
  const card = page.getByTestId("calendar-inspector");
  await expect(card).toHaveAttribute("data-side", /^(top|bottom)$/);
  await expect(card).toBeInViewport({ ratio: 1 });
  expect(await row.boundingBox()).toEqual(rowPosition);
  await checkDivider("calendar-agenda", 36);
  await page.getByTestId("calendar-edit").click();
  await expect(page.getByTestId("calendar-title")).toBeInViewport({ ratio: 1 });
  await shot(page, "list-editor");
  await close.click();
  await event("calendar-agenda", "Second review").click({ button: "right" });
  await item("Delete event").click();
  await expect(event("calendar-agenda", "Second review")).toHaveCount(0);
  await expect(event("calendar-agenda", "Site review")).toBeVisible();
  await page.keyboard.press("Meta+z");
  await expect(event("calendar-agenda", "Second review")).toBeVisible();

  await page.keyboard.press("d");
  await event("calendar-day-list", "Second review").press("ContextMenu");
  await item("Open event").click();
  await expect(page.getByTestId("calendar-edit")).toBeFocused();
  await close.click();
  await page.keyboard.press("m");
  await event("calendar-month", "Festival").click({ button: "right" });
  await item("Copy details").click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", /Festival\n.*October 22 – Saturday, October 24, 2026, All day/);
  for (let hour = 10; hour < 16; hour++) await add(`Meeting ${hour}`, hour);
  await page.getByTestId("calendar-more").first().click();
  await event("calendar-more-day", "Site review").click({ button: "right" });
  await item("Open event").click();
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Site review");
  await expect(page.getByTestId("calendar-more-day")).toHaveCount(0);
});

test("a dropped event stays at the preview position on every frame until the range catches up", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  await rpc.invoke("calendar.save", { draft: {
    calendarId, title: "Drop test", allDay: false,
    start: { kind: "zoned", local: "2026-10-22T16:00", zone: "UTC" },
    end: { kind: "zoned", local: "2026-10-22T17:00", zone: "UTC" },
  } }, dev);
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const grid = page.getByTestId("calendar-time-grid");
  const block = grid.getByTestId("calendar-event").filter({ hasText: "Drop test" });
  await block.hover();
  const before = (await block.boundingBox())!;
  const column = (await grid.getByTestId("calendar-day-column").first().boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + column.width, before.y + before.height / 2 + 48, { steps: 3 });
  const preview = (await grid.getByTestId("calendar-ghost").boundingBox())!;
  expect(preview.y).toBeCloseTo(before.y + 48);

  // Sample from the first paint after pointerup. A final-position assertion alone misses a one-frame snap back.
  await grid.evaluate((el, target) => {
    el.addEventListener("pointerup", () => {
      const check = () => {
        if (el.hasAttribute("data-finished")) return;
        const blocks = Array.from(el.querySelectorAll('[data-testid="calendar-event"]')).filter((b) => b.textContent?.includes("Drop test"));
        const rect = blocks[0]?.getBoundingClientRect();
        if (blocks.length !== 1 || !rect || Math.abs(rect.x - target.x) > 1 || rect.y !== target.y ||
          el.querySelector('[data-testid="calendar-ghost"]') || document.querySelector('[data-testid="calendar-inspector"]')) {
          el.setAttribute("data-flash", JSON.stringify({ count: blocks.length, x: rect?.x, y: rect?.y, target }));
          return;
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, { once: true });
  }, preview);

  type Method = "event" | "save" | "range";
  const service = (server.backend as { calendar: Record<Method, (...args: unknown[]) => Promise<unknown>> }).calendar;
  const gates = (["event", "save", "range"] as const).map((method) => {
    const original = service[method];
    let release!: () => void;
    const delay = new Promise<void>((resolve) => { release = resolve; });
    let waiting = false;
    service[method] = async (...args) => {
      waiting = true;
      await delay;
      return original.apply(service, args);
    };
    return { waiting: () => waiting, release, restore: () => { service[method] = original; } };
  });
  try {
    await page.mouse.up();
    for (const gate of gates) {
      await expect.poll(gate.waiting).toBe(true);
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(await grid.getAttribute("data-flash")).toBeNull();
      if (gate === gates[1]) await shot(page, "drop-saving");
      gate.release();
    }
    await expect(page.getByTestId("snack-message")).toHaveText(/^Moved to .*Fri.*11:00.*12:00.*Drop test/);
    await shot(page, "moved-time");
    // A second write supersedes any pending range read. Wait for its result to reach the actual grid.
    await rpc.invoke("calendar.save", { draft: {
      calendarId, title: "Weekly review", allDay: false, repeat: { freq: "weekly", interval: 1 },
      start: { kind: "zoned", local: "2026-10-22T19:00", zone: "UTC" },
      end: { kind: "zoned", local: "2026-10-22T20:00", zone: "UTC" },
    } }, dev);
    await expect(grid.getByText("Weekly review", { exact: true })).toBeVisible();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    await grid.evaluate((el) => el.setAttribute("data-finished", ""));
    expect(await grid.getAttribute("data-flash")).toBeNull();
  } finally {
    for (const gate of gates) {
      gate.release();
      gate.restore();
    }
  }
  await page.getByTestId("snack-action").click();
  await expect.poll(() => block.boundingBox()).toEqual(before);

  await scenario("a one-minute neighbour cannot intercept a quarter-hour resize", async () => {
    for (const [title, from, to] of [["Call", "00", "15"], ["Ping", "15", "16"]] as const) {
      await rpc.invoke("calendar.save", { draft: {
        calendarId, title, allDay: false,
        start: { kind: "zoned", local: `2026-10-22T18:${from}`, zone: "UTC" },
        end: { kind: "zoned", local: `2026-10-22T18:${to}`, zone: "UTC" },
      } }, dev);
    }
    const call = grid.getByRole("button", { name: /^Call,/ });
    const ping = grid.getByRole("button", { name: /^Ping,/ });
    await expect(ping).toBeVisible();
    await call.scrollIntoViewIfNeeded();
    const rect = (await call.boundingBox())!;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height - 2;
    expect(await call.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), { x, y })).toBe(true);
    await page.mouse.move(x, y);
    const foot = call.locator(".cursor-ns-resize");
    await expect(foot).toHaveCSS("cursor", "ns-resize");
    expect(await foot.evaluate((el) => getComputedStyle(el, "::after").content)).toBe("none");
    await shot(page, "quarter-resize");
    await page.mouse.down();
    await page.mouse.move(x, y + 12, { steps: 3 });
    await page.mouse.up();
    await expect(call).toHaveAccessibleName(/12:00.*12:30/);
    await expect(page.getByTestId("snack-message")).toHaveText(/^Time changed to .*12:00.*12:30.*Overlaps “Ping”.*Call/);
    await expect(ping).toHaveAccessibleName(/12:15.*12:16/);
  });

  await scenario("Day keeps a resized occurrence and its agenda time until the user cancels", async () => {
    await page.keyboard.press("d");
    await page.setViewportSize({ width: 1260, height: 800 });
    const weekly = grid.getByTestId("calendar-event").filter({ hasText: "Weekly review" });
    await weekly.hover();
    const box = (await weekly.boundingBox())!;
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height - 2);
    await page.mouse.down();
    await page.mouse.move(x, box.y + box.height + 22, { steps: 3 });
    const resized = (await grid.getByTestId("calendar-ghost").boundingBox())!;
    expect(resized.height).toBe(box.height + 24);
    await expect(grid.getByTestId("calendar-resize-time")).toHaveText(/1:00.*2:30 PM · 90 min/);
    await shot(page, "resize");
    await page.mouse.up();
    await expect(page.getByTestId("calendar-scope-this")).toBeVisible();
    await expect(page.getByTestId("calendar-detail-title")).toHaveText("Weekly review");
    expect(await weekly.boundingBox()).toEqual(resized);
    await expect(page.getByTestId("calendar-inspector")).toBeInViewport({ ratio: 1 });
    await shot(page, "drop-scope");
    await page.keyboard.press("Escape");
    await expect.poll(() => weekly.boundingBox()).toEqual(box);
  });

  await scenario("a repeating event moves again while it asks which ones change, and the answer is for where it is then", async () => {
    await page.keyboard.press("w");
    const weekly = grid.getByTestId("calendar-event").filter({ hasText: "Weekly review" });
    const scope = page.getByTestId("calendar-scope");
    await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
    const day = (await page.getByTestId("calendar-day-column").first().boundingBox())!.width;
    const drag = async (dx: number, dy: number, what?: string, drop?: "Escape") => {
      const box = (await weekly.boundingBox())!;
      const [x, y] = [box.x + 30, box.y + 10];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 4 });
      const ghost = (await grid.getByTestId("calendar-ghost").boundingBox())!;
      // the card steps aside while the event moves
      const card = page.getByTestId("calendar-inspector");
      if (await card.count()) await expect(card).toHaveCSS("opacity", "0");
      if (what) await shot(page, what);
      if (drop === "Escape") await page.keyboard.press("Escape");
      await page.mouse.up();
      return ghost;
    };
    const at = await weekly.boundingBox();
    await drag(0, 48);
    await expect(page.getByTestId("calendar-scope-this")).toBeFocused();
    const moved = await drag(-day, 48, "moved-again");
    await expect(page.getByTestId("calendar-scope-this")).toBeFocused();
    expect(await weekly.boundingBox()).toEqual(moved);
    await expect(page.getByTestId("calendar-section-when")).toContainText(/Wed, Oct 21.*3:00/);
    await expect(page.getByTestId("calendar-inspector")).toBeInViewport({ ratio: 1 });
    await shot(page, "moved-again-scope");
    // Esc in the middle of a drag is the drag's: the event and its question stay
    await drag(day, 0, undefined, "Escape");
    await expect(scope).toBeVisible();
    await expect(page.getByTestId("calendar-inspector")).toHaveCSS("opacity", "1");
    expect(await weekly.boundingBox()).toEqual(moved);
    // back where it was: nothing to ask, nothing saved
    await drag(day, -96);
    await expect(scope).toHaveCount(0);
    expect(await weekly.boundingBox()).toEqual(at);
    await drag(0, 48);
    await expect(scope).toBeVisible();
    await drag(0, 48);
    await page.getByTestId("calendar-scope-this").click();
    await expect(scope).toHaveCount(0);
    await expect(page.getByTestId("snack-message")).toHaveText(/^Moved to .*3:00/);
  });
});

test("what's done to events by the pointer is seen: they glide, fade and land, and nothing else moves (plan 535)", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true, motionMs: 75 }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  const save = (title: string, hour: number, day = 22) => rpc.invoke("calendar.save", { draft: { calendarId, title, allDay: false,
    ...(title === "Weekly" && { repeat: { freq: "weekly" as const, interval: 1 } }),
    start: { kind: "zoned", local: `2026-10-${day}T${hour}:00`, zone: "UTC" }, end: { kind: "zoned", local: `2026-10-${day}T${hour + 1}:00`, zone: "UTC" } } }, dev);
  await save("Weekly", 16);
  await save("Lunch", 18);
  await save("Next week", 18, 29);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const grid = page.getByTestId("calendar-time-grid");
  const block = (name: string) => grid.getByTestId("calendar-event").filter({ hasText: name });
  await block("Weekly").scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const log: string[] = [];
    Object.assign(window, { moves: () => log.splice(0) });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const { id } = (args[1] ?? {}) as KeyframeAnimationOptions;
      if (/^calendar-(glide|arrive|leave|lift|land)$/.test(id ?? "") && (this as HTMLElement).style.position !== "fixed") log.push(id!.slice(9) + ":" + (this.textContent?.match(/Weekly|Lunch|Next/)?.[0] ?? ""));
      return animate.apply(this, args);
    };
  });
  const moves = () => page.evaluate(() => (window as unknown as { moves(): string[] }).moves());
  const settled = () => page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.id.startsWith("calendar-")).map((a) => a.finished)).then(() => {}));
  /** (a saved time makes another block: one read may find neither) */
  const place = async (name: string) => {
    for (;;) {
      const box = await block(name).boundingBox();
      if (box) return box;
    }
  };
  const drag = async (name: string, columns: number, hours: number) => {
    const at = await place(name);
    const column = (await grid.getByTestId("calendar-day-column").first().boundingBox())!;
    await page.mouse.move(at.x + 20, at.y + 10);
    await page.mouse.down();
    await page.mouse.move(at.x + 20 + column.width * columns, at.y + 10 + hours * 48, { steps: 6 });
    await page.mouse.up();
  };

  // a drag lifts once, whatever days it crosses, and lands: it's already where it goes. The question fades in, the card back.
  const home = await place("Weekly");
  await drag("Weekly", -2, 1);
  const scope = page.getByTestId("calendar-scope");
  await expect(scope).toBeVisible();
  const dragged = await moves();
  expect(new Set(dragged)).toEqual(new Set(["lift:Weekly", "land:Weekly"]));
  await expect(scope).toHaveCSS("transition-property", "opacity, translate");
  await settled();
  // called off, it glides back, and the card stands beside where it's going
  const card = page.getByTestId("calendar-inspector");
  await scope.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(moves).toEqual(["glide:Weekly"]);
  await settled();
  expect(await place("Weekly")).toEqual(home);
  const beside = (await card.boundingBox())!;
  expect(Math.min(Math.abs(beside.x - home.x - home.width), Math.abs(home.x - beside.x - beside.width))).toBeLessThan(20);
  await page.getByTestId("calendar-inspector-close").click();

  // Undo clicked glides; pressed, it's there at once
  await drag("Lunch", -1, 0);
  await expect(page.getByTestId("snack-message")).toContainText("Moved to");
  await moves();
  await page.getByTestId("snack-action").click();
  await expect.poll(moves).toEqual(["glide:Lunch"]);
  await expect(page.getByTestId("snack-message")).toHaveCount(0);
  await drag("Lunch", -1, 0);
  await expect(page.getByTestId("snack-message")).toContainText("Moved to");
  const away = await place("Lunch");
  await moves();
  await page.keyboard.press("z");
  await expect.poll(() => place("Lunch")).not.toEqual(away);
  expect(await moves()).toEqual([]);

  // two drops, one right after the other: neither comes from where it was. Esc gives a drag up, and the card is back at once
  await drag("Lunch", -1, 0);
  await expect(page.getByTestId("snack-message")).toContainText("Moved to");
  await drag("Lunch", 1, 0);
  await expect.poll(() => place("Lunch")).not.toEqual(away);
  expect((await moves()).filter((m) => !/^(lift|land)/.test(m))).toEqual([]);
  await block("Lunch").click();
  await expect(card).toBeVisible();
  const held = await place("Lunch");
  await page.mouse.move(held.x + 20, held.y + 10);
  await page.mouse.down();
  await page.mouse.move(held.x + 20, held.y + 60, { steps: 4 });
  await expect(card).toHaveCSS("opacity", "0");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCSS("opacity", "1");
  await expect(card).toHaveCSS("transition-property", "none");
  await page.mouse.up();
  await page.getByTestId("calendar-inspector-close").click();
  await moves();

  // deleted it fades where it was, and nothing of the copy stays
  await block("Lunch").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(block("Lunch")).toHaveCount(0);
  await expect.poll(moves).toEqual(["leave:Lunch"]);
  await settled();
  await expect(grid.getByText("Lunch")).toHaveCount(0);
  await page.getByTestId("snack-action").click();
  await expect.poll(moves).toEqual(["arrive:Lunch"]);

  // a calendar's box, off and on; paging, and another window's change, never
  const box = page.getByTestId(`calendar-row-${calendarId}`).getByRole("checkbox");
  await box.click();
  await expect.poll(async () => (await moves()).sort()).toEqual(["leave:Lunch", "leave:Weekly"]);
  await box.click();
  await expect.poll(async () => (await moves()).sort()).toEqual(["arrive:Lunch", "arrive:Weekly"]);
  await page.getByTestId("calendar-next").click();
  await expect(block("Next week")).toBeVisible();
  await page.getByTestId("calendar-prev").click();
  await expect(block("Lunch")).toBeVisible();
  // the only all-day event takes its band with it, and still fades
  await rpc.invoke("calendar.save", { draft: { calendarId, title: "Lunch fair", allDay: true, start: { kind: "date", date: "2026-10-22" }, end: { kind: "date", date: "2026-10-23" } } }, dev);
  const band = page.getByTestId("calendar-band");
  await band.getByRole("button").click({ button: "right" });
  expect(await moves()).toEqual([]);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(band).toHaveCount(0);
  await expect.poll(moves).toEqual(["leave:Lunch"]);
  await save("Lunch", 20, 23);
  await expect(block("Lunch")).toHaveCount(2);
  expect(await moves()).toEqual([]);

  // motion reduced: the box still works, and nothing moves
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await box.click();
  await expect(block("Lunch")).toHaveCount(0);
  expect(await moves()).toEqual([]);
});

test("a new event settles, a hold fills, the card fades, neighbours make room, and an import arrives (plan 536)", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true, motionMs: 75 }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  const save = (title: string, day: number) => rpc.invoke("calendar.save", { draft: { calendarId, title, allDay: false,
    start: { kind: "zoned", local: `2026-10-${day}T16:00`, zone: "UTC" }, end: { kind: "zoned", local: `2026-10-${day}T18:00`, zone: "UTC" } } }, dev);
  await save("Alpha", 21);
  await save("Beta", 22);
  // (over midnight, its evening out of sight)
  await rpc.invoke("calendar.save", { draft: { calendarId, title: "Epsilon", allDay: false,
    start: { kind: "zoned", local: "2026-10-23T04:00", zone: "UTC" }, end: { kind: "zoned", local: "2026-10-23T15:45", zone: "UTC" } } }, dev);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const grid = page.getByTestId("calendar-time-grid");
  const block = (name: string) => grid.getByTestId("calendar-event").filter({ hasText: name });
  await block("Alpha").scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const log: string[] = [];
    Object.assign(window, { moves: () => log.splice(0) });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const { id } = (args[1] ?? {}) as KeyframeAnimationOptions;
      if (/^calendar-(?!opening)/.test(id ?? "")) log.push(id!.slice(9) + ":" + ((this as HTMLElement).style.position === "fixed" ? "card" : this.textContent?.match(/Alpha|Beta|Gamma|Delta|Epsilon|New event/)?.[0] ?? ""));
      return animate.apply(this, args);
    };
  });
  const moves = () => page.evaluate(() => (window as unknown as { moves(): string[] }).moves());
  const settled = () => page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.id.startsWith("calendar-")).map((a) => a.finished)).then(() => {}));
  const card = page.getByTestId("calendar-inspector");
  const close = page.getByTestId("calendar-inspector-close");
  const alpha = (await block("Alpha").boundingBox())!;
  const column = (await grid.getByTestId("calendar-day-column").nth(1).boundingBox())!;
  const free = { x: column.x + 30, y: alpha.y + 220 };

  // closed by the pointer the card fades, a copy that nothing finds; by a key, or on the way to another event, it doesn't
  await block("Alpha").click();
  await expect(card).toBeVisible();
  await close.click();
  await expect(card).toHaveCount(0);
  expect(await moves()).toEqual(["leave:card"]);
  await settled();
  await expect(page.locator("body > [aria-hidden][inert]", { hasText: "Alpha" })).toHaveCount(0);
  await block("Beta").click();
  await expect(card).toBeVisible();
  await block("Alpha").click();
  await expect(page.getByRole("dialog", { name: "Alpha" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  expect(await moves()).toEqual([]);

  // a press fills its box as long as it's held; let go it leaves; dragged, it's a time being chosen
  const box = page.getByTestId("calendar-create-time");
  const fill = box.locator("[data-hold]");
  await page.mouse.move(free.x, free.y);
  await page.mouse.down();
  expect(await fill.evaluate((el) => el.getAnimations()[0]!.effect!.getTiming().duration)).toBe(1500);
  await page.mouse.up();
  await expect(box).toHaveCount(0);
  expect(await moves()).toEqual(["hold:", "leave:"].map((m) => expect.stringContaining(m)));
  await page.mouse.down();
  await page.mouse.move(free.x, free.y + 60, { steps: 4 });
  await expect(fill).toHaveCSS("opacity", "0");
  await page.mouse.up();
  const ghost = page.getByTestId("calendar-ghost");
  await expect(ghost).toBeVisible();
  // (its box was there already: nothing comes in. Let go, it leaves with its card)
  expect(await moves()).toEqual([expect.stringContaining("hold:")]);
  await close.click();
  await expect(ghost).toHaveCount(0);
  expect((await moves()).sort()).toEqual(["leave:New event", "leave:card"]);

  // made where nothing was drawn it comes in; added, there's always one of the two, and the saved one lands
  await page.mouse.dblclick(free.x, free.y);
  await expect(ghost).toBeVisible();
  expect(await moves()).toContain("arrive:New event");
  await page.getByTestId("calendar-title").fill("Gamma");
  await page.evaluate(() => {
    const seen = { least: 9 };
    Object.assign(window, { seen });
    const at = "[data-testid=calendar-time-grid] :is([data-testid=calendar-ghost], [data-testid=calendar-event])";
    const look = () => {
      seen.least = Math.min(seen.least, [...document.querySelectorAll(at)].filter((el) => el.textContent!.includes("Gamma")).length);
      if (document.querySelector("[data-testid=calendar-inspector]")) requestAnimationFrame(look);
    };
    look();
  });
  await card.getByTestId("calendar-keep").click();
  await expect(block("Gamma")).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { seen: { least: number } }).seen.least)).toBe(1);
  expect((await moves()).sort()).toEqual(["land:Gamma", "leave:card"]);

  // dropped on one that starts then, both go to half the column; Undo gives it back
  const beta = (await block("Beta").boundingBox())!;
  await page.mouse.move(beta.x + 20, beta.y + 12);
  await page.mouse.down();
  await page.mouse.move(beta.x + 20 - column.width, beta.y + 12, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId("snack-message")).toContainText("Moved to");
  // (each once: the save that follows finds them on their way)
  expect((await moves()).filter((m) => !m.startsWith("lift")).sort()).toEqual(["glide:Alpha", "glide:Beta", "land:Beta"]);
  await settled();
  expect((await block("Alpha").boundingBox())!.width).toBeLessThan(alpha.width * 0.6);
  await page.getByTestId("snack-action").click();
  await expect.poll(async () => (await moves()).sort()).toEqual(["glide:Alpha", "glide:Beta"]);
  await settled();
  expect(await block("Alpha").boundingBox()).toEqual(alpha);

  // a file of events: they come in, though it isn't a change to one that was drawn
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//y//EN", "BEGIN:VEVENT", "UID:delta@example.com", "DTSTAMP:20261001T000000Z", "DTSTART:20261023T160000Z", "DTEND:20261023T170000Z", "SUMMARY:Delta", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.items.add(new File([text], "delta.ics", { type: "text/calendar" }));
    const at = document.querySelector("[data-testid=calendar-hours]")!;
    for (const type of ["dragover", "drop"]) at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  }, ics);
  await page.getByRole("dialog").getByRole("button", { name: "Import events" }).click();
  await expect(block("Delta")).toBeVisible();
  expect(await moves()).toEqual(["arrive:Delta"]);

  // an event with nothing to ask is deleted from its menu without its card
  await page.evaluate(() => {
    const cards = { seen: 0 };
    Object.assign(window, { cards });
    new MutationObserver(() => { if (document.querySelector("[data-testid=calendar-inspector]")) cards.seen++; }).observe(document.body, { childList: true, subtree: true });
  });
  await block("Delta").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(block("Delta")).toHaveCount(0);
  await expect.poll(moves).toEqual(["leave:Delta"]);
  expect(await page.evaluate(() => (window as unknown as { cards: { seen: number } }).cards.seen)).toBe(0);

  // motion reduced: no fill, no copy
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await page.mouse.move(free.x, free.y + 100);
  await page.mouse.down();
  await expect(box).toBeVisible();
  await expect(fill).toBeHidden();
  await page.mouse.up();
  await block("Alpha").click();
  await close.click();
  await expect(card).toHaveCount(0);
  expect(await moves()).toEqual([]);
});

test("all day keeps the new event and its card together, a new date glides, and what comes into the card, Settings and the calendars' list moves softly (plan 538)", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true, motionMs: 75 }, dev);
  const home = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable && c.accountId !== null)!;
  const save = (title: string, day: number, more: object = {}) => rpc.invoke("calendar.save", { draft: { calendarId: home.id, title, allDay: false,
    start: { kind: "zoned", local: `2026-10-${day}T16:00`, zone: "UTC" }, end: { kind: "zoned", local: `2026-10-${day}T18:00`, zone: "UTC" }, ...more } }, dev);
  await save("Alpha", 21);
  await save("Beta", 22);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const grid = page.getByTestId("calendar-time-grid");
  const block = (name: string) => grid.getByTestId("calendar-event").filter({ hasText: name });
  await block("Alpha").scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const log: string[] = [];
    Object.assign(window, { moves: () => log.splice(0) });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const { id } = (args[1] ?? {}) as KeyframeAnimationOptions;
      if (/^calendar-(?!opening)/.test(id ?? "")) log.push(id!.slice(9) + ":" + ((this as HTMLElement).style.position === "fixed" ? "card" : this.textContent?.match(/Alpha|Beta|Climbing|New event/)?.[0] ?? ""));
      // (what fades must still be in the page to be seen)
      if (id === "calendar-leave") queueMicrotask(() => requestAnimationFrame(() => { if (!this.isConnected) log.push("cut:" + this.textContent); }));
      return animate.apply(this, args);
    };
  });
  const moves = () => page.evaluate(() => (window as unknown as { moves(): string[] }).moves()).then((all) => all.sort());
  const card = page.getByTestId("calendar-inspector");
  const ghost = page.getByTestId("calendar-ghost");
  const band = page.getByTestId("calendar-band");
  const allDay = page.getByTestId("calendar-all-day");
  const box = async (at: Locator) => (await at.boundingBox())!;
  /** how far the card is from the side of the preview (far, when it isn't level with it) */
  const beside = async () => {
    const [c, g] = [await box(card), await box(ghost)];
    const level = c.y < g.y + g.height + 10 && c.y + c.height > g.y;
    return level ? Math.min(Math.abs(c.x - (g.x + g.width)), Math.abs(g.x - (c.x + c.width))) : 999;
  };
  const hours = page.getByTestId("calendar-hours");

  await scenario("all day: the preview goes to the all-day row and back to its time, its card beside it, the hours where they were", async () => {
    const column = await box(grid.getByTestId("calendar-day-column").nth(1));
    await page.mouse.dblclick(column.x + 30, (await box(block("Alpha"))).y + 220);
    await expect(ghost).toBeVisible();
    await detail(page, "when");
    // (the page may still be scrolling to show it)
    await expect.poll(async () => { const y = (await box(ghost)).y; await page.waitForTimeout(60); return (await box(ghost)).y === y; }).toBe(true);
    const alpha = await box(block("Alpha"));
    const timed = await box(ghost);
    const time = await page.getByTestId("calendar-start-time").innerText();
    await moves();
    await allDay.click();
    await expect(band.getByTestId("calendar-ghost")).toHaveText("New event");
    await expect(ghost).toHaveCount(1);
    expect(await moves()).toEqual(["arrive:New event", "leave:New event"]);
    expect(Math.abs((await box(ghost)).x - timed.x)).toBeLessThan(3);
    await expect.poll(beside).toBeLessThan(20);
    await expect.poll(async () => (await box(block("Alpha"))).y).toBeCloseTo(alpha.y, 0);
    await page.screenshot({ path: `${process.env.CALENDAR_SHOTS ?? "test-results"}/538-all-day.png` });
    await allDay.click();
    await expect(band).toHaveCount(0);
    await expect(page.getByTestId("calendar-start-time")).toHaveText(time, { useInnerText: true });
    await expect.poll(async () => (await box(ghost)).y).toBeCloseTo(timed.y, 0);
    expect(await moves()).toEqual(["arrive:New event", "leave:New event"]);
    // by a key it's there at once
    await allDay.press("Space");
    await expect(band.getByTestId("calendar-ghost")).toBeVisible();
    await allDay.press("Space");
    await expect(band).toHaveCount(0);
    expect(await moves()).toEqual([]);
    // time kept around it is the hours' to show
    await more(page, "calendar-menu-options");
    await page.getByTestId("calendar-buffer-before").click();
    await page.getByRole("option", { name: "30 min", exact: true }).click();
    await expect(page.getByTestId("calendar-reserved-before")).toHaveCount(1);
    await detail(page, "when");
    await allDay.click();
    await expect(page.getByTestId("calendar-reserved-before")).toHaveCount(0);
    await allDay.click();
    await expect(page.getByTestId("calendar-reserved-before")).toHaveCount(1);
    // let go of from the all-day row, which goes with it, it still fades
    await allDay.click();
    await expect.poll(() => ghost.evaluate((el) => el.getAnimations().length)).toBe(0);
    await moves();
    await page.getByTestId("calendar-inspector-close").click();
    await expect(band).toHaveCount(0);
    await page.waitForTimeout(50);
    expect(await moves()).toEqual(["leave:New event", "leave:card"]);
  });

  await scenario("over more than a day it's in the all-day row too, its card with it", async () => {
    const column = await box(grid.getByTestId("calendar-day-column").nth(1));
    await page.mouse.dblclick(column.x + 30, (await box(block("Alpha"))).y + 220);
    await detail(page, "when");
    await page.getByTestId("calendar-end-date").click();
    await page.getByTestId("calendar-end-picker").getByRole("button", { name: /October 21/ }).click();
    await expect(band.getByTestId("calendar-ghost")).toBeVisible();
    await expect.poll(beside).toBeLessThan(20);
    await page.getByTestId("calendar-end-date").click();
    await page.getByTestId("calendar-end-picker").getByRole("button", { name: /October 19/ }).click();
    await expect(band).toHaveCount(0);
    await expect.poll(beside).toBeLessThan(20);
  });

  await scenario("another day picked: the preview glides there, and its card follows", async () => {
    const from = await box(ghost);
    await moves();
    await page.getByTestId("calendar-start-date").click();
    await page.getByTestId("calendar-start-picker").getByRole("button", { name: /October 23/ }).click();
    await expect.poll(async () => (await box(ghost)).x).toBeGreaterThan(from.x + 100);
    expect(await moves()).toEqual(["glide:New event"]);
    await expect.poll(beside).toBeLessThan(20);
    // typed: at once
    await page.getByTestId("calendar-start-time").getByRole("spinbutton").first().press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await box(ghost)).y).not.toBeCloseTo(from.y, 0);
    expect(await moves()).toEqual([]);
    // kept as an all-day event, it's where its preview was
    await allDay.click();
    await page.getByTestId("calendar-title").fill("Beta day");
    await expect.poll(() => ghost.evaluate((el) => el.getAnimations().length)).toBe(0);
    const was = await box(ghost);
    await moves();
    await card.getByTestId("calendar-keep").click();
    const kept = band.getByRole("button", { name: /Beta day/ });
    await expect(kept).toBeVisible();
    await expect(ghost).toHaveCount(0);
    expect(await box(kept)).toEqual(was);
    expect(await moves()).toEqual(["leave:card"]);
  });

  await scenario("a saved event gets its time back, after an Undo too; and the hours are where they were left, back from another day", async () => {
    await block("Alpha").click();
    await detail(page, "when");
    const time = page.getByTestId("calendar-start-time");
    const said = await time.innerText();
    const saved = async (all: boolean) => expect.poll(async () => (await rpc.invoke("calendar.range", { fromMs: Date.UTC(2026, 9, 18), toMs: Date.UTC(2026, 9, 25) }, dev)).find((i) => i.title === "Alpha")?.allDay).toBe(all);
    await allDay.click();
    await saved(true);
    await allDay.click();
    await saved(false);
    await expect(time).toHaveText(said, { useInnerText: true });
    await page.getByTestId("snack-action").click();
    await saved(true);
    await expect(allDay).toBeChecked();
    await allDay.click();
    await saved(false);
    await expect(time).toHaveText(said, { useInnerText: true });
    await page.getByTestId("calendar-inspector-close").click();
    await expect(card).toHaveCount(0);
    // (Friday has the all-day event, Wednesday none)
    await hours.evaluate((el) => { el.scrollTop = 200; });
    for (let n = 0; n < 2; n++) {
      await page.getByTestId("calendar-day-head").nth(3).getByRole("button").click();
      await expect(grid.getByTestId("calendar-day-head")).toHaveCount(1);
      await expect(band).toHaveCount(0);
      await page.getByTestId("calendar-views").getByRole("button", { name: "Week" }).click();
      await expect(band).toBeVisible();
      await expect.poll(() => hours.evaluate((el) => el.scrollTop)).toBe(200);
    }
    await moves();
  });

  await scenario("the first guest brings the foot, an overlap its note: softly, and the card stays put; opened with them, they're there", async () => {
    const coming = (at: Locator) => at.evaluate((el) => el.className.includes("starting:"));
    await block("Alpha").click();
    await detail(page, "guests");
    const top = (await box(card)).y;
    const field = page.getByTestId("calendar-guests-input");
    const foot = page.getByTestId("calendar-card-foot");
    await expect(foot).toHaveCount(0);
    await field.fill("ana@example.org");
    // (let go of by the pointer)
    await page.getByTestId("calendar-section-guests").click();
    await expect(foot).toBeVisible();
    expect((await box(card)).y).toBeCloseTo(top, 0);
    expect(await coming(foot)).toBe(true);
    await save("Clash", 21, { start: { kind: "zoned", local: "2026-10-21T17:00", zone: "UTC" } });
    const note = card.getByTestId("calendar-conflict");
    await expect(note).toContainText("Clash");
    expect(await coming(note)).toBe(true);
    await page.getByTestId("calendar-inspector-close").click();
    await expect(card).toHaveCount(0);
    await block("Alpha").click();
    await expect(note).toBeVisible();
    expect(await coming(note)).toBe(false);
    expect(await coming(foot)).toBe(false);
    await page.getByTestId("calendar-inspector-close").click();
    await expect(card).toHaveCount(0);
  });

  await scenario("a calendar deleted: its row closes and its event fades", async () => {
    await rpc.invoke("calendar.createCalendar", { id: home.id, key: home.createKey!, name: "Climbing" }, dev);
    const climbing = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.name === "Climbing")!;
    await save("Climbing wall", 23, { calendarId: climbing.id });
    const row = page.getByTestId(`calendar-row-${climbing.id}`);
    await expect(block("Climbing wall")).toBeVisible();
    await moves();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete calendar" }).click();
    await page.getByTestId("calendar-delete-dialog").getByRole("button", { name: "Delete calendar" }).click();
    await expect(row).toHaveCount(0);
    await expect(block("Climbing wall")).toHaveCount(0);
    expect(await moves()).toEqual(["leave:Climbing", "row-close:Climbing"]);
    await expect(page.getByTestId("calendar-surface").locator("[aria-hidden][inert]", { hasText: "Climbing" })).toHaveCount(0);
  });

  await scenario("Calendar turned on in Settings: all it shows comes in as one", async () => {
    await rpc.invoke("settings.update", { calendarEnabled: false }, dev);
    // (nothing is known of the calendars, and they take a moment to be read)
    await fresh(page);
    const service = (server.backend as unknown as { calendar: { state(...args: unknown[]): Promise<unknown> } }).calendar;
    const state = service.state;
    service.state = async (...args) => { await new Promise((done) => setTimeout(done, 150)); return state.apply(service, args); };
    await page.keyboard.press("Meta+,");
    await page.getByRole("tab", { name: "Calendar" }).or(page.getByRole("button", { name: "Calendar", exact: true })).first().click();
    const all = page.getByTestId("calendar-settings");
    await expect(all).toHaveCount(0);
    await page.evaluate((name) => {
      const frames: string[] = [];
      Object.assign(window, { frames });
      const look = () => {
        const el = document.querySelector<HTMLElement>("[data-testid=calendar-settings]");
        if (el) frames.push(Number(getComputedStyle(el).opacity) === 0 ? (el.inert ? "waits" : "hidden") : el.textContent!.includes(name) ? "whole" : "empty");
        if (frames.at(-1) !== "whole") requestAnimationFrame(look);
      };
      look();
    }, home.name);
    await page.getByTestId("calendar-use").click();
    await expect(all).toHaveCSS("opacity", "1");
    expect(await all.evaluate((el) => el.className.includes("transition-opacity"))).toBe(true);
    await expect(page.getByTestId("calendar-list")).toContainText(home.name);
    // never seen before its calendars are in it, nor reached by a key
    const frames = await page.evaluate(() => (window as unknown as { frames: string[] }).frames);
    expect(frames[0]).toBe("waits");
    expect(frames).not.toContain("empty");
    service.state = state;
  });
});

test("Calendar switches events in place, with motion only for pointer input", { tag: "@design" }, async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true, motionMs: 100 }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  const standup = await rpc.invoke("calendar.save", { draft: {
    calendarId, title: "Stand-up", allDay: false,
    start: { kind: "zoned", local: "2026-10-22T18:00", zone: "UTC" },
    end: { kind: "zoned", local: "2026-10-22T18:15", zone: "UTC" },
  } }, dev);
  for (const title of ["Design session", "Team check-in"]) {
    await rpc.invoke("calendar.save", { draft: {
      calendarId, title, allDay: false,
      start: { kind: "zoned", local: "2026-10-22T16:00", zone: "UTC" },
      end: { kind: "zoned", local: "2026-10-22T17:00", zone: "UTC" },
    } }, dev);
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1100, height: 760 });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const grid = page.getByTestId("calendar-time-grid");
  const block = (name: string) => grid.getByRole("button", { name: new RegExp(name) });
  const short = block("Stand-up");
  await short.scrollIntoViewIfNeeded();
  const edge = (await short.boundingBox())!;
  // a quarter hour is one 20 px box, less its gaps, and is pressed for 24
  expect(edge.height).toBeCloseTo(18);
  expect(await short.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [box.top + 0.5, box.bottom + 4.5].every((y) => el.contains(document.elementFromPoint(box.x + box.width / 2, y)));
  })).toBe(true);
  await expect(short).toContainText("12:00");
  const start = block("Design session").locator("[data-calendar-clock]");
  await expect(start).toHaveText("10:00 AM");
  expect(await clockShown(start)).not.toBe("cut");
  // both words are read whole in a half column
  const label = block("Design session").getByText("Design session", { exact: true });
  expect(await label.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot(page, "week-overlap");
  await page.setViewportSize({ width: 1180, height: 760 });
  const clock = short.locator("span.tabular-nums");
  await expect(clock).toBeVisible();
  expect(await clock.evaluate((el) => {
    const paint = el.closest("button")!.getBoundingClientRect();
    const line = el.getBoundingClientRect();
    return line.top >= paint.top && line.bottom <= paint.bottom;
  })).toBe(true);
  await page.setViewportSize({ width: 1100, height: 760 });
  await rpc.invoke("calendar.save", { id: standup.event.id, draft: {
    calendarId, title: "Stand-up", allDay: false,
    start: { kind: "zoned", local: "2026-10-22T18:00", zone: "UTC" },
    end: { kind: "zoned", local: "2026-10-22T19:00", zone: "UTC" },
  } }, dev);
  await expect.poll(async () => (await short.boundingBox())!.height).toBeGreaterThan(edge.height);
  await short.focus();
  await short.evaluate((el) => el.setAttribute("data-original", "true"));
  const collision = await rpc.invoke("calendar.save", { draft: {
    calendarId, title: "Conflict", allDay: false,
    start: { kind: "zoned", local: "2026-10-22T18:00", zone: "UTC" },
    end: { kind: "zoned", local: "2026-10-22T19:00", zone: "UTC" },
  } }, dev);
  await expect(block("Conflict")).toBeVisible();
  await expect(short).toBeFocused();
  await rpc.invoke("calendar.delete", { id: collision.event.id }, dev);
  await expect(block("Conflict")).toHaveCount(0);
  await expect(short).toBeFocused();
  await expect(short).toHaveAttribute("data-original", "true");
  const first = block("Design session");
  const second = block("Team check-in");
  const left = (await first.boundingBox())!;
  const right = (await second.boundingBox())!;
  expect(Math.min(left.x, right.x) + left.width).toBeLessThanOrEqual(Math.max(left.x, right.x));
  await first.hover();
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText("Design session");
  await shot(page, "collision");
  await page.getByTestId("calendar-day-head").getByRole("button", { name: /Thu/ }).press("Enter");
  await expect(page.getByTestId("calendar-view-day")).toBeFocused();
  await expect(page.getByTestId("calendar-day-list")).toBeVisible();
  // Week's tooltip is gone; the still pointer may rest on another event here, which shows its own
  await expect(page.locator("[data-slot=tooltip-content][data-open]").filter({ hasText: "Design session" })).toHaveCount(0);
  const title = page.getByTestId("calendar-detail-title");
  const fields = page.getByTestId("calendar-inspector-body");
  const inspector = page.getByTestId("calendar-inspector");
  const sidebar = page.getByTestId("calendar-sidebar");
  await page.evaluate(() => {
    document.addEventListener("transitionrun", (e) => {
      const node = e.target;
      if (!(node instanceof HTMLElement)) return;
      if (node.dataset.testid === "calendar-inspector-body")
        node.dataset.started = [node.dataset.started, e.propertyName].filter(Boolean).join(" ");
      const block = node.closest<HTMLElement>("[data-testid=calendar-event]");
      if (block && e.propertyName === "opacity") {
        if (e.pseudoElement === "::after") block.dataset.handle = "true";
        else block.dataset.tint = "true";
      }
    });
  });
  await first.hover();
  await expect(first).toHaveAttribute("data-tint", "true");
  await expect(first).toHaveAttribute("data-handle", "true");
  const before = await grid.boundingBox();
  await first.click();
  await expect(title).toHaveText("Design session");
  await expect(inspector).toBeVisible();
  await expect(inspector).toHaveAttribute("data-side", /^(top|bottom)$/);
  expect(await grid.boundingBox()).toEqual(before);
  await inspector.evaluate((el) => el.setAttribute("data-original", "true"));
  await grid.evaluate((el) => el.setAttribute("data-original", "true"));

  // Hold the backend read open. The previous card and full Day layout must stay in place.
  const service = (server.backend as { calendar: { event: (...args: unknown[]) => Promise<unknown> } }).calendar;
  const read = service.event;
  let release!: () => void;
  const delay = new Promise<void>((resolve) => { release = resolve; });
  let waiting = false;
  service.event = async (...args) => {
    waiting = true;
    await delay;
    return read.apply(service, args);
  };
  try {
    await second.click();
    await expect.poll(() => waiting).toBe(true);
    await expect(title).toHaveText("Design session");
    await expect(sidebar).toBeVisible();
    await expect(page.getByTestId("calendar-day-list")).toBeVisible();
  } finally {
    service.event = read;
    release();
  }
  await expect(title).toHaveText("Team check-in");
  await expect(fields).toHaveAttribute("data-started", "opacity");
  await expect(grid).toHaveAttribute("data-original", "true");
  await expect(inspector).toHaveAttribute("data-original", "true");
  await shot(page, "inspector-swap");
  await page.getByTestId("calendar-edit").press("Enter");
  await expect(page.getByTestId("calendar-title")).toBeFocused();
  await expect(inspector).toHaveAttribute("data-original", "true");
  await page.getByTestId("calendar-title").press("Enter");
  await expect(title).toBeVisible();
  await expect(inspector).toHaveAttribute("data-original", "true");
  await page.keyboard.press("Meta+1");
  await expect(inspector).toHaveCount(0);
  await page.keyboard.press("Meta+2");
  await expect(title).toHaveText("Team check-in");
  await expect(fields).toHaveCSS("transition-duration", "0s");
  await page.getByTestId("calendar-edit").click();
  await expect(page.getByTestId("calendar-title")).toBeFocused();
  await sidebar.getByTestId("surface-mail").click();
  await expect(inspector).toHaveCount(0);
  await page.keyboard.press("Meta+2");
  await expect(page.getByTestId("calendar-title")).toBeVisible();
  await expect(fields).toHaveCSS("transition-duration", "0s");
  await page.getByTestId("calendar-title").press("Enter");
  await inspector.evaluate((el) => el.setAttribute("data-original", "true"));

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(sidebar).toBeVisible();
  await first.press("Enter");
  await expect(title).toHaveText("Design session");
  await expect(page.getByTestId("calendar-edit")).toBeFocused();
  await expect(fields).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Also switch via the Day panel's next event.
  await second.click();
  await expect(title).toHaveText("Team check-in");
  await page.getByTestId("calendar-day-list").getByTestId("calendar-event").filter({ hasText: "Design session" }).click();
  await expect(title).toHaveText("Design session");
  await second.click();
  await expect(title).toHaveText("Team check-in");
  await expect(fields).toHaveCSS("transition-duration", "0s");
  await expect(inspector).toHaveAttribute("data-original", "true");
  await first.press("Enter");
  await expect(page.getByTestId("calendar-edit")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByTestId("calendar-section-when").click();
  const minute = page.getByTestId("calendar-start-time").getByRole("spinbutton").nth(1);
  await minute.press("ArrowUp");
  await minute.press("Enter");
  await expect(page.getByTestId("calendar-section-when")).toContainText("10:01");
  await minute.press("ArrowUp");
  await minute.press("Escape");
  await expect(minute).toHaveAttribute("aria-valuenow", "1");
  await minute.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(first).toBeFocused();
  await first.press("Enter");
  await page.getByTestId("calendar-section-when").click();
  await expect(minute).toHaveAttribute("aria-valuenow", "1");
  await minute.press("ArrowUp");
  await page.keyboard.press("Tab");
  await page.getByTestId("calendar-section-when").click();
  await expect(inspector).toContainText("10:02");
  await page.keyboard.press("Meta+z");
  await expect(inspector).toContainText("10:01");
  await page.keyboard.press("Escape");

  // A full Day range crossing noon must yield to the title in a crowded column.
  const count = Math.round((await grid.getByTestId("calendar-day-column").boundingBox())!.width / 110);
  for (let n = 0; n < count; n++) await rpc.invoke("calendar.save", { draft: {
    calendarId, title: `Huddle ${n}`, allDay: false,
    start: { kind: "zoned", local: "2026-10-22T17:50", zone: "UTC" },
    end: { kind: "zoned", local: "2026-10-22T18:10", zone: "UTC" },
  } }, dev);
  await expect(block("Huddle")).toHaveCount(count);
  expect(await clockShown(block("Huddle 0").locator("[data-calendar-clock]"))).toBe("out");
  expect((await block("Huddle 0").getByText("Huddle 0", { exact: true }).boundingBox())!.width).toBeGreaterThan(40);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await rpc.invoke("settings.update", { motionMs: 0 }, dev);
  await fresh(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await page.keyboard.press("Meta+2");
  await second.click();
  await expect(title).toHaveText("Team check-in");
  await first.click();
  await expect(title).toHaveText("Design session");
  await expect(fields).toHaveCSS("transition-duration", "0s");
  await page.keyboard.press("Escape");
  await rpc.invoke("calendar.save", { draft: {
    calendarId, title: "Retrospectives", allDay: false,
    start: { kind: "zoned", local: "2026-10-20T18:45", zone: "UTC" },
    end: { kind: "zoned", local: "2026-10-20T19:45", zone: "UTC" },
  } }, dev);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByTestId("calendar-view-month").click();
  const word = page.getByTestId("calendar-month").getByText("Retrospectives", { exact: true });
  await expect(word).toBeVisible();
  expect(await word.evaluate((el) => {
    const lines = el.getClientRects();
    const clock = el.previousElementSibling!.getBoundingClientRect();
    return lines.length === 1 && lines[0]!.right <= clock.left + 1;
  })).toBe(true);
});

test("event date shortcuts choose dates from today in Starts and Ends", { tag: "@design" }, async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  await fresh(page);
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.keyboard.press("Meta+2");
  await page.keyboard.press("c");
  await page.getByTestId("calendar-section-when").click();
  const start = page.getByTestId("calendar-start-date");
  const end = page.getByTestId("calendar-end-date");
  const picker = page.getByTestId("calendar-start-picker");
  const endPicker = page.getByTestId("calendar-end-picker");
  const inspector = page.getByTestId("calendar-inspector");
  await start.press("Enter");
  await expect(picker.getByRole("button", { name: /^Today.*Oct 22/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(start).toBeFocused();
  await start.click();
  await shot(page, "event-date");
  await axeBothModes(page, "[data-testid=calendar-start-picker]");
  await picker.getByRole("button", { name: /^Next week.*Oct 29/ }).press("Enter");
  await expect(start).toBeFocused();
  await expect(start).toHaveText("Thu, Oct 29");
  await expect(end).toHaveText("Thu, Oct 29");
  await end.click();
  await endPicker.getByRole("button", { name: /^Today.*Oct 22/ }).click();
  await expect(end).toHaveAttribute("aria-invalid", "true");
  await expect(inspector.getByRole("alert")).toContainText("The end is before the start");
  await end.click();
  await endPicker.getByRole("button", { name: /^In 2 weeks.*Nov 5/ }).click();
  await expect(end).toHaveText("Thu, Nov 5");
  await expect(inspector.getByRole("alert")).toHaveCount(0);
  await start.click();
  await picker.getByRole("button", { name: /^Tomorrow.*Oct 23/ }).click();
  await expect(start).toHaveText("Fri, Oct 23");
  await expect(end).toHaveText("Fri, Oct 30");
  await end.click();
  await endPicker.getByRole("button", { name: /^Next month.*Nov 22/ }).click();
  await expect(end).toHaveText("Sun, Nov 22");
  await end.click();
  await expect(endPicker.locator('button[data-selected]')).toHaveAttribute("data-day", "2026-11-22");
  await expect(endPicker.getByRole("button", { name: /^Next month/ })).not.toHaveAttribute("aria-current", "date");
  await endPicker.locator('button[data-day="2026-11-23"]').click();
  await expect(end).toHaveText("Mon, Nov 23");
  await page.getByTestId("calendar-all-day").click();
  await end.click();
  await endPicker.getByRole("button", { name: /^Tomorrow/ }).click();
  await expect(end).toHaveText("Fri, Oct 23");
  await page.getByTestId("calendar-title").fill("Team day");
  await page.getByTestId("calendar-title").press("Enter");
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Team day");
  const fromMs = Date.parse("2026-10-22T00:00Z");
  const events = await rpc.invoke("calendar.range", { fromMs, toMs: fromMs + 7 * 86400000 }, dev);
  expect(events.find((e) => e.title === "Team day")).toMatchObject({ allDay: true, startMs: fromMs + 86400000, endMs: fromMs + 2 * 86400000 });

  await scenario("recurring shortcuts preserve wall times and hand keyboard focus to the scope question", async () => {
    await page.getByTestId("calendar-inspector-close").click();
    const calendarId = events.find((e) => e.title === "Team day")!.calendarId;
    const { event } = await rpc.invoke("calendar.save", { draft: {
      calendarId, title: "Weekly catch-up", allDay: false, repeat: { freq: "weekly", interval: 1 },
      start: { kind: "zoned", local: "2026-10-22T11:15:45", zone: "America/Mexico_City" },
      end: { kind: "zoned", local: "2026-10-22T12:00:15", zone: "America/Mexico_City" },
    } }, dev);
    await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Weekly catch-up/ }).click();
    await detail(page, "notes");
    const notes = page.getByTestId("calendar-notes");
    await notes.fill("Crew call at 6");
    await notes.press("Tab");
    await expect(page.getByTestId("calendar-scope-this")).toBeVisible();
    await page.getByTestId("calendar-inspector-close").click();
    await expect(page.getByTestId("calendar-scope")).toHaveCount(0);
    await expect(page.getByTestId("calendar-section-notes")).toBeFocused();
    await more(page, "calendar-delete");
    await page.getByTestId("calendar-scope").getByRole("button", { name: "Cancel" }).click();
    await expect(notes).toHaveValue("Crew call at 6");
    await detail(page, "where");
    await page.getByTestId("calendar-location").fill("Pier 9");
    await detail(page, "notes");
    await expect(notes).toBeFocused();
    await notes.fill("Crew call at 7");
    await page.getByTestId("calendar-inspector-close").click();
    await expect(page.getByTestId("calendar-scope")).toContainText("Press Esc to keep editing. Cancel discards your changes.");
    await shot(page, "scope-revision");
    await page.getByTestId("calendar-scope-all").click();
    await expect(page.getByTestId("calendar-scope")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    await expect.poll(() => rpc.invoke("calendar.event", { id: event.id }, dev)).toMatchObject({ notes: "Crew call at 7", location: "Pier 9" });
    await page.getByTestId("calendar-section-when").click();
    await start.press("Enter");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("m");
    await page.keyboard.press("c");
    await expect(page.getByTestId("calendar-time-grid")).toBeVisible();
    await expect(picker).toBeVisible();
    await picker.getByRole("button", { name: /^Today.*Oct 22/ }).press("Enter");
    await expect(start).toBeFocused();
    await expect(page.getByTestId("calendar-scope")).toHaveCount(0);
    await start.press("Enter");
    await picker.getByRole("button", { name: /^Tomorrow/ }).press("Enter");
    const one = page.getByTestId("calendar-scope-this");
    await expect(one).toBeFocused();
    await one.press("Enter");
    await expect(page.getByTestId("calendar-scope")).toHaveCount(0);
    const range = await rpc.invoke("calendar.range", { fromMs, toMs: fromMs + 7 * 86400000 }, dev);
    const moved = range.filter((e) => e.title === event.title);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ startMs: Date.parse("2026-10-23T17:15:45Z"), endMs: Date.parse("2026-10-23T18:00:15Z") });
    // plan 529: Undo leaves the card open on what it restored, with nothing left to save
    const when = page.getByTestId("calendar-section-when");
    await expect(when).toContainText("Fri, Oct 23");
    await page.getByTestId("calendar-main").getByRole("button", { name: /^Undo: Moved/ }).click();
    await expect(when).toContainText("Thu, Oct 22");
    await page.getByTestId("calendar-inspector-close").click();
    await expect(inspector).toHaveCount(0);
  });
});

test("Switching sections keeps incomplete times and invalid guests in the event editor", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { calendarEnabled: true }, { clientId: "setup", origin: "dev" });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const hours = (await page.getByTestId("calendar-hours").boundingBox())!;
  const column = (await page.getByTestId("calendar-day-column").nth(3).boundingBox())!;
  const x = column.x + column.width / 2;
  const y = column.y + Math.ceil((hours.y + 180 - column.y) / 48) * 48 + 6; // just past an hour, wherever the hours open
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 48, { steps: 3 });
  await expect(page.getByTestId("calendar-create-time")).toHaveText(/:00.* – \d+:15 [AP]M$/);
  await page.mouse.up();
  const title = page.getByTestId("calendar-title");
  await expect(title).toBeFocused();
  await page.keyboard.type("Design lunch");
  const other = page.getByTestId("calendar-section-notes");
  await title.press("Enter");
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Design lunch");
  await page.getByTestId("calendar-section-when").click();
  const minute = page.getByTestId("calendar-start-time").getByRole("spinbutton").nth(1);
  const initialMinute = await minute.getAttribute("aria-valuenow");
  await minute.press("Backspace");
  await expect(minute).toHaveAttribute("data-placeholder", "true");
  await minute.press("Escape");
  await expect(minute).not.toHaveAttribute("data-placeholder", "true");
  await expect(minute).toHaveAttribute("aria-valuenow", initialMinute!);
  await expect(minute).toBeFocused();
  await minute.press("Backspace");
  await expect(minute).toHaveAttribute("data-placeholder", "true");
  await other.click();
  await expect(minute).toBeVisible();
  await expect(page.getByTestId("calendar-inspector")).toContainText("Enter a complete time");
  await minute.press("3");
  await minute.press("0");
  await minute.press("ArrowUp");
  await minute.press("Enter");
  await expect(page.getByTestId("calendar-section-when")).toContainText(":31");
  await minute.press("ArrowUp");
  await minute.press("Escape");
  await expect(minute).toHaveAttribute("aria-valuenow", "31");
  await detail(page, "guests");
  await page.getByTestId("calendar-guests-input").click();
  await page.keyboard.type("incomplete-address");
  await other.click();
  await expect(page.getByTestId("calendar-guests")).toContainText("incomplete-address");
  await page.getByTestId("calendar-inspector-close").click();
  const invalid = page.getByTestId("calendar-guests").getByTestId("recipient-chip");
  await expect(invalid).toBeFocused();
  await expect(invalid).toHaveText(/incomplete-address/);
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Design lunch");
  await page.keyboard.press("Backspace");
  await expect(invalid).toHaveCount(0);
  await page.getByTestId("calendar-inspector-close").click();
  await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
});

test("the card stands beside a low event, down to the last hour (plan 531)", async ({ app: page, server }) => {
  const dev = { clientId: "setup", origin: "dev" as const };
  const rpc = server.backend.server;
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  await fresh(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const now = await page.evaluate(() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); });
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  for (const [title, from, to] of [["Low dinner", "19:00", "20:30"], ["Last call", "23:00", "23:45"]] as const)
    await rpc.invoke("calendar.save", { draft: { calendarId, title, allDay: false,
      start: { kind: "zoned", local: `${now}T${from}`, zone }, end: { kind: "zoned", local: `${now}T${to}`, zone } } }, dev);
  await page.keyboard.press("Meta+2");
  const card = page.getByTestId("calendar-inspector");
  const grid = page.getByTestId("calendar-hours");
  for (const title of ["Low dinner", "Last call"]) {
    const event = page.getByTestId("calendar-event").filter({ hasText: title });
    await expect(event).toBeVisible();
    await grid.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await event.click();
    await expect(page.getByTestId("calendar-section-notes")).toBeVisible();
    const beside = async () => {
      const [c, e] = [(await card.boundingBox())!, (await event.boundingBox())!];
      return c.y < e.y + e.height / 2 && c.y + c.height >= Math.min(e.y + e.height, 988) && c.y + c.height <= 988;
    };
    await expect.poll(beside).toBe(true);
    await expect(card.locator("[data-slot=popover-arrow]")).toBeVisible();
    await shot(page, `low-${title === "Last call" ? "last" : "dinner"}`);
    await detail(page, "when");
    await expect(page.getByTestId("calendar-start-time")).toBeInViewport({ ratio: 1 });
    await expect.poll(beside).toBe(true);
    expect(await page.getByTestId("calendar-inspector-body").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    await shot(page, `low-${title === "Last call" ? "last" : "dinner"}-when`);
    await page.getByTestId("calendar-inspector-close").click();
    await expect(card).toHaveCount(0);
  }
  // a notice at the foot is never under the card
  const day = (await page.getByTestId("calendar-day-column").nth(2).boundingBox())!;
  await page.mouse.move(day.x + day.width / 2, 960);
  await page.mouse.down();
  await page.mouse.move(day.x + day.width / 2, 984, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByTestId("calendar-title")).toBeFocused();
  await expect.poll(async () => { const c = (await card.boundingBox())!; return c.y + c.height; }).toBe(988);
  await detail(page, "when");
  await page.getByTestId("calendar-section-when").click();
  await page.getByTestId("calendar-title").click();
  await page.keyboard.type("Night train");
  await page.keyboard.press("Enter");
  const notice = page.getByTestId("calendar-surface").getByTestId("snack-message");
  await expect(notice).toHaveText("Added “Night train”");
  // it stands beside the card, which stays where it was
  await expect.poll(async () => {
    const [c, n] = [(await card.boundingBox())!, (await notice.locator("xpath=ancestor::*[@data-snack-card]").boundingBox())!];
    return [c.y + c.height, n.x + n.width <= c.x || n.x >= c.x + c.width];
  }).toEqual([988, true]);
  await shot(page, "low-notice");
  // gone, the card is beside its event again, whatever was opened before the save took the draft's foot
  await page.getByTestId("calendar-surface").getByTestId("snack-dock").getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  await expect.poll(async () => { const c = (await card.boundingBox())!; return c.y + c.height; }).toBe(988);
  await expect(card.locator("[data-slot=popover-arrow]")).toBeVisible();
  // nor when the card goes to a low event with the notice of a higher one still up
  const events = page.getByTestId("calendar-event");
  await page.mouse.dblclick(day.x + day.width / 2, 560);
  await page.keyboard.type("Early tea");
  await page.keyboard.press("Enter");
  await expect(notice).toHaveText("Added “Early tea”");
  await events.filter({ hasText: "Night train" }).click();
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Night train");
  await expect.poll(async () => {
    const [c, n] = [(await card.boundingBox())!, (await notice.locator("xpath=ancestor::*[@data-snack-card]").boundingBox())!];
    return [c.y + c.height, n.x + n.width <= c.x || n.x >= c.x + c.width];
  }).toEqual([988, true]);
  await page.getByTestId("calendar-surface").getByTestId("snack-dock").getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  // a page with no room beside the card: there it rises over the notice, but never between a press and its click
  await page.setViewportSize({ width: 1000, height: 1000 });
  await expect.poll(async () => { const c = (await card.boundingBox())!; return c.y + c.height; }).toBe(988);
  // a notice that comes during a press leaves the card under it, so the click lands
  await page.getByTestId("calendar-detail-title").click();
  await page.keyboard.type(" home");
  const close = (await page.getByTestId("calendar-inspector-close").boundingBox())!;
  await page.mouse.move(close.x + close.width / 2, close.y + close.height / 2);
  await page.mouse.down();
  await expect(notice).toBeVisible();
  await page.mouse.up();
  await expect(card).toHaveCount(0);
});

test("the card's lines open in place, one at a time, and what's above them stays", { tag: "@design" }, async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { calendarEnabled: true, motionMs: 100 }, { clientId: "setup", origin: "dev" });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const card = page.getByTestId("calendar-inspector");
  const options = page.getByTestId("calendar-options");
  const settle = () => card.evaluate(async (el) => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished));
    await new Promise(requestAnimationFrame);
  });
  for (const layout of ["roomy", "bottom", "compact"]) {
    const compact = layout === "compact";
    await page.setViewportSize({ width: 1440, height: compact ? 640 : 1100 });
    await page.emulateMedia({ reducedMotion: compact ? "reduce" : "no-preference" });
    const hours = (await page.getByTestId("calendar-hours").boundingBox())!;
    const column = (await page.getByTestId("calendar-day-column").nth(compact ? 5 : 1).boundingBox())!;
    const x = column.x + column.width / 2;
    const y = hours.y + hours.height * (layout === "bottom" ? 0.86 : 0.4);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 36, { steps: 3 });
    await page.mouse.up();
    await expect(page.getByTestId("calendar-title")).toBeFocused();
    await settle();
    const rest = (await card.boundingBox())!;
    expect(rest.width).toBe(300);
    const watch = await card.evaluateHandle((el) => {
      const field = (id: string) => el.querySelector(`[data-testid="calendar-${id}"]`)!;
      const controls = [field("title"), field("calendar"), field("section-when")];
      const measure = () => {
        const { x, y, width } = el.getBoundingClientRect();
        return [x, y, width, ...controls.flatMap((node) => {
          const box = node.getBoundingClientRect();
          return [box.x, box.y, box.width, box.height];
        })];
      };
      const initial = measure();
      const shifts: number[][] = [];
      const sample = () => {
        const current = measure();
        if (current.some((n, i) => n !== initial[i])) shifts.push(initial, current);
        frame = requestAnimationFrame(sample);
      };
      let frame = requestAnimationFrame(sample);
      return () => {
        cancelAnimationFrame(frame);
        return shifts;
      };
    });
    for (const name of ["when", "where", "guests", "reminders", "notes"]) {
      await detail(page, name);
      await settle();
      await expect(card.locator("[data-testid^=calendar-section-][aria-expanded=true]")).toHaveCount(1);
      await expect(card).toBeInViewport({ ratio: 1 });
    }
    await scheduling(page);
    await settle();
    await expect(card.locator("[data-testid^=calendar-section-][aria-expanded=true]")).toHaveCount(0);
    await expect(page.getByTestId("calendar-inspector-close")).toBeInViewport();
    await expect(card).toBeInViewport({ ratio: 1 });
    if (!compact) {
      // a click moves the line that opens and the one that closes; a key moves neither (plan 460)
      const moving = () => card.locator("[data-slot=collapsible-panel], [data-slot=line-motion]").evaluateAll((all) => all.flatMap((el) => el.getAnimations()).length);
      const guests = page.getByTestId("calendar-section-guests");
      await guests.click();
      expect(await moving()).toBeGreaterThan(0);
      await settle();
      await page.getByTestId("calendar-section-notes").focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("calendar-section-notes")).toHaveAttribute("aria-expanded", "true");
      expect(await moving()).toBe(0);
      await expect(guests).toHaveAttribute("aria-expanded", "false");
      await scheduling(page);
      await settle();
    }
    const last = page.getByTestId("calendar-visibility");
    for (const id of ["repeat", "buffer-after", "visibility"]) await expect(page.getByTestId("calendar-" + id)).toBeInViewport({ ratio: 1 });
    expect((await last.boundingBox())!.x).toBe((await page.getByTestId("calendar-busy").boundingBox())!.x);
    await shot(page, `options-${layout}`);
    await expect(options).toBeFocused();
    const fields = ["repeat", "busy", "buffer-before", "buffer-after", "visibility"];
    for (const id of fields) {
      await page.keyboard.press("Tab");
      const control = page.getByTestId(`calendar-${id}`);
      await expect(control).toBeFocused();
      await expect(control).toBeInViewport();
    }
    for (const _ of fields) await page.keyboard.press("Shift+Tab");
    await expect(options).toBeFocused();
    await page.keyboard.press("Space");
    // nothing was set, so its line goes, back to what opened it
    await expect(options).toHaveCount(0);
    await expect(page.getByTestId("calendar-more-actions")).toBeFocused();
    await settle();
    const shifts = await watch.evaluate((stop) => stop());
    // at the window's foot the card stands beside its event, and rises to open a section
    if (layout === "bottom") expect((await card.boundingBox())!.y).toBe(rest.y);
    else expect(shifts).toEqual([]);
    if (layout === "roomy") {
      await detail(page, "notes");
      const top = (await card.boundingBox())!.y;
      await page.getByTestId("calendar-notes").fill("One\nTwo\nThree\nFour\nFive");
      await page.setViewportSize({ width: 1430, height: 1100 });
      await settle();
      expect((await card.boundingBox())!.y).toBe(top);
      await page.getByTestId("calendar-notes").fill("");
    } else {
      await scheduling(page);
      for (const side of ["before", "after"]) {
        await page.getByTestId(`calendar-buffer-${side}`).click();
        await page.getByRole("option", { name: "15 min", exact: true }).click();
        await expect(page.getByRole("option")).toHaveCount(0);
      }
      await settle();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await expect(card).toBeInViewport({ ratio: 1 });
    }
    if (layout === "bottom") {
      await detail(page, "when");
      const hour = page.getByTestId("calendar-start-time").getByRole("spinbutton").first();
      for (let i = 0; i < 6; i++) await hour.press("ArrowDown");
      await page.keyboard.press("Tab");
      await detail(page, "options");
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
    }
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
  }

  // A List row with room for the form on both sides, but only the upper side fits every option.
  const dev = { clientId: "setup", origin: "dev" as const };
  const rpc = server.backend.server;
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  await rpc.invoke("calendar.save", { draft: {
    calendarId, title: "Daily review", allDay: false, repeat: { freq: "daily", interval: 1 },
    start: { kind: "zoned", local: "2026-10-22T16:00", zone: "UTC" },
    end: { kind: "zoned", local: "2026-10-22T17:00", zone: "UTC" },
  } }, dev);
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.keyboard.press("l");
  const rows = page.getByTestId("calendar-agenda").getByRole("button", { name: /Daily review/ });
  for (const [index, side] of [[9, "bottom"], [21, "top"]] as const) {
    await rows.nth(index).click();

    await expect(options).toBeVisible();
    await settle();
    await expect(card).toHaveAttribute("data-side", side);
    const top = (await card.boundingBox())!.y;
    await options.click();
    await settle();
    expect((await card.boundingBox())!.y).toBe(top);
    await page.getByTestId("calendar-inspector-close").click();
    await expect(card).toHaveCount(0);
  }

  // Moving between populated dates shifts the second heading without changing the row count.
  const schedule = (day: number, id?: string) => rpc.invoke("calendar.save", { id, draft: {
    calendarId, title: `Session ${day}`, allDay: false,
    start: { kind: "zoned", local: `2026-10-${day}T18:00`, zone: "UTC" },
    end: { kind: "zoned", local: `2026-10-${day}T19:00`, zone: "UTC" },
  } }, dev);
  const { event } = await schedule(22);
  await expect(page.getByRole("button", { name: /Session 22/ })).toBeVisible();
  await schedule(23, event.id);
  await expect(page.getByRole("button", { name: /Session 23/ })).toBeVisible();
  for (const index of [0, 1]) {
    const heading = (await page.getByTestId("calendar-agenda-day").nth(index).locator("span").first().boundingBox())!;
    const first = (await rows.nth(index).boundingBox())!;
    expect(Math.abs(first.y + first.height / 2 - heading.y - heading.height / 2)).toBeLessThan(2);
  }
});

test("reminders autosave complete values and stay with their event", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  const add = (title: string, hour: number, recurring = false) => rpc.invoke("calendar.save", { draft: {
    calendarId, title, allDay: false, alerts: [],
    ...(recurring && { repeat: { freq: "daily" as const, interval: 1, count: 2 } }),
    start: { kind: "zoned", local: `2026-10-22T${hour}:00`, zone: "UTC" },
    end: { kind: "zoned", local: `2026-10-22T${hour + 1}:00`, zone: "UTC" },
  } }, dev);
  const first = (await add("Planning", 16)).event.id;
  const second = (await add("Wrap up", 19, true)).event.id;
  const alerts = async (id = first) => (await rpc.invoke("calendar.event", { id }, dev))?.alerts;
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const grid = page.getByTestId("calendar-time-grid");
  await grid.getByRole("button", { name: /Planning/ }).click();

  const card = page.getByTestId("calendar-inspector");
  const line = page.getByTestId("calendar-section-reminders");
  const list = card.locator("[data-calendar-reminders]");
  const quick = list.getByRole("button", { name: "10 min", exact: true });
  const another = list.getByRole("button", { name: "Add reminder" });
  const amount = list.getByLabel("Before the event", { exact: true }).first();
  const custom = list.getByRole("button", { name: "Custom reminder" });
  const remove = list.getByRole("button", { name: "Remove reminder 1" });
  const limit = list.getByRole("alert").filter({ hasText: "four weeks" });
  const reopen = async (title: RegExp) => {
    await expect(card).toHaveCount(0);
    await grid.getByRole("button", { name: title }).first().click();
    await detail(page, "reminders");
  };
  await expect(line).toHaveText("Add reminder");
  await line.click();
  await shot(page, "reminder-presets");
  await axeBothModes(page, "[data-testid=calendar-inspector]");
  await quick.press("Enter");
  await expect(amount).toBeFocused();
  await expect(line).toHaveText("10 minutes before");
  await expect(quick).toHaveCount(0);
  await expect.poll(() => alerts()).toEqual([10]);
  await shot(page, "reminder");
  await axeBothModes(page, "[data-testid=calendar-inspector]");
  // the focus stays with the reminders when the one it was on goes
  await remove.press("Enter");
  await expect(line).toHaveText("Add reminder");
  await expect(list).toBeFocused();
  await expect.poll(() => alerts()).toEqual([]);
  await custom.click();
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue("");
  await expect(limit).toHaveCount(0);
  await amount.fill("-");
  await amount.press("Enter");
  await expect(limit).toBeVisible();
  await amount.press("Escape");
  await reopen(/Planning/);
  await expect(line).toHaveText("Add reminder");
  expect(await alerts()).toEqual([]);
  await quick.click();
  await expect.poll(() => alerts()).toEqual([10]);
  const calendar = server.backend.calendar;
  const save = calendar.save;
  const writes: (number[] | undefined)[] = [];
  calendar.save = (p) => {
    writes.push(p.draft.alerts);
    return save.call(calendar, p);
  };
  try {
    await amount.fill("");
    await amount.pressSequentially("120");
    await amount.press("Enter");
    await expect.poll(() => alerts()).toEqual([120]);
    await expect(amount).toBeFocused();
    expect(writes).toEqual([[120]]);
  } finally {
    calendar.save = save;
  }
  await amount.fill("40321");
  await expect(limit).toBeVisible();
  await amount.press("Escape");
  await reopen(/Planning/);
  expect(await alerts()).toEqual([120]);
  await expect(amount).toHaveValue("2");
  await remove.click();
  await expect.poll(() => alerts()).toEqual([]);
  await quick.click();
  await expect.poll(() => alerts()).toEqual([10]);
  await amount.fill("-5");
  await amount.press("Tab");
  await expect(limit).toBeVisible();
  await page.keyboard.press("Escape");
  await reopen(/Planning/);
  expect(await alerts()).toEqual([10]);

  await amount.fill("25");
  const original = (await rpc.invoke("calendar.event", { id: first }, dev))!;
  await rpc.invoke("calendar.save", { id: first, draft: { ...draftOf(original), alerts: [60] } }, dev);
  await expect(line).toHaveText("1 hour before");
  await expect(amount).toHaveValue("1");
  await page.getByLabel("Reminder unit").focus();
  // A second refresh back to the original time must not revive the unfinished 25.
  await rpc.invoke("calendar.save", { id: first, draft: draftOf(original) }, dev);
  await expect(line).toHaveText("10 minutes before");
  await expect(amount).toHaveValue("10");

  // a number still being typed is kept by another line, by × and by another event
  await amount.fill("15");
  await detail(page, "notes");
  await expect(line).toHaveText("15 minutes before");
  await expect.poll(() => alerts()).toEqual([15]);
  await detail(page, "reminders");
  await amount.fill("20");
  await page.getByTestId("calendar-inspector-close").click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => alerts()).toEqual([20]);
  await reopen(/Planning/);
  await remove.click();
  await custom.click();
  await amount.fill("25");
  await grid.getByRole("button", { name: /Wrap up/ }).first().click();
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Wrap up");
  expect(await alerts()).toEqual([25]);
  expect(await alerts(second)).toEqual([]);

  // a repeating event asks once, when the line closes
  await detail(page, "reminders");
  await quick.click();
  await another.click();
  await expect(line).toHaveText("10 minutes before and 1 more");
  await expect(page.getByTestId("calendar-scope")).toHaveCount(0);
  await line.click();
  await expect(page.getByTestId("calendar-scope-this")).toBeVisible();
  expect(await alerts(second)).toEqual([]);
  await page.getByTestId("calendar-scope").getByRole("button", { name: "Cancel" }).click();
  await expect(line).toHaveText("Add reminder");
  await detail(page, "reminders");
  await quick.click();
  await line.click();
  await page.getByTestId("calendar-scope-all").click();
  await expect.poll(() => alerts(second)).toEqual([10]);
});

test("scheduling options save together and repeat changes apply to the whole series", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  const [account] = await server.backend.store.accounts.list();
  await server.backend.ingestSliced(Array.from({ length: 10 }, (_, i) => msg({
    accountId: account!.id, from: { name: "Luis", email: account!.email }, isSent: true, inInbox: false,
    to: [{ name: `Zena ${i}`, email: `zena${i}@example.org` }], date: Date.UTC(2026, 9, 10, 9, i),
  })));
  await fresh(page);
  await page.keyboard.press("Meta+2");
  await expect(page.getByTestId("calendar-time-grid")).toBeVisible();
  await page.keyboard.press("c");
  await scenario("guest suggestions stay inside the window and the last option is reachable", async () => {
    await page.setViewportSize({ width: 1100, height: 540 });
    await detail(page, "guests");
    const input = page.getByTestId("calendar-guests-input");
    await expect(input).toBeFocused();
    await page.keyboard.type("zena");
    const list = page.getByTestId("recipient-suggestions");
    const options = list.getByRole("option");
    await expect(options.nth(4)).toBeAttached();
    await expect(list).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("ArrowUp");
    await expect(options.last()).toBeInViewport({ ratio: 1 });
    await shot(page, "guest-suggestions");
    await options.last().click();
    await expect(list).toHaveCount(0);
    await expect(input).toBeFocused();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await expect(page.getByTestId("calendar-roles")).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
  });
  const choose = async (field: string, name: string) => {
    await page.getByTestId("calendar-" + field).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const apply = page.getByTestId("calendar-apply");
  await scheduling(page);
  await choose("busy", "Free");
  await choose("visibility", "Private");
  await page.getByTestId("calendar-section-when").click();
  await page.getByTestId("calendar-zones").click();
  const zone = page.getByLabel("Start time zone");
  await expect(zone).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-zones")).toBeFocused();
  await expect(zone).toHaveCount(0);
  await page.getByTestId("calendar-zones").click();
  await zone.fill("Madrid");
  await page.getByRole("option", { name: "Europe/Madrid" }).click();
  await page.getByLabel("Duration", { exact: true }).fill("75");
  await shot(page, "scheduling-zones");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-zones")).toContainText("Madrid · 1 hr 15 min");
  // An invalid final zone must discard the intermediate duration when the picker closes.
  await page.getByTestId("calendar-zones").click();
  await page.getByLabel("Duration", { exact: true }).fill("45");
  await page.getByRole("switch", { name: "End in another time zone" }).click();
  await page.getByLabel("End time zone", { exact: true }).fill("Tokyo");
  await page.getByRole("option", { name: "Asia/Tokyo" }).click();
  await expect(page.getByText("The end is before the start. Change one of them to save.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-zones")).toContainText("Madrid · 1 hr 15 min");
  await detail(page, "reminders");
  const reminders = page.getByTestId("calendar-section-reminders");
  const add = page.locator("[data-calendar-reminders]").getByRole("button", { name: "Add reminder" });
  await page.getByRole("button", { name: "10 min", exact: true }).click();
  await add.click();
  await expect(apply).toHaveCount(0);
  await expect(reminders).toHaveText("10 minutes before and 1 more");
  await detail(page, "guests");
  await page.getByTestId("calendar-guests-input").click();
  await page.keyboard.type("ana@example.org,");
  const roles = page.getByTestId("calendar-roles");
  await expect(roles).toHaveText("Optional guests");
  // under the field: who's coming and adding people come first
  expect((await roles.boundingBox())!.y).toBeGreaterThan((await page.getByTestId("calendar-guests-input").boundingBox())!.y);
  await roles.click();
  // Exercise the open trigger even when focus has already reached the checkbox.
  await roles.press("m");
  const weekView = page.getByRole("button", { name: "Week", exact: true });
  await expect(weekView).toHaveAttribute("aria-pressed", "true");
  const optional = page.getByLabel("Optional attendance for ana@example.org");
  await optional.press("Space");
  await expect(optional).toBeChecked();
  await optional.press("m");
  await expect(weekView).toHaveAttribute("aria-pressed", "true");
  await shot(page, "optional-guest-keys");
  await page.keyboard.press("Escape");
  await expect(roles).toBeFocused();
  await page.keyboard.press("m");
  await expect(page.getByTestId("calendar-month")).toBeVisible();
  await page.keyboard.press("w");
  await expect(weekView).toHaveAttribute("aria-pressed", "true");
  await scheduling(page);
  await page.getByTestId("calendar-repeat").click();
  const frequency = page.getByTestId("calendar-frequency");
  await expect(frequency.getByRole("radio", { name: "Never" })).toBeChecked();
  await frequency.getByRole("radio", { name: "Every week" }).click();
  await page.getByRole("button", { name: "Monday", exact: true, pressed: false }).click();
  await choose("repeat-end", "After");
  await page.getByLabel("Occurrences", { exact: true }).fill("8");
  await shot(page, "scheduling-repeat");
  await page.keyboard.press("Escape");
  const title = page.getByTestId("calendar-title");
  await title.fill("Planning break");
  await title.press("Enter");
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Planning break");
  const fromMs = Date.parse("2026-10-17T00:00Z");
  const range = await rpc.invoke("calendar.range", { fromMs, toMs: fromMs + 35 * 86400000 }, dev);
  const id = range.find((i) => i.title === "Planning break")!.eventId;
  expect(await rpc.invoke("calendar.event", { id }, dev)).toMatchObject({
    busy: false, visibility: "private", start: { zone: "Europe/Madrid" }, alerts: [10, 30],
    attendees: [{ email: "ana@example.org", optional: true }], repeat: { freq: "weekly", weekdays: [1, 4], count: 8 },
  });
  // A series asks once, as the line closes. Cancel restores both reminders.
  await detail(page, "reminders");
  await add.click();
  await add.click();
  await expect(reminders).toHaveText("10 minutes before and 3 more");
  await expect(page.getByTestId("calendar-scope-all")).toHaveCount(0);
  await reminders.click();
  await expect(page.getByTestId("calendar-scope-all")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-scope-all")).toHaveCount(0);
  await expect(reminders).toHaveText("10 minutes before and 3 more");
  await page.getByTestId("calendar-inspector-close").click();
  await page.getByTestId("calendar-scope").getByRole("button", { name: "Cancel" }).click();
  await expect(reminders).toHaveText("10 minutes before and 1 more");
  await detail(page, "reminders");
  await add.click();
  await reminders.click();
  await expect(page.getByTestId("calendar-scope-this")).toBeVisible();
  await page.getByTestId("calendar-scope-all").click();
  await expect.poll(async () => (await rpc.invoke("calendar.event", { id }, dev))?.alerts).toEqual([10, 30, 60]);
  await scheduling(page);
  await page.getByTestId("calendar-repeat").click();
  const weekly = frequency.getByRole("radio", { name: "Every week" });
  await expect(weekly).toBeChecked();
  await weekly.press("ArrowRight");
  await expect(frequency.getByRole("radio", { name: "Every month" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-scope-this")).toHaveCount(0);
  // 10 AM Madrid is above the visible hours. The decision must still be fully reachable.
  await expect(page.getByTestId("calendar-scope-all")).toBeInViewport({ ratio: 1 });
  await page.getByTestId("calendar-scope-all").click();
  await expect.poll(async () => (await rpc.invoke("calendar.event", { id }, dev))?.repeat?.freq).toBe("monthly");
});

test.describe("Google Calendar demo", () => {
  test.use({ backendOptions: { empty: true } });

  test("one account groups owned and shared calendars without changing visibility on collapse", { tag: "@design" }, async ({ app: page, server }) => {
    await seedDemo(server.backend.store, { threads: 40, accounts: 4, edition: "demo" });
    await seedDemoCalendar(server.backend);
    await fresh(page);
    await page.keyboard.press("Meta+2");
    const sidebar = page.getByTestId("calendar-sidebar");
    await sidebar.getByRole("button", { name: /next month/i }).click();
    await expect(sidebar).toContainText("November 2026");
    await expect(page.getByTestId("calendar-range")).toContainText("Oct 18");
    await page.getByTestId("calendar-today").click();
    await expect(sidebar).toContainText("October 2026");
    const studio = sidebar.getByTestId("calendar-account").filter({ hasText: "Acme Studio" });
    const heading = studio.getByRole("button", { name: /Acme Studio/ });
    const projects = studio.getByRole("checkbox", { name: /Projects/ });
    const team = studio.getByRole("checkbox", { name: /Team calendar.*Read only/ });
    const grid = page.getByTestId("calendar-time-grid");
    const projectEvent = grid.getByRole("button", { name: /Prototype testing/ });
    const sharedEvent = grid.getByRole("button", { name: /Team offsite/ });
    await expect(studio.getByRole("checkbox")).toHaveCount(3);
    await expect(projects).toBeChecked();
    await expect(team).toBeChecked();
    await expect(projectEvent).toBeVisible();
    await expect(projectEvent).toHaveAccessibleDescription("Projects · Acme Studio");
    const positions = (id: string) => grid.getByTestId(id).evaluateAll((nodes) => nodes.map((n) => Math.round(n.getBoundingClientRect().left)));
    expect(await positions("calendar-day-head")).toEqual(await positions("calendar-day-column"));
    await expect(sharedEvent).toBeVisible();
    const blocks = grid.locator("[data-timed-event]");
    await blocks.first().press("ArrowDown");
    await expect(blocks.nth(1)).toBeFocused();
    await blocks.nth(1).press("ArrowUp");
    await expect(blocks.first()).toBeFocused();
    const spot = (el: Element) => ({ day: Number((el as HTMLElement).dataset.eventDay), title: el.textContent });
    const before = await blocks.first().evaluate(spot);
    await page.keyboard.press("ArrowRight");
    expect((await page.locator(":focus").evaluate(spot)).day).toBeGreaterThan(before.day);
    await expect(page.getByTestId("calendar-range")).toContainText("Oct 18");
    await shot(page, "accounts");
    const seeAll = sidebar.getByRole("button", { name: "See all", exact: true });
    await scenario("See all restores hidden calendars inside a collapsed account", async () => {
      await expect(seeAll).toHaveCount(0);
      await projects.click();
      await expect(seeAll).toBeVisible();
      await expect(sidebar.getByRole("region", { name: "Calendars", exact: true })).toBeVisible();
      await shot(page, "see-all");
      await axeBothModes(page, "[data-testid=calendar-sidebar]");
      await heading.click();
      await expect(projects).toBeHidden();
      await page.getByTestId("calendar-toggle-sidebar").click();
      await page.getByTestId("calendar-toggle-sidebar").click();
      await expect(projects).toBeHidden();
      await expect(heading).toHaveAccessibleName(/Acme Studio \(3\)/);
      await shot(page, "collapsed-account");
      await seeAll.press("Enter");
      await expect(seeAll).toHaveCount(0);
      await expect(sidebar.getByRole("checkbox").first()).toBeFocused();
      await expect(projectEvent).toBeVisible();
      await expect(projects).toBeHidden();
      await heading.click();
      await expect(projects).toBeChecked();
      await expect(heading.getByText("(3)")).toBeHidden();
    });
    await scenario("the account menu shows only its calendars, including hidden shared rows", async () => {
      const menu = page.getByTestId("calendar-row-menu");
      const only = menu.getByRole("menuitem", { name: "Only see this group" });
      await heading.click({ button: "right" });
      await expect(only).toBeVisible();
      await expect(menu).toHaveAccessibleName("Acme Studio");
      await expect(menu.getByRole("menuitemradio")).toHaveCount(0);
      await expect(menu.getByRole("menuitem")).toHaveCount(2);
      await shot(page, "group-menu");
      await axeBothModes(page, "[data-testid=calendar-row-menu]");
      await page.keyboard.press("Escape");
      await expect(heading).toBeFocused();
      await team.click();
      await expect(sharedEvent).toHaveCount(0);
      await heading.click();
      await expect(projects).toBeHidden();
      await heading.press("Shift+F10");
      await expect(only).toBeVisible();
      await only.click();
      await expect(heading).toBeFocused();
      await expect(sharedEvent).toBeVisible();
      await expect(projects).toBeHidden();
      await heading.click();
      await expect(studio.getByRole("checkbox", { checked: true })).toHaveCount(3);
      await expect(sidebar.getByRole("checkbox", { checked: true })).toHaveCount(3);
      await expect(projectEvent).toBeVisible();
      await expect(seeAll).toBeVisible();
      await heading.click({ button: "right" });
      await shot(page, "group-only");
      await menu.getByText("Show all calendars").click();
      await expect(seeAll).toHaveCount(0);
    });
    await scenario("calendar menu isolates hidden rows and recolors a read-only calendar", async () => {
      const menu = page.getByTestId("calendar-row-menu");
      const tint = await sharedEvent.evaluate((el) => getComputedStyle(el).backgroundColor);
      await studio.getByText("Team calendar", { exact: true }).click({ button: "right" });
      await expect(menu.getByRole("menuitemradio")).toHaveCount(24);
      await expect(menu.getByRole("menuitemradio", { checked: true })).toHaveCount(1);
      await expect(menu.getByText(/sharing/i)).toHaveCount(0);
      await expect(menu.getByText("Delete calendar")).toHaveCount(0);
      await shot(page, "calendar-row-menu");
      await axeBothModes(page, "[data-testid=calendar-row-menu]");
      const cobalt = menu.getByRole("menuitemradio", { name: "Cobalt" });
      const fill = await cobalt.locator("span[aria-hidden=true]").last().evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(fill).not.toBe("rgba(0, 0, 0, 0)");
      await cobalt.click();
      await expect(menu).toHaveCount(0);
      await expect(team).toBeChecked();
      await expect(team).toHaveCSS("background-color", fill);
      await expect(sharedEvent).not.toHaveCSS("background-color", tint);
      await team.click();
      await expect(sharedEvent).toHaveCount(0);
      await team.press("ContextMenu");
      await expect(cobalt).toHaveAttribute("aria-checked", "true");
      await menu.getByText("Only see this calendar").click();
      await expect(sharedEvent).toBeVisible();
      await expect(projectEvent).toHaveCount(0);
      await expect(sidebar.getByRole("checkbox", { checked: true })).toHaveCount(1);
      await expect(seeAll).toBeVisible();
      await team.click({ button: "right" });
      await shot(page, "calendar-row-solo");
      await menu.getByText("Show all calendars").click();
      await expect(sidebar.getByRole("checkbox", { checked: false })).toHaveCount(0);
      await expect(projectEvent).toBeVisible();
    });
    await scenario("add a calendar to an account and cancel or confirm its deletion", async () => {
      const add = sidebar.getByRole("button", { name: "Add calendars" });
      const dialog = page.getByTestId("calendar-add-dialog");
      await add.click();
      await expect(dialog.getByTestId("calendar-add-accounts").getByRole("listitem")).toHaveCount(4);
      await expect(dialog.getByRole("textbox")).toHaveCount(0);
      await expect(dialog.getByTestId("calendar-add-accounts")).toContainText("3 calendars");
      await dialog.getByRole("button", { name: "New calendar" }).click();
      await expect(dialog.getByRole("textbox")).toBeFocused();
      await expect(dialog.getByRole("textbox")).toHaveValue("New calendar");
      const account = dialog.getByRole("combobox", { name: "Account" });
      await account.click();
      await expect(page.getByRole("option", { name: /Freelance.*hola@luiscordero.dev/ })).toBeVisible();
      await shot(page, "add-calendar-accounts");
      await page.getByRole("option", { name: /Acme Studio.*luis@acme.studio/ }).click();
      await expect(account).toContainText("luis@acme.studio");
      await dialog.getByRole("button", { name: "Back" }).click();
      await dialog.getByRole("button", { name: "Subscribe by URL" }).click();
      await dialog.getByRole("textbox", { name: /Calendar URL/ }).fill("https://calendar.example.test/demo.ics");
      await shot(page, "calendar-subscribe");
      await axeBothModes(page, "[data-testid=calendar-add-dialog]");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await heading.click({ button: "right" });
      const menu = page.getByTestId("calendar-row-menu");
      await menu.getByText("New calendar").click();
      await expect(dialog.getByText("Acme Studio")).toBeVisible();
      const name = dialog.getByRole("textbox", { name: "Calendar name" });
      await name.fill("  Milestones  ");
      await shot(page, "calendar-add");
      await axeBothModes(page, "[data-testid=calendar-add-dialog]");
      await name.press("Enter");
      const row = studio.getByRole("checkbox", { name: /Milestones/ });
      await expect(row).toBeChecked();
      await row.press("ContextMenu");
      await menu.getByText("Export calendar").hover();
      const exports = page.getByTestId("calendar-exports");
      await expect(exports.getByText(/Public titles and times/)).toBeVisible();
      await expect(exports.getByText(/Busy times only/)).toBeVisible();
      await shot(page, "calendar-actions");
      await exports.getByText(/Public titles and times/).click();
      const empty = page.getByTestId("calendar-file-review");
      await expect(empty.getByRole("button", { name: "Download file" })).toBeDisabled();
      await empty.getByText(/Download an empty schedule/).click();
      await expect(empty.getByRole("button", { name: "Download file" })).toBeEnabled();
      await empty.getByText("Cancel").click();
      await expect(exports).toHaveCount(0);
      await row.press("ContextMenu");
      await menu.getByText("Delete calendar").click();
      const confirm = page.getByTestId("calendar-delete-dialog");
      await expect(confirm).toContainText("Milestones");
      await expect(confirm).toContainText("Acme Studio");
      await expect(confirm.getByText("Cancel")).toBeFocused();
      await shot(page, "calendar-delete");
      await confirm.getByText("Cancel").click();
      await expect(row).toBeChecked();
      await row.click({ button: "right" });
      await menu.getByText("Delete calendar").click();
      await confirm.getByText("Delete calendar", { exact: true }).click();
      await expect(row).toHaveCount(0);
      await expect(studio.getByRole("checkbox")).toHaveCount(3);
      await expect(projectEvent).toBeVisible();
    });
    await scenario("the pinned footer opens local calendar results and Calendar settings", async () => {
      const ask = sidebar.getByRole("button", { name: "Ask your calendar" });
      const gear = sidebar.getByRole("button", { name: "Settings" });
      const input = page.getByTestId("palette-input");
      const found = page.getByTestId("calendar-ask-event");
      const size = page.viewportSize()!;
      await page.setViewportSize({ ...size, height: 455 });
      await team.scrollIntoViewIfNeeded();
      await expect(ask).toBeInViewport({ ratio: 1 });
      await expect(gear).toBeInViewport({ ratio: 1 });
      await page.setViewportSize(size);
      await gear.click();
      await expect(page.getByTestId("calendar-use")).toBeChecked();
      await page.keyboard.press("Escape");
      await ask.click();
      await expect(input).toBeFocused();
      await expect(page.getByTestId("palette-page")).toHaveText("Ask your calendar");
      await expect(input).toHaveAccessibleName("Find an event or change Calendar defaults…");
      await expect(page.getByRole("dialog", { name: "Ask your calendar" })).toHaveAccessibleDescription("Find an event or change Calendar defaults…");
      await shot(page, "footer-ask");
      await axeBothModes(page, "[role=dialog]");
      await page.getByTestId("calendar-ask-free").click();
      await expect(page.getByTestId("palette-free-0").or(page.getByTestId("palette-free-none"))).toBeVisible();
      await expect(page.getByTestId("palette-free-all")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("calendar-ask-free")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(ask).toBeFocused();
      await projects.click();
      await expect(projectEvent).toHaveCount(0);
      await page.keyboard.press("Meta+Shift+k");
      await input.fill("Prototype testing");
      await expect(page.getByText("No matching events in these dates.")).toBeVisible();
      await expect(page.getByTestId("palette-search-row")).toHaveCount(0);
      await input.press("Escape");
      await holdCalendarRange(server.backend, async (release) => {
        await page.getByTestId("calendar-view-month").click();
        await ask.click();
        await input.fill("team offsite");
        await expect(page.getByText("Reading your calendar…")).toBeVisible();
        release();
        await expect(found.first()).toHaveAttribute("aria-selected", "true");
        await input.press("Enter");
      });
      await expect(page.getByTestId("calendar-detail-title")).toHaveText("Team offsite");
      await page.getByTestId("calendar-inspector-close").click();
      await page.getByTestId("calendar-view-week").click();
      await projects.click();
      await expect(projectEvent).toBeVisible();
    });
    await heading.press("Space");
    await expect(heading.locator("[data-slot=collapsible-chevron]")).toHaveCSS("transition-property", "none");
    await expect(projects).toBeHidden();
    await expect(sharedEvent).toBeVisible();
    await heading.press("Enter");
    await projects.click();
    await expect(projectEvent).toHaveCount(0);
    await expect(sharedEvent).toBeVisible();
    await expect(grid.getByRole("button", { name: /Product workshop/ })).toBeVisible();
    await projects.click();
    await sharedEvent.click();
    await expect(page.getByTestId("calendar-detail-title")).toHaveText("Team offsite");
    await expect(page.getByTestId("calendar-edit")).toHaveCount(0);
    await expect(page.getByTestId("calendar-more-actions")).toHaveCount(0);
    await page.getByTestId("calendar-inspector-close").click();
    await projectEvent.click();

    const picker = page.getByTestId("calendar-calendar");
    await expect(picker).toContainText("Projects · Acme Studio");
    await picker.click();
    const group = page.getByRole("group", { name: "Acme Studio" });
    await expect(group.getByRole("option")).toHaveCount(2);
    await expect(page.getByRole("option", { name: "Team calendar" })).toHaveCount(0);
    await shot(page, "account-picker");
    await group.getByRole("option", { name: "Primary calendar" }).click();
    await expect(picker).toHaveText("Acme Studio");

    await expect(page.getByTestId("calendar-detail-title")).toHaveText("Prototype testing");
    await page.getByTestId("calendar-inspector-close").click();
    await projects.click();
    await expect(projects).not.toBeChecked();
    await expect(projectEvent).toBeVisible();

    // Compact text must keep the same 14px line budget even in designs with larger small type.
    const times = page.locator("[data-timed-event] > span.tabular-nums:visible");
    await expect(times.first()).toBeVisible();
    expect(await times.evaluateAll((els) => els.every((el) =>
      el.getBoundingClientRect().bottom <= el.parentElement!.getBoundingClientRect().bottom))).toBe(true);
    // one way to write a time, however narrow the event, and it's whole or out of view
    for (const clock of await page.locator("[data-timed-event] [data-calendar-clock]").all()) expect(await clockShown(clock)).not.toBe("cut");
    const clocks = page.locator("[data-timed-event] span.tabular-nums:visible");
    expect(await clocks.evaluateAll((els) => els.filter((el) => !/^\d{1,2}:\d{2} [AP]M/.test(el.textContent ?? "")).map((el) => el.textContent))).toEqual([]);

    await page.getByTestId("calendar-view-month").click();
    const month = page.getByTestId("calendar-month");
    await expect(month.getByTestId("calendar-month-day")).toHaveCount(35);
    await expect(month.getByTestId("calendar-more").first()).toBeVisible();
    for (const width of [1440, 1100]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 });
      await expect.poll(() => month.getByTestId("calendar-month-day").evaluateAll((cells) =>
        cells.filter((cell) => cell.scrollHeight > cell.clientHeight + 1).length)).toBe(0);
      const timed = month.getByTestId("calendar-month-day").getByTestId("calendar-event");
      await expect(timed.first()).toBeVisible();
      expect(await timed.evaluateAll((rows) => rows.every((row) => {
        const start = row.querySelector<HTMLElement>("[data-calendar-start]");
        const name = row.querySelector<HTMLElement>("[data-calendar-name]");
        const line = name?.getClientRects()[0];
        if (!start || !line) return false;
        const clock = start.getBoundingClientRect();
        return clock.width > 0 && line.width > 0 && Math.abs(clock.top - line.top) < 4 &&
          line.right <= clock.left + 1 && clock.right <= row.getBoundingClientRect().right + 1 && /^\d{1,2}:\d{2} [AP]M$/.test(start.textContent ?? "");
      }))).toBe(true);
      await shot(page, `busy-month-${width}`);
    }
    await page.getByTestId("calendar-view-list").click();
    const places = page.getByTestId("calendar-agenda").getByTestId("calendar-event").locator("[data-calendar-location]");
    await expect(places.nth(1)).toBeVisible();
    expect(await places.evaluateAll((els) => els.every((el) =>
      el.getBoundingClientRect().left - el.previousElementSibling!.getBoundingClientRect().right <= 10))).toBe(true);
    const buttons = page.getByTestId("calendar-agenda").getByRole("button");
    await buttons.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(buttons.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(buttons.first()).toBeFocused();
    await shot(page, "busy-list");
    // an arrow on an event is the event's: only j and k turn the page (plan 529)
    const shown = await page.getByTestId("calendar-range").textContent();
    await page.keyboard.press("ArrowRight");
    await expect(buttons.first()).toBeFocused();
    await expect(page.getByTestId("calendar-range")).toHaveText(shown!);
    await page.keyboard.press("j");
    await expect(page.getByTestId("calendar-range")).toBeFocused();
    await expect(page.getByTestId("calendar-range")).not.toHaveText(shown!);
    await page.keyboard.press("k");
    await expect(page.getByTestId("calendar-range")).toHaveText(shown!);
    const list = page.getByTestId("calendar-agenda");
    await expect(page.getByTestId("calendar-next")).toHaveAccessibleName("Next 6 weeks");
    const firstDate = list.getByTestId("calendar-agenda-day").first();
    const top = (await firstDate.boundingBox())!.y;
    await list.evaluate((el) => { el.scrollTop = 24; });
    await expect(list).toHaveJSProperty("scrollTop", 24);
    expect((await firstDate.boundingBox())!.y).toBe(top);
    await expect(page.getByTestId("calendar-range")).toHaveText(shown!);
    await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    // the title and the small month follow the day at the top; the end says where the list stops and goes on
    await expect(sidebar.getByRole("grid")).toHaveAccessibleName(/November 2026/);
    await expect(page.getByTestId("calendar-range")).toHaveText(/^Nov .*Dec 2, 2026$/);
    await expect(page.getByTestId("calendar-list-end")).toContainText("Everything through Wednesday, December 2");
    await shot(page, "list-end");
    await list.evaluate((el) => { el.scrollTop = 870; });
    await expect(list).toHaveJSProperty("scrollTop", 870);
    await projects.click();
    await expect(projects).toBeChecked();
    await expect(list).toHaveJSProperty("scrollTop", 870);
    await projects.click();
    await expect(projects).not.toBeChecked();
    await expect(list).toHaveJSProperty("scrollTop", 870);
    await page.keyboard.press("Meta+1");
    await expect(list).toHaveCount(0);
    await page.keyboard.press("Meta+2");
    await expect(list).toHaveJSProperty("scrollTop", 870);
    await page.keyboard.press("w");
    await expect(list).toHaveCount(0);
    await page.keyboard.press("l");
    await expect(list).toHaveJSProperty("scrollTop", 870);
    await page.getByTestId("calendar-today").click();
    await expect(list).toHaveJSProperty("scrollTop", 0);
    await scenario("drag an account or a calendar into place (plan 534): Mail follows, nothing is unchecked, and it's kept", async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const names = (group: Locator) => group.locator(":scope > [data-sort-id]").evaluateAll((rows) => rows.map((row) => row.querySelector("button[title] .truncate, span[title]")!.textContent));
      const accounts = sidebar.locator("[data-sort-group]").first();
      const own = studio.locator("[data-sort-group]").first();
      const mail = async () => (await server.backend.store.accounts.list()).map((a) => a.displayName);
      const drag = async (row: Locator, onto: Locator, release = true) => {
        const from = (await row.boundingBox())!, to = (await onto.boundingBox())!;
        const x = from.x + 60, y = from.y + from.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + Math.sign(to.y - from.y) * 6, { steps: 2 });
        await page.mouse.move(x, to.y + to.height / 2 + Math.sign(to.y - from.y) * 6, { steps: 6 });
        if (release) await page.mouse.up();
      };
      const row = (name: string) => accounts.locator(`label:has([title="${name}"])`);
      // the one order: Mail's
      expect(await names(accounts)).toEqual(["Personal", "Acme Studio", "Freelance", "iCloud"]);
      expect(await mail()).toEqual(await names(accounts));
      const checks = await sidebar.getByRole("checkbox").evaluateAll((all) => all.map((el) => `${el.getAttribute("aria-label")} ${el.getAttribute("aria-checked")}`).sort());

      await drag(row("Freelance"), row("Personal"), false);
      await expect(accounts.locator(":scope > [data-lifted]")).toHaveText(/Freelance/);
      await shot(page, "reorder-account");
      await page.keyboard.press("Escape");
      await page.mouse.up();
      expect(await names(accounts)).toEqual(["Personal", "Acme Studio", "Freelance", "iCloud"]);

      await drag(row("Freelance"), row("Personal"));
      await expect.poll(() => names(accounts)).toEqual(["Freelance", "Personal", "Acme Studio", "iCloud"]);
      await expect.poll(mail).toEqual(["Freelance", "Personal", "Acme Studio", "iCloud"]);
      await expect(page.getByTestId("calendar-reorder-live")).toHaveText("Freelance, 1 of 4");

      // an open account goes with its calendars, and isn't closed by the drop
      await drag(heading, row("Freelance"), false);
      await shot(page, "reorder-open-account");
      await page.mouse.up();
      await expect.poll(() => names(accounts)).toEqual(["Acme Studio", "Freelance", "Personal", "iCloud"]);
      await expect(projects).toBeVisible();

      // a calendar stays in its account: past the end, it's the last of its own ones
      expect(await names(own)).toEqual(["Primary calendar", "Projects"]);
      await drag(own.locator("label").first(), row("Personal"), false);
      await shot(page, "reorder-calendar");
      await page.mouse.up();
      await expect.poll(() => names(own)).toEqual(["Projects", "Primary calendar"]);
      expect(await sidebar.getByRole("checkbox").evaluateAll((all) => all.map((el) => `${el.getAttribute("aria-label")} ${el.getAttribute("aria-checked")}`).sort())).toEqual(checks);

      await projects.focus();
      await page.keyboard.press("Alt+ArrowDown");
      await expect.poll(() => names(own)).toEqual(["Primary calendar", "Projects"]);
      await expect(projects).toBeFocused();
      await page.keyboard.press("Alt+ArrowUp");
      await expect.poll(() => names(own)).toEqual(["Projects", "Primary calendar"]);

      // a short window: held at its foot, a calendar's account stays in view; a moved account is scrolled to
      await page.setViewportSize({ width: 1440, height: 560 });
      const lifted = own.locator(":scope > [data-lifted]");
      const box = (await own.locator("label").first().boundingBox())!;
      await page.mouse.move(box.x + 60, box.y + 16);
      await page.mouse.down();
      await page.mouse.move(box.x + 60, box.y + 60, { steps: 3 });
      await page.mouse.move(box.x + 60, 505, { steps: 3 });
      await page.waitForTimeout(300);
      await expect(lifted).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await heading.focus();
      for (const place of [1, 2, 3]) {
        await page.keyboard.press("Alt+ArrowDown");
        await expect.poll(async () => (await names(accounts)).indexOf("Acme Studio")).toBe(place);
      }
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport({ ratio: 1 });
      for (const place of [2, 1, 0]) {
        await page.keyboard.press("Alt+ArrowUp");
        await expect.poll(async () => (await names(accounts)).indexOf("Acme Studio")).toBe(place);
      }
      await page.setViewportSize({ width: 1440, height: 900 });

      await fresh(page);
      await page.keyboard.press("Meta+2");
      await expect.poll(() => names(accounts)).toEqual(["Acme Studio", "Freelance", "Personal", "iCloud"]);
      expect(await names(own)).toEqual(["Projects", "Primary calendar"]);

      // not saved: it goes back, and says so
      const store = server.backend.store.calendar;
      const save = store.reorderCalendars;
      store.reorderCalendars = () => Promise.reject(new Error("disk"));
      await drag(row("iCloud"), heading);
      await expect(page.getByTestId("snack-message")).toContainText("Couldn’t save the new order");
      store.reorderCalendars = save;
      expect(await names(accounts)).toEqual(["Acme Studio", "Freelance", "Personal", "iCloud"]);
    });
    await scenario("changing a Space's membership closes the menu even if its target remains", async () => {
      const dev = { clientId: "setup", origin: "dev" as const };
      const rpc = server.backend.server;
      const ids = (await server.backend.store.accounts.list()).map((a) => a.id);
      const { space } = await rpc.invoke("spaces.edit", { edit: { kind: "create", name: "Studio", accounts: ids } }, dev);
      await rpc.invoke("settings.update", { useSpaces: true }, dev);
      await page.keyboard.press("Meta+1");
      await fresh(page);
      await page.getByTestId(`space-square-${space!.id}`).click();
      await page.keyboard.press("Meta+2");
      await team.click({ button: "right" });
      const menu = page.getByTestId("calendar-row-menu");
      await expect(menu.getByRole("menuitemradio", { name: "Cobalt", checked: true })).toBeVisible();
      const owner = (await server.backend.store.calendar.calendars()).find((c) => c.name === "Team calendar")!.accountId!;
      await rpc.invoke("spaces.edit", { edit: { kind: "accounts", id: space!.id, accounts: [owner] } }, dev);
      await expect(menu).toHaveCount(0);
      await expect(sidebar.getByRole("checkbox")).toHaveCount(3);
      await expect(team).toBeVisible();
      await sidebar.getByRole("button", { name: "Add calendars" }).click();
      const adding = page.getByTestId("calendar-add-dialog");
      await expect(adding.getByRole("listitem")).toHaveCount(1);
      await adding.getByRole("button", { name: "New calendar" }).click();
      const account = adding.getByRole("combobox");
      await expect(account).toBeDisabled();
      await expect(account).toContainText("luis@acme.studio");
    });
  });

  test.describe("an account's calendars come in whole, with nothing to type (plan 532)", () => {
    // offered in Dev mode until each provider is checked (plan 475 §3)
    test.use({ backendOptions: { empty: true, devAi: { anthropic: "invented-anthropic-key" } } });
    test("Add calendars lists each account, with one press for those not in yet", async ({ app: page, server }) => {
      await seedDemo(server.backend.store, { threads: 40, accounts: 4, edition: "demo" });
      await seedDemoCalendar(server.backend);
      const service = server.backend.calendar;
      const state = service.state;
      const others = (await server.backend.store.accounts.list()).filter((a) => a.email !== "luis@acme.studio");
      service.state = async () => ({ ...(await state.call(service)), connections: others.slice(0, 2).map((a, i) => ({ accountId: a.id, provider: "google", grant: i ? "refused" : "none", trouble: null, checkedAt: null })) });
      await fresh(page);
      await page.keyboard.press("Meta+2");
      await page.getByTestId("calendar-add").click();
      const dialog = page.getByTestId("calendar-add-dialog");
      await expect(dialog.getByRole("listitem")).toHaveCount(4);
      await expect(dialog.getByRole("textbox")).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: "Add", exact: true })).toHaveCount(1);
      await expect(dialog.getByRole("button", { name: "Try again" })).toHaveCount(1);
      await expect(dialog.getByTestId("calendar-add-accounts")).toContainText("3 calendars");
      // its buttons scroll it into view, so the list itself is no stop for Tab
      await expect(dialog.getByTestId("calendar-add-accounts")).not.toHaveAttribute("tabindex");
      await shot(page, "add-calendars");
      await axeBothModes(page, "[data-testid=calendar-add-dialog]");
    });
  });

  test("Add calendars from Settings with many accounts fits the window, scrolls its list, and closes by a click outside", async ({ app: page, server }) => {
    for (let i = 1; i <= 16; i++)
      await server.backend.store.accounts.create({ kind: "gmail", email: `many${i}@example.test`, displayName: `Many ${i}`, color: "brown", now: E2E_NOW });
    await server.backend.server.invoke("settings.update", { calendarEnabled: true }, { clientId: "setup", origin: "dev" as const });
    await page.setViewportSize({ width: 1100, height: 640 });
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-calendar").click();
    await page.getByTestId("settings-calendar-add").click();
    const dialog = page.getByTestId("calendar-add-dialog");
    const list = dialog.getByTestId("calendar-add-accounts");
    await expect(list.getByRole("listitem").filter({ hasText: "many16@example.test" })).toHaveCount(1);
    // the whole dialog in the window, its title and close too; the accounts scroll beneath them
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("heading", { name: "Add calendars" })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    // no row has a button here, so the list is a stop for Tab (the first, so the dialog opens on it) and the keys scroll it
    // (the element focused, read in the page: a busy run can leave the window itself unfocused)
    await expect(list).toHaveAttribute("tabindex", "0");
    await expect.poll(() => list.evaluate((el) => document.activeElement === el)).toBe(true);
    await page.keyboard.press("End");
    await expect(list.getByRole("listitem").last()).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
    // Back from a step comes back to where the list was
    const top = await list.evaluate((el) => el.scrollTop);
    expect(top).toBeGreaterThan(0);
    await dialog.getByRole("button", { name: "New calendar" }).click();
    await dialog.getByRole("button", { name: "Back" }).click();
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(top);
    await shot(page, "add-calendars-many");
    await axeBothModes(page, "[data-testid=calendar-add-dialog]");
    // a click beside it closes it, and Settings stays
    await page.mouse.click(8, 320);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("settings-dialog")).toBeVisible();
    await expect(page.getByTestId("settings-calendar-add")).toBeFocused();
  });

  test("same-named destinations stay distinct and a long selected name fits beside the chevron", async ({ app: page, server }) => {
    await seedDemo(server.backend.store, { threads: 40, accounts: 4, edition: "demo" });
    await seedDemoCalendar(server.backend);
    const { calendars } = await server.backend.calendar.state();
    const projects = calendars.find((c) => c.name === "Projects")!;
    const name = "Design projects for the international product launch and sales conference";
    await server.backend.calendar.updateCalendar(projects.id, { name });
    await server.backend.store.calendar.createCalendar({ syncId: "another-project", accountId: projects.accountId, source: "local", name, now: server.backend.now() });
    const personal = calendars.find((c) => c.name === "Personal")!;
    await server.backend.calendar.updateCalendar(personal.id, { name: "Home" });
    const accounts = await server.backend.store.accounts.list();
    const icloud = accounts.find((a) => a.displayName === "iCloud")!;
    const freelance = accounts.find((a) => a.displayName === "Freelance")!;
    await server.backend.store.accounts.update(icloud.id, { displayName: icloud.email.toUpperCase() });
    await server.backend.store.accounts.update(freelance.id, { displayName: name });
    await fresh(page);
    await page.getByTestId("pane-handle-sidebar").press("Home");
    await page.keyboard.press("Meta+2");
    await page.getByTestId("calendar-add").click();
    await page.getByTestId("calendar-add-dialog").getByRole("button", { name: "New calendar" }).click();
    const account = page.getByTestId("calendar-add-dialog").getByRole("combobox");
    await account.click();
    await expect(page.getByRole("option").filter({ hasText: /@icloud.com/i })).toHaveText(icloud.email.toUpperCase());
    await page.getByRole("option").filter({ hasText: freelance.email }).click();
    const address = account.getByText(freelance.email);
    expect(await address.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= el.closest("button")!.querySelector("svg")!.getBoundingClientRect().left)).toBe(true);
    await page.keyboard.press("Escape");
    const singleton = page.getByTestId("calendar-account").getByRole("button", { name: /Personal/ });
    await expect(singleton).not.toHaveAttribute("aria-haspopup", "menu");
    await singleton.click({ button: "right" });
    await expect(page.getByTestId("calendar-row-menu")).toHaveCount(0);
    const longHeading = page.getByTestId("calendar-account").getByRole("button", { name: new RegExp(name) });
    await longHeading.click();
    await expect(longHeading.getByText("(1)")).toBeInViewport({ ratio: 1 });
    await shot(page, "collapsed-long-account");
    await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Prototype testing/ }).click();

    const picker = page.getByTestId("calendar-calendar");
    const selected = picker.locator("[data-slot=select-value]");
    await expect(selected).toContainText(name);
    expect(await selected.evaluate((el) => el.getBoundingClientRect().right <= el.closest("button")!.querySelector("svg")!.getBoundingClientRect().left)).toBe(true);
    await picker.click();
    const group = page.getByRole("group", { name: "Acme Studio" });
    await expect(group.getByRole("option", { name, exact: true })).toHaveCount(1);
    await group.getByRole("option", { name: name + " (2)", exact: true }).click();
    await expect(selected).toContainText(name + " (2)");

    await expect(page.getByTestId("calendar-inspector")).toContainText(name + " (2) · Acme Studio");
    await page.getByTestId("calendar-inspector-close").click();
    await page.keyboard.press("Meta+1");
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-calendar").click();
    await page.getByTestId("calendar-import-target").click();
    await expect(group.getByRole("option", { name: name + " (2)", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Team calendar" })).toHaveCount(0);
    await group.getByRole("option", { name: name + " (2)", exact: true }).click();
    const target = page.getByTestId("calendar-import-target");
    await expect(target).toContainText(name + " (2) · Acme Studio");
    await expect(page.getByTestId("calendar-import")).toBeInViewport({ ratio: 1 });
    await shot(page, "import-long");
  });

  test("the small card has the same lines in the same order, and the rest in its menu (plan 531)", async ({ app: page, server }) => {
    const rpc = server.backend.server;
    const dev = { clientId: "setup", origin: "dev" as const };
    await seedDemo(server.backend.store, { threads: 40, accounts: 4, edition: "demo" });
    await seedDemoCalendar(server.backend);
    await fresh(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press("Meta+2");
    const grid = page.getByTestId("calendar-time-grid");
    const card = page.getByTestId("calendar-inspector");
    const lines = () => card.locator("[data-testid^=calendar-section-], [data-testid=calendar-options]").evaluateAll((all) =>
      all.map((el) => (el as HTMLElement).dataset.testid!.replace(/^calendar-(section-)?/, "")));
    const open = async (name: RegExp) => {
      await grid.getByRole("button", { name }).first().click();
      await expect(card).toBeVisible();
    };
    const close = async () => {
      await page.getByTestId("calendar-inspector-close").click();
      await expect(card).toHaveCount(0);
    };
    const always = ["when", "where", "guests", "reminders", "notes"];

    await open(/Product workshop/);
    const rest = (await card.boundingBox())!;
    expect(rest.width).toBe(300);
    expect(rest.height).toBeLessThanOrEqual(240);
    expect(await lines()).toEqual(always);
    await expect(card).not.toContainText("Changes save as you go");
    await expect(card.getByRole("button", { name: "Done", exact: true })).toHaveCount(0);
    await scenario("one line is open at a time, a click on it closes it, and the card's top stays", async () => {
      for (const name of always) {
        await detail(page, name);
        await expect(card.locator("[aria-expanded=true]")).toHaveCount(1);
        expect((await card.boundingBox())!.y).toBe(rest.y);
      }
      await page.getByTestId("calendar-section-notes").click();
      await expect(card.locator("[aria-expanded=true]")).toHaveCount(0);
      await expect.poll(async () => (await card.boundingBox())!.height).toBe(rest.height);
    });
    await scenario("the menu opens repeat and availability; set, they're a line after the time", async () => {
      await scheduling(page);
      await expect(page.getByTestId("calendar-options")).toBeFocused();
      expect(await lines()).toEqual(["when", "options", "where", "guests", "reminders", "notes"]);
      await page.getByTestId("calendar-options").click();
      await expect(page.getByTestId("calendar-options")).toHaveCount(0);
      await expect(page.getByTestId("calendar-more-actions")).toBeFocused();
      await scheduling(page);
      await page.getByTestId("calendar-busy").click();
      await page.getByRole("option", { name: "Free", exact: true }).click();
      await page.getByTestId("calendar-options").click();
      await expect(page.getByTestId("calendar-options")).toHaveText("Free");
      await scheduling(page);
      await page.getByTestId("calendar-busy").click();
      await page.getByRole("option", { name: "Busy", exact: true }).click();
      await page.getByTestId("calendar-options").click();
      await expect(page.getByTestId("calendar-options")).toHaveCount(0);
    });
    await axeBothModes(page, "[data-testid=calendar-inspector]");
    await page.getByTestId("calendar-more-actions").click();
    await expect(page.getByTestId("calendar-card-menu").getByRole("menuitem")).toHaveText(["Repeat and availability", "Email guests", "Email guests the time and place", "Delete event"]);
    await shot(page, "card-menu");
    await axeBothModes(page, "[data-testid=calendar-card-menu]");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("calendar-more-actions")).toBeFocused();
    await close();

    // a repeating event says so in the same place; one that can't be edited has those lines it has
    await open(/Studio check-in/);
    expect(await lines()).toEqual(["when", "options", "where", "guests", "reminders", "notes"]);
    await close();
    await page.getByRole("button", { name: /Team offsite/ }).first().click();
    await expect(card).toBeVisible();
    const read = await lines();
    expect(["when", "options", "where", "guests", "reminders", "notes"].filter((name) => read.includes(name))).toEqual(read);
    expect((await card.boundingBox())!.width).toBe(300);
    await close();
    await page.getByTestId("calendar-new").click();
    expect(await lines()).toEqual(always);
    await expect(card).toContainText("Add a place or call");
    await page.getByTestId("calendar-more-actions").click();
    await expect(page.getByTestId("calendar-card-menu").getByRole("menuitem")).toHaveText(["Repeat and availability"]);
    await page.keyboard.press("Escape");
    await close();

    await scenario("one that can't be edited opens its notes whatever its dates say, and a long title leaves room for them", async () => {
      const service = server.backend.calendar;
      const event = service.event;
      const day = { kind: "date" as const, date: "2026-10-22" };
      service.event = async (...params) => {
        const found = await event.apply(service, params);
        return found && { ...found, title: "Studio ".repeat(150), notes: "Bring the samples", allDay: true, start: day, end: day };
      };
      try {
        await page.getByRole("button", { name: /Team offsite/ }).first().click();
        await detail(page, "notes");
        await expect(card.getByText("Bring the samples").filter({ visible: true })).toBeInViewport({ ratio: 1 });
        await close();
        // one of the user's own, imported so: every line opens, the time's too, which then waits to be put right
        await open(/Product workshop/);
        await detail(page, "notes");
        await detail(page, "when");
        await expect(card.getByRole("alert")).toContainText("The end is before the start");
        await page.getByTestId("calendar-section-notes").click();
        await expect(page.getByTestId("calendar-section-when")).toHaveAttribute("aria-expanded", "true");
      } finally {
        service.event = event;
      }
      await close();
    });

    await scenario("a reminder begun as a mail doesn't outlive the calendar that sends it", async () => {
      await page.getByTestId("calendar-new").click();
      const choose = async (name: string) => {
        await page.getByTestId("calendar-calendar").click();
        await page.getByRole("option", { name, exact: true }).click();
      };
      await choose("Primary calendar");
      await detail(page, "reminders");
      const list = card.locator("[data-calendar-reminders]");
      const custom = list.getByRole("button", { name: "Custom reminder" });
      await custom.click();
      await list.getByRole("button", { name: "Remind by email" }).click();
      await choose("iCloud");
      await custom.click();
      await list.getByRole("textbox").fill("15");
      await list.getByRole("textbox").press("Enter");
      await expect(page.getByTestId("calendar-section-reminders")).toHaveText("15 minutes before");
      await close();
    });

    await scenario("the menu deletes the event, and asks which first when it repeats", async () => {
      await open(/Studio check-in/);
      await more(page, "calendar-delete");
      await expect(page.getByTestId("calendar-scope-this")).toBeFocused();
      await page.getByTestId("calendar-scope").getByRole("button", { name: "Cancel" }).click();
      await close();
    });

    await scenario("everything fits in Spanish", async () => {
      await rpc.invoke("settings.update", { language: "es" }, dev);
      await fresh(page);
      await page.keyboard.press("Meta+2");
      await open(/Product workshop/);
      expect((await card.boundingBox())!.height).toBeLessThanOrEqual(260);
      for (const name of [...always, "options"]) {
        await (name === "options" ? scheduling(page) : detail(page, name));
        expect(await page.getByTestId("calendar-inspector-body").evaluate((el) => el.scrollWidth <= el.clientWidth), name).toBe(true);
        await shot(page, "card-es-" + name);
      }
    });
  });

  test("the card never shakes: a save, a reminder, all day or another calendar moves it at most one way (plan 531)", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { motionMs: 100 }, { clientId: "setup", origin: "dev" });
    await seedDemo(server.backend.store, { threads: 40, accounts: 4, edition: "demo" });
    await seedDemoCalendar(server.backend);
    await fresh(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.keyboard.press("Meta+2");
    const card = page.getByTestId("calendar-inspector");
    /** the card's box at every frame of an act and the half second after it */
    const watch = async (act: () => Promise<unknown>) => {
      const frames = await page.evaluateHandle(() => {
        const seen: [x: number, y: number, height: number][] = [];
        let on = true;
        const look = () => {
          const el = document.querySelector<HTMLElement>("[data-testid=calendar-inspector]");
          const box = el?.getBoundingClientRect();
          if (el && box) seen.push([box.x, box.y, el.offsetHeight]);
          if (on) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        return () => { on = false; return seen; };
      });
      await act();
      await page.waitForTimeout(500);
      const seen = await frames.evaluate((stop) => stop());
      const turns = [0, 1, 2].map((axis) => {
        const steps = seen.slice(1).map((box, i) => box[axis as 0] - seen[i]![axis as 0]).filter((by) => Math.abs(by) > 1);
        return steps.filter((by, i) => i > 0 && Math.sign(by) !== Math.sign(steps[i - 1]!)).length;
      });
      return { turns, moved: Math.round(seen.at(-1)![1] - seen[0]![1]), grew: seen.at(-1)![2] - seen[0]![2] };
    };
    const still = { turns: [0, 0, 0], moved: 0, grew: 0 };
    const steady = expect.objectContaining({ turns: [0, 0, 0] });
    // low in the window, over another event: it has the overlap to say, and no room under it
    const opening = await watch(() => page.getByTestId("calendar-time-grid").getByRole("button", { name: /Dinner with Ana/ }).first().click());
    expect(opening).toEqual(expect.objectContaining({ turns: [0, 0, 0], grew: 0 }));
    await expect(page.getByTestId("calendar-conflict")).toContainText("Overlaps");
    expect(await watch(() => page.getByTestId("calendar-section-reminders").click())).toEqual(steady);
    expect(await watch(() => card.getByRole("button", { name: "5 min", exact: true }).click())).toEqual(still);
    await expect(page.getByTestId("calendar-surface").getByTestId("snack-message")).toBeVisible();
    expect(await watch(() => card.getByRole("button", { name: "Add reminder", exact: true }).last().click())).toEqual(steady);
    // what's under the pointer doesn't drop away as the section gets shorter
    expect(await watch(() => card.getByRole("button", { name: /^Remove/ }).first().click())).toEqual(expect.objectContaining({ turns: [0, 0, 0], moved: 0 }));
    expect(await watch(() => card.getByRole("button", { name: /^Remove/ }).first().click())).toEqual(still);
    expect(await watch(() => page.getByTestId("calendar-section-when").click())).toEqual(steady);
    expect(await watch(() => page.getByTestId("calendar-all-day").click())).toEqual(steady);
    expect(await watch(() => page.getByTestId("calendar-all-day").click())).toEqual(steady);
    // in another calendar the event is another one, for a moment not in the grid
    await page.getByTestId("calendar-calendar").click();
    expect(await watch(() => page.getByRole("option").last().click())).toEqual(expect.objectContaining({ turns: [0, 0, 0], moved: 0 }));
    // a new one is saved before the grid has it
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    const hours = (await page.getByTestId("calendar-hours").boundingBox())!;
    const column = (await page.getByTestId("calendar-day-column").first().boundingBox())!;
    const from = { x: column.x + column.width / 2, y: hours.y + hours.height * 0.8 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 40, { steps: 3 });
    await page.mouse.up();
    await expect(page.getByTestId("calendar-title")).toBeFocused();
    const service = (server.backend as unknown as { calendar: { range(...args: unknown[]): Promise<unknown> } }).calendar;
    const range = service.range;
    service.range = async (...args) => {
      await new Promise((done) => setTimeout(done, 150));
      return range.apply(service, args);
    };
    try {
      expect(await watch(async () => { await page.keyboard.type("Plan"); await page.keyboard.press("Enter"); })).toEqual(steady);
    } finally {
      service.range = range;
    }
    await expect(page.getByTestId("calendar-time-grid").getByRole("button", { name: /^Plan, / })).toBeVisible();
  });

  test("opens a simulated meeting with optional guests and mixed reminder types offline", async ({ app: page, server }) => {
    await seedDemo(server.backend.store, { threads: 40, accounts: 4, edition: "demo" });
    await seedDemoCalendar(server.backend);
    await fresh(page);
    await page.keyboard.press("Meta+2");
    await expect(page.getByText("Gmail demo", { exact: true })).toHaveCount(3);
    await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Product workshop/ }).click();
    await expect(page.getByTestId("calendar-simulated")).toHaveCount(0);
    await expect(page.getByText("Simulated Google Meet call")).toBeVisible();
    await expect(page.getByTestId("calendar-detail-title")).toHaveText("Product workshop");
    // The two local zones in the demo have the same wall time on this date.
    await expect(page.getByTestId("calendar-inspector")).not.toContainText("12:00 PM CST");
    await detail(page, "guests");
    await expect(page.getByTestId("calendar-guest-answers")).toContainText("Theo Kim · Optional");
    await expect(page.getByTestId("calendar-simulated")).toBeVisible();
    await expect(page.getByTestId("calendar-send-invites")).toHaveCount(0);
    await expect(page.getByTestId("calendar-options")).toHaveCount(0);
    await expect(page.getByTestId("calendar-section-reminders")).toContainText("and 2 more");
    await expect(page.getByTestId("calendar-title")).toHaveCount(0);
    await shot(page, "google-demo");
    await axeBothModes(page, "[data-testid=calendar-inspector]");

    await expect(page.getByTestId("calendar-roles")).toContainText("1");
    await shot(page, "google-edit");
    await detail(page, "where");
    const location = page.getByTestId("calendar-location");
    await location.fill("Studio 3");
    await location.press("Enter");
    const card = page.getByTestId("calendar-inspector");
    await expect(card).toContainText("Studio 3");
    await expect(page.getByTestId("calendar-title")).toHaveCount(0);
    await detail(page, "where");
    await expect(location).toHaveValue("Studio 3");
    await page.getByTestId("calendar-surface").getByTestId("surface-mail").click();
    await expect(card).toHaveCount(0);
    await page.keyboard.press("Meta+2");
    await expect(location).toHaveValue("Studio 3");
    await expect(page.getByTestId("calendar-section-reminders")).toContainText("and 2 more");
    await detail(page, "reminders");
    await expect(page.getByRole("button", { name: "Remind by email" }).last()).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Reminder unit").last()).toHaveText("day");
    await page.getByLabel("Reminder unit").last().click();
    await page.getByRole("option", { name: "week", exact: true }).click();
    await shot(page, "google-reminders");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByTestId("calendar-section-reminders")).toContainText("and 3 more");
    await page.getByTestId("calendar-inspector-close").click();
    await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Product workshop/ }).click();
    await expect(page.getByTestId("calendar-section-reminders")).toContainText("and 3 more");
    await detail(page, "reminders");
    await expect(page.getByLabel("Reminder unit").last()).toHaveText("week");
    await expect(page.getByTestId("calendar-send-invites")).toHaveCount(0);
    await page.getByTestId("calendar-inspector-close").click();
    const service = server.backend.calendar;
    const event = service.event;
    let writable = false;
    service.event = async (...params) => {
      const result = await event.apply(service, params);
      return result && { ...result, writable, meetingUrl: "https://zoom.us/j/123" };
    };
    try {
      const workshop = page.getByTestId("calendar-time-grid").getByRole("button", { name: /Product workshop/ });
      await workshop.click();
      await expect(card).toContainText("Simulated Google Meet call");
      await expect(card).toContainText("Zoom");
      await page.getByTestId("calendar-inspector-close").click();
      writable = true;
      await workshop.click();
      await detail(page, "where");
      const field = page.getByTestId("calendar-meeting");
      await field.fill("");
      await expect(field).toBeFocused();
      await field.fill("meet.google.com/qwe");
      await expect(field).toHaveValue("meet.google.com/qwe");
    } finally {
      service.event = event;
    }

    await page.getByTestId("calendar-inspector-close").click();
    await page.getByRole("button", { name: /^Focus time, Thursday, October 22/ }).first().click();
    const warning = page.getByTestId("calendar-conflict");
    await expect(warning).toContainText("Overlaps Reading hour");
    await detail(page, "notes");
    await page.getByTestId("calendar-notes").fill("Reserving this slot");
    await page.getByTestId("calendar-notes").press("Tab");
    await expect(page.getByTestId("calendar-scope")).toBeVisible();
    await expect(warning).toContainText("Overlaps Reading hour");
    await page.getByTestId("calendar-scope").getByRole("button", { name: "Cancel" }).click();
    await page.getByTestId("calendar-inspector-close").click();
    await page.getByTestId("calendar-next").click();
    await expect(page.getByTestId("calendar-range")).toContainText("Oct 25");
    await expect(page.getByRole("button", { name: /Print exchange/ })).toBeVisible();
    const hours = page.getByTestId("calendar-hours");
    const bottom = await hours.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    for (const scrollDuringLoad of [false, true]) {
      await page.keyboard.press("/");
      await page.getByTestId("palette-input").fill("Catalogue layouts");
      await page.getByTestId("calendar-history").click();
      await page.getByTestId("history-hit").first().click();
      await expect(page.getByTestId("calendar-inspector")).toContainText("Catalogue layouts");
      await holdCalendarRange(server.backend, async (release) => {
        await page.getByTestId("calendar-history-back").click();
        await expect(page.getByTestId("calendar-range")).toContainText("Oct 25");
        await hours.evaluate((el, move) => new Promise<void>((resolve) => {
          if (move) el.scrollTop = 65;
          requestAnimationFrame(() => resolve());
        }), scrollDuringLoad);
        release();
      });
      await expect(page.getByRole("button", { name: /Print exchange/ })).toBeVisible();
      await expect.poll(() => hours.evaluate((el) => el.scrollTop)).toBe(scrollDuringLoad ? 65 : bottom);
    }
  });
});

test("a compact event keeps the room and optional video link separate", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  await fresh(page);
  await page.keyboard.press("Meta+2");
  await page.keyboard.press("c");
  const card = page.getByTestId("calendar-inspector");
  const titleInput = page.getByTestId("calendar-title");
  for (const [action, field, name] of [
    ["Add a place or call", "location", "where"], ["Add guests", "guests-input", "guests"], ["Add notes", "notes", "notes"],
  ] as const) {
    const line = card.getByRole("button", { name: action, exact: true });
    await line.press("Enter");
    await expect(page.getByTestId("calendar-" + field)).toBeFocused();
    await card.getByTestId("calendar-section-" + name).press("Enter");
    await expect(line).toBeFocused();
    await expect(line).toHaveAttribute("aria-expanded", "false");
  }
  await titleInput.fill("Uncommitted");
  await card.getByRole("button", { name: "Add guests", exact: true }).press("Enter");
  await expect(page.getByTestId("calendar-guests-input")).toBeFocused();
  await page.getByTestId("calendar-guests-input").pressSequentially("guest@example.org,");
  await expect(card.getByText(/Not sent yet/)).toBeVisible();
  await expect(card.getByTestId("calendar-send-invites")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-draft-decision")).toBeVisible();
  await expect(page.getByTestId("calendar-keep")).toBeHidden();
  await shot(page, "discard");
  await page.getByTestId("calendar-day-column").first().click({ position: { x: 15, y: 670 } });
  await expect(page.getByTestId("calendar-draft-decision")).toBeVisible();
  await page.getByTestId("calendar-new").click();
  await expect(titleInput).toHaveValue("Uncommitted");
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText("Uncommitted")).toHaveCount(0);
  const titles = async () => (await rpc.invoke("calendar.range", { fromMs: Date.parse("2026-10-20T00:00Z"), toMs: Date.parse("2026-10-27T00:00Z") }, dev)).map((e) => e.title);
  // × with the guests' field in use asks as well, and what's discarded was never saved
  await page.getByTestId("calendar-new").click();
  await titleInput.fill("Never kept");
  await card.getByRole("button", { name: "Add guests", exact: true }).click();
  await page.getByTestId("calendar-guests-input").pressSequentially("guest@example.org,");
  await page.getByTestId("calendar-inspector-close").click();
  await expect(page.getByTestId("calendar-draft-decision")).toBeVisible();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(await titles()).not.toContain("Never kept");
  // notes without a title: Esc offers to add them, and Keep editing goes back to them
  await page.getByTestId("calendar-new").click();
  await detail(page, "notes");
  await page.getByTestId("calendar-notes").fill("Bring samples");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-draft-decision").getByRole("button", { name: "Add event", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(page.getByTestId("calendar-draft-decision")).toHaveCount(0);
  await expect(page.getByTestId("calendar-notes")).toHaveValue("Bring samples");
  // with a guest and no title, Send says what it needs and goes to the title: nothing is made or sent
  await detail(page, "guests");
  await page.getByTestId("calendar-guests-input").pressSequentially("guest@example.org,");
  await card.getByTestId("calendar-send-invites").click();
  await expect(titleInput).toBeFocused();
  await expect(page.getByTestId("calendar-title-needed")).toHaveRole("alert");
  await shot(page, "title-needed");
  await titleInput.fill("T");
  await expect(page.getByTestId("calendar-title-needed")).toHaveCount(0);
  await titleInput.fill("");
  // Return adds it no sooner than Add event would: an address still wrong stops both
  await page.getByTestId("calendar-guests-input").click();
  await page.keyboard.type("nobody");
  await titleInput.click();
  await expect(page.getByTestId("calendar-keep")).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(card.getByRole("alert").filter({ hasText: "nobody" })).toBeVisible();
  expect(await titles()).not.toContain("");
  // (once chooses the chip, twice takes it out)
  await page.getByTestId("calendar-guests-input").press("Backspace");
  await page.keyboard.press("Backspace");
  // Add event works without one: New event, as the grid has called it all along
  const untitled = page.getByTestId("calendar-time-grid").getByTestId("calendar-event").filter({ hasText: "New event" });
  expect(await titles()).not.toContain("");
  await expect(page.getByTestId("calendar-keep")).toBeEnabled();
  await shot(page, "untitled");
  await page.getByTestId("calendar-keep").click();
  await expect(card).toHaveCount(0);
  await expect(untitled).toHaveCount(1);
  expect(await titles()).toContain("");
  await page.keyboard.press("z");
  await expect(untitled).toHaveCount(0);
  await page.getByTestId("calendar-new").click();
  // a time still being typed is the time Add event keeps
  await titleInput.fill("Typed time");
  await card.getByTestId("calendar-section-when").click();
  await page.getByTestId("calendar-start-time").getByRole("spinbutton").first().press("ArrowUp");
  const typed = await page.getByTestId("calendar-start-time").innerText();
  await page.getByTestId("calendar-keep").click();
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("calendar-time-grid").getByTestId("calendar-event").filter({ hasText: "Typed time" })).toContainText(typed.replace(/[^\d:]/g, ""));
  await page.getByTestId("calendar-new").click();
  const section = (name: string) => page.getByTestId("calendar-section-" + name);
  const link = page.getByTestId("calendar-meeting");
  await expect(link).toHaveCount(0);
  await expect(page.getByTestId("calendar-start-date")).toHaveCount(0);
  const where = section("where");
  await where.hover();
  await shot(page, "where-hover");
  const insets = await where.evaluate((row) => {
    const { left, right } = row.getBoundingClientRect();
    return [row.firstElementChild!.getBoundingClientRect().left - left, right - row.lastElementChild!.getBoundingClientRect().right];
  });
  expect(insets).toEqual([8, 8]);
  const gap = async (a: Locator, b: Locator) => {
    const [first, second] = await Promise.all([a.boundingBox(), b.boundingBox()]);
    return second!.x - first!.x - first!.width;
  };
  expect((await section("guests").boundingBox())!.x).toBe((await section("notes").boundingBox())!.x);
  const service = server.backend.calendar;
  const save = service.save;
  let resume!: () => void;
  const hold = new Promise<void>((resolve) => { resume = resolve; });
  service.save = async (params) => {
    await hold;
    return save.call(service, params);
  };
  try {
    const title = page.getByTestId("calendar-title");
    await title.fill("Hybrid planning");
    await title.press("Enter");
    await detail(page, "notes");
    const notes = page.getByTestId("calendar-notes");
    const top = (await notes.boundingBox())!.y;
    await notes.fill("Agenda");
    expect((await notes.boundingBox())!.y).toBe(top);
    resume();
    await expect(page.getByTestId("calendar-keep")).toHaveCount(0);
    await expect(notes).toBeFocused();
    await notes.fill("");
  } finally {
    resume();
    service.save = save;
  }
  await where.click();
  await page.getByTestId("calendar-location").fill("Studio B");
  await link.fill("javascript:invalid");
  await page.getByTestId("calendar-inspector-close").click();
  await expect(link).toHaveAttribute("aria-invalid", "true");
  await link.fill("meet.google.com/qwe");
  await expect(where).toContainText("Google Meet");
  await expect(where.locator("img")).toBeVisible();
  await link.press("Enter");
  await expect(link).toHaveCount(0);
  await expect(where).toContainText("Studio B");
  await expect(page.getByTestId("calendar-join")).toBeVisible();
  expect(await gap(where, page.getByTestId("calendar-join"))).toBeGreaterThanOrEqual(0);
  await shot(page, "hybrid");
  await axeBothModes(page, "[data-testid=calendar-inspector]");
  await page.getByTestId("calendar-inspector-close").click();
  await expect(card).toHaveCount(0);
  const fromMs = Date.UTC(2026, 9, 20);
  const range = await rpc.invoke("calendar.range", { fromMs, toMs: fromMs + 7 * 86400000 }, dev);
  const id = range.find((e) => e.title === "Hybrid planning")!.eventId;
  const read = () => rpc.invoke("calendar.event", { id }, dev);
  expect(await read()).toMatchObject({ location: "Studio B", meetingUrl: "https://meet.google.com/qwe", notes: null });
  await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Hybrid planning/ }).click();
  await detail(page, "where");
  await expect(link).toHaveValue("https://meet.google.com/qwe");
  await link.fill("https://us02web.zoom.us/j/567?pwd=x%2By");
  await expect(where).toContainText("Zoom");
  await detail(page, "notes");
  await expect.poll(async () => (await read())?.meetingUrl).toBe("https://us02web.zoom.us/j/567?pwd=x%2By");
  await detail(page, "where");
  await link.fill("https://teams.microsoft.com/l/meetup-join/123");
  await expect(where).toContainText("Microsoft Teams");
  await page.getByRole("button", { name: "Remove meeting link" }).click();
  await expect.poll(async () => (await read())?.meetingUrl).toBeUndefined();
  expect((await read())?.location).toBe("Studio B");
  await scheduling(page);
  const repeat = page.getByTestId("calendar-repeat");
  await repeat.click();
  await page.getByRole("radio", { name: "Every week" }).click();
  await page.getByRole("button", { name: "Thursday", pressed: true }).click();
  await page.keyboard.press("Escape");
  await expect(repeat).toHaveText("Never");
  await page.getByTestId("calendar-inspector-close").click();
  await expect(card).toHaveCount(0);
  expect((await read())?.repeat).toBeNull();

  await scenario("a call in the place and a link of its own: retyping the link keeps its field", async () => {
    const start = { kind: "zoned" as const, local: "2026-10-23T10:00", zone: "America/Mexico_City" };
    await rpc.invoke("calendar.save", { draft: { calendarId: range.find((e) => e.eventId === id)!.calendarId, title: "Two calls", allDay: false,
      start, end: { ...start, local: "2026-10-23T11:00" }, location: "https://us02web.zoom.us/j/1", meetingUrl: "https://meet.google.com/abc" } }, dev);
    await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Two calls/ }).click();
    await detail(page, "where");
    await link.fill("t");
    await expect(link).toBeFocused();
    await expect(link).toHaveAttribute("aria-invalid", "true");
    await link.fill("");
    await expect(link).toBeFocused();
    await expect(page.getByRole("button", { name: "Move to meeting link" })).toBeVisible();
    await link.fill("https://teams.microsoft.com/l/meetup-join/9");
    await page.getByTestId("calendar-inspector-close").click();
    await expect(card).toHaveCount(0);
  });
});

test("holding an empty quarter hour opens one 15-minute draft without dragging", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { calendarEnabled: true }, { clientId: "setup", origin: "dev" });
  await page.clock.install({ time: E2E_NOW });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const card = page.getByTestId("calendar-inspector");
  const title = page.getByTestId("calendar-title");
  const when = page.getByTestId("calendar-section-when");
  const columns = page.getByTestId("calendar-day-column");
  const press = async (column: Locator, clickCount = 1) => {
    const box = (await column.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height * 10.5 / 24 - 2;
    await page.mouse.move(x, y);
    await page.mouse.down({ clickCount });
    return { x, y };
  };

  const wed = columns.nth(3);
  await press(wed);
  await page.mouse.up();
  await page.clock.fastForward(2100);
  await expect(card).toHaveCount(0);

  // A removed capture target reports the loss on document, outside the grid.
  await wed.evaluate((el) => el.addEventListener("pointerdown", (e) => {
    el.setAttribute("data-press", String((e as PointerEvent).pointerId));
  }, { once: true }));
  const slot = await press(wed);
  const pointerId = Number(await wed.getAttribute("data-press"));
  await page.evaluate((pointerId) => document.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId })), pointerId);
  await page.clock.fastForward(2100);
  await page.mouse.up();
  await expect(card).toHaveCount(0);

  await wed.dispatchEvent("pointerdown", { pointerId, pointerType: "touch", isPrimary: false, clientX: slot.x, clientY: slot.y });
  await page.clock.fastForward(2100);
  await expect(card).toHaveCount(0);

  const point = await press(wed, 2);
  // Jitter across 10:30 should keep the original quarter hour.
  await page.clock.fastForward(1200);
  await expect(card).toHaveCount(0);
  await page.mouse.move(point.x + 1, point.y + 3);
  await page.clock.fastForward(400);
  await expect(title).toBeFocused();
  await expect(when).toContainText(/10:15.*10:30/);
  // A held second click must not become the normal one-hour double click on release.
  await page.mouse.up({ clickCount: 2 });
  await expect(when).toContainText(/10:15.*10:30/);
  await expect(title).toBeFocused();
  await expect.poll(async () => (await page.getByTestId("calendar-ghost").boundingBox())?.height).toBe(18);
  await shot(page, "quarter-hour");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  await page.mouse.dblclick(point.x, point.y);
  await expect(when).toContainText(/10:00.*11:00/);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  await page.keyboard.press("d");
  await expect(columns).toHaveCount(1);
  const day = columns.first();
  await press(day);
  await page.keyboard.press("Escape");
  await page.clock.fastForward(2100);
  await page.mouse.up();
  await expect(card).toHaveCount(0);

  const range = page.getByTestId("calendar-range");
  const before = await range.innerText();
  await press(day);
  await page.getByTestId("calendar-next").press("Enter");
  await expect(range).not.toHaveText(before);
  await page.clock.fastForward(2100);
  await page.mouse.up();
  await expect(card).toHaveCount(0);

  const drag = await press(day);
  await page.mouse.move(drag.x, drag.y + 36);
  await page.clock.fastForward(2100);
  await expect(card).toHaveCount(0);
  await page.mouse.up();
  await expect(when).toContainText(/10:15.*11:15/);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  await press(day);
  await page.clock.fastForward(1600);
  await expect(title).toBeFocused();
  await page.mouse.up();
  await expect(when).toContainText(/10:15.*10:30/);
  await title.fill("Quick sync");
  await title.press("Enter");
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Quick sync");
  await expect(when).toContainText(/10:15.*10:30/);
  const edge = (await day.getByTestId("calendar-event").filter({ hasText: "Quick sync" }).boundingBox())!;
  expect(edge.height).toBe(18);
  // Dragging in the invisible click padding starts a fresh range, even with a card open.
  for (const offset of [3, 48]) {
    const x = edge.x + 14;
    const y = edge.y + edge.height + offset;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 24, { steps: 4 });
    await page.mouse.up();
    await expect(title, `drag from offset ${offset}`).toBeFocused();
    await expect(when).toContainText(offset === 3 ? /10:30.*11:15/ : /11:30.*12:15/);
  }
});

test("Find a time reveals the draft in place and only leaves Month for Day", { tag: "@design" }, async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true, motionMs: 100 }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  await rpc.invoke("calendar.save", { draft: { title: "Exhibition", calendarId, allDay: true, busy: false,
    start: { kind: "date", date: "2026-10-26" }, end: { kind: "date", date: "2026-10-27" } } }, dev);
  await page.setViewportSize({ width: 1180, height: 660 });
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const a = animate.call(this, frames, options);
      if (a.id === "calendar-opening") {
        document.body.dataset.openings = String(Number(document.body.dataset.openings ?? 0) + 1);
        const effect = a.effect as KeyframeEffect;
        if (effect.getKeyframes().some((k) => k.backgroundColor)) document.body.dataset.tinted = "true";
      }
      return a;
    };
  });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const find = page.getByTestId("calendar-main").getByTestId("find-time");
  const options = page.getByTestId("time-options");
  const slot = options.getByTestId("time-option").first();
  const grid = page.getByTestId("calendar-hours");
  const preview = grid.getByTestId("calendar-ghost");
  const title = page.getByTestId("calendar-title");
  const close = page.getByTestId("calendar-inspector-close");
  const view = (v: string) => page.getByTestId(`calendar-view-${v}`);
  const scroll = () => grid.evaluate((el) => el.scrollTop);
  await find.click();
  await expect(options).toContainText(/Oct 18.*24/);
  await expect(options.getByRole("button", { name: "Reset" })).toHaveCount(0);
  await shot(page, "finder-week");
  await options.getByRole("button", { name: /9 AM.*6 PM/ }).click();
  for (const [label, hour] of [["Ends", "9 PM"], ["Starts", "7 PM"]] as const) {
    await page.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: hour, exact: true }).click();
  }
  await page.keyboard.press("Escape");
  await expect(slot).toHaveAttribute("title", /Thu, Oct 22.*7:00/);
  const morning = await scroll();
  await slot.press("Enter");
  await expect(view("week")).toHaveAttribute("aria-pressed", "true");
  await expect(title).toBeFocused();
  await expect(preview).toBeInViewport({ ratio: 1 });
  expect(await scroll()).toBeGreaterThan(morning);
  await expect(page.locator("body")).not.toHaveAttribute("data-openings");
  await shot(page, "week-opening");
  await close.click();

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const evening = await scroll();
  await find.click();
  await slot.click();
  await expect(page.locator("body")).toHaveAttribute("data-openings", "1");
  await expect(page.locator("body")).not.toHaveAttribute("data-tinted", "true");
  expect(await scroll()).toBe(evening);
  await close.click();
  await find.click();
  await options.getByRole("button", { name: /Oct 18.*24/ }).click();
  await page.getByRole("combobox", { name: "Starting" }).click();
  await page.getByRole("option", { name: "Next week" }).click();
  await page.keyboard.press("Escape");
  await expect(slot).toHaveAttribute("title", /Mon, Oct 26/);
  await holdCalendarRange(server.backend, async (release) => {
    await slot.click();
    await expect(preview).toBeAttached();
    await expect(title).not.toBeAttached();
    release();
  });
  await expect(title).toBeFocused();
  await expect(view("week")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /Exhibition/ })).toBeVisible();
  await expect(preview).toBeInViewport({ ratio: 1 });
  await expect(page.locator("body")).toHaveAttribute("data-openings", "2");
  await close.click();
  await find.click();
  await expect(options).toContainText(/Oct 25.*31/);
  await page.keyboard.press("Escape");
  for (const [v, dates] of [["month", /Sep 27.*Oct 31/], ["day", /^Oct 22$/], ["list", /Oct 22.*Dec 2/]] as const) {
    await view(v).click();
    await find.click();
    const range = options.getByRole("button", { name: dates });
    await expect(range).toBeVisible();
    if (v === "month") {
      await range.click();
      await expect(page.getByRole("combobox", { name: "Next 35 days" })).toContainText("Next 35 days");
      await page.keyboard.press("Escape");
    }
    await slot.click();
    await expect(view(v === "month" ? "day" : v)).toHaveAttribute("aria-pressed", "true");
    await expect(title).toBeFocused();
    if (v !== "list") await expect(preview).toBeInViewport({ ratio: 1 });
    await close.click();
  }
  await view("week").click();
  await page.getByTestId("calendar-prev").click();
  await find.click();
  await expect(options).toContainText(/Oct 11.*17/);
  await expect(options).toContainText("These dates have passed");
  await expect(slot).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("calendar-next").click();
  await find.click();
  await page.clock.setFixedTime(new Date(E2E_NOW + 2 * 86400000));
  await options.getByRole("button", { name: /Oct 18.*24/ }).click();
  await page.getByRole("combobox", { name: "Starting" }).click();
  await page.getByRole("option", { name: "Tomorrow" }).click();
  await page.keyboard.press("Escape");
  await expect(options).toContainText(/Oct 25.*31/);
  await options.getByRole("button", { name: "Reset" }).click();
  await expect(options).toContainText(/Oct 18.*24/);
  await expect(options).toContainText("outside your weekday search");
  await shot(page, "finder-weekend");
  await options.getByRole("button", { name: "Include weekends" }).click();
  await expect(slot).toHaveAttribute("title", /Sat, Oct 24/);
  await page.keyboard.press("Escape");
  await view("list").click();
  await page.getByTestId("calendar-next").click();
  await page.getByTestId("calendar-next").click();
  await find.click();
  await expect(options).toContainText(/Jan 14.*Feb 24, 2027/);
  await expect(slot).toHaveAttribute("title", /Jan 14, 2027/);
  await shot(page, "finder-year");
});

test("scheduling from Mail, sharing multiple times and writing attendees", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { calendarEnabled: true }, { clientId: "setup", origin: "dev" });
  await fresh(page);
  await openRow(page, 1);
  await page.getByTestId("action-more").click();
  await page.getByTestId("action-new-event").click();
  await page.getByTestId("mail-event-picker").getByRole("button", { name: "Freelance" }).click();
  const title = page.getByTestId("calendar-title");
  await expect(title).not.toHaveValue("");
  await title.fill("Campaign review");
  await detail(page, "guests");
  const sender = page.getByTestId("calendar-add-sender");
  await expect(sender).toBeVisible();
  await shot(page, "sender-guest");
  const email = await sender.getAttribute("title");
  await sender.click();
  await expect(sender).toHaveCount(0);
  await page.getByTestId("calendar-guests-input").click();
  await page.keyboard.type("reviewer@example.org,");
  await expect(page.getByTestId("calendar-guests-input")).toHaveAccessibleName("Name or email");
  await detail(page, "notes");
  await page.getByTestId("calendar-notes").fill("Brief https://example.org/brief");
  // half-typed addresses are no links: they show once the notes are left
  await expect(page.getByTitle("https://example.org/brief")).toHaveCount(0);
  await title.focus();
  await detail(page, "notes");
  await expect(page.getByTitle("https://example.org/brief")).toBeVisible();
  // leaving the guests or the notes doesn't add the event; Return does, and it then names the email it came from
  await expect(page.getByTestId("calendar-source")).toHaveCount(0);
  await title.press("Enter");
  await expect(page.getByTestId("calendar-source")).toBeVisible();
  await more(page, "calendar-email-details");
  await expect(page.getByTestId("compose-body")).toContainText(/October.*America\/Mexico_City/s);
  await expect(page.getByTestId("composer")).toContainText("reviewer@example.org");
  await expect(page.getByTestId("composer").locator(`[title*="${email}"]`).first()).toBeVisible();
  await page.getByTestId("composer").getByTestId("find-time").click();
  await expect(page.getByTestId("time-options")).toContainText(/Oct 22.*28/);
  const slots = page.getByTestId("time-option");
  await page.clock.setFixedTime(new Date(E2E_NOW + 86400000));
  await page.getByTestId("time-options").getByRole("combobox", { name: "Duration" }).click();
  await page.getByRole("option", { name: "45 min", exact: true }).click();
  await expect(slots.first()).toHaveAttribute("title", /Fri, Oct 23/);
  await expect(page.getByTestId("time-options")).toContainText(/Oct 23.*29/);
  await slots.nth(0).click();
  await slots.nth(2).click();
  await page.getByRole("button", { name: "Next times" }).click();
  await expect(slots.first()).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Earlier times" }).click();
  await expect(slots.nth(2)).toHaveAttribute("aria-pressed", "true");
  const times = await slots.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("title")!));
  await shot(page, "find-time");
  await axeBothModes(page, "[data-testid=time-options]");
  await page.getByRole("button", { name: /Insert selected times/ }).click();
  const body = page.getByTestId("compose-body");
  await expect(body).toContainText("(Mexico City time)");
  await expect(body).toContainText(times[0]!);
  await expect(body).not.toContainText(times[1]!);
  await expect(body).toContainText(times[2]!);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByTestId("calendar-inspector-close").click();
  await page.getByTestId("calendar-main").getByTestId("find-time").click();
  const options = page.getByTestId("time-options");
  await options.getByRole("combobox", { name: "Buffer" }).click();
  await page.getByRole("option", { name: "15 min buffer", exact: true }).click();
  await expect(options.getByText("Keep 15 min free after the event")).toBeVisible();
  await slots.first().click();
  await expect(title).toHaveValue("");
  await expect(page.getByTestId("calendar-options")).toContainText(/After event\s*15 min/);
  await expect(page.getByTestId("calendar-reserved-after")).toHaveCount(1);
  await title.fill("Candidate interview");
  await title.press("Enter");
  await expect(page.getByTestId("calendar-edit")).toHaveText("Candidate interview");
  await expect(page.getByTestId("calendar-reserved-after")).toHaveCount(1);
  await shot(page, "reserved-time");
});

test("quick entry, comparison clock, saved sets and search across dates", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { calendarEnabled: true }, { clientId: "setup", origin: "dev" });
  await fresh(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Compare time zones" }).click();
  const zone = page.getByRole("combobox", { name: "Compare time zones" });
  await zone.fill("London");
  await page.getByRole("option", { name: "Europe/London" }).click();
  await expect(page.getByRole("button", { name: "Compare time zones" })).toContainText("London");
  await page.getByRole("button", { name: "Compare time zones" }).click();
  await zone.focus();
  if (await zone.getAttribute("aria-expanded") === "true") await zone.press("Escape");
  await zone.press("Escape");
  await expect(zone).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(page.getByTestId("calendar-title")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Calendar sets" }).click();
  await page.getByPlaceholder("Set name").fill("All work");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Edit All work" }).click();
  await page.getByPlaceholder("Set name").fill("My work");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Remove My work from sets" }).click();
  await page.getByRole("button", { name: "Undo removal of My work" }).click();
  await page.getByRole("button", { name: "My work", exact: true, pressed: true }).click();
  await page.getByTestId("calendar-new").click();
  await page.getByTestId("calendar-title").fill("Storyboard tomorrow 2pm to 3pm at Blue Bottle");
  await expect(page.locator("[data-quick-entry]")).toBeVisible();
  // the time typed shows once, as a preview; the draft keeps its own until it's taken
  await expect(page.getByTestId("calendar-section-when")).toContainText("2:00 – 3:00 PM");
  await expect(page.getByTestId("calendar-suggested")).toContainText("Storyboard");
  await expect(page.locator("[data-quick-entry]")).not.toContainText("2:00");
  await shot(page, "quick-time");
  await page.getByTestId("calendar-title").fill("Storyboard");
  await expect(page.getByTestId("calendar-suggested")).toHaveCount(0);
  await expect(page.getByTestId("calendar-section-when")).not.toContainText("2:00 – 3:00 PM");
  await page.getByTestId("calendar-title").fill("Storyboard tomorrow 2pm to 3pm at Blue Bottle");
  await page.getByTestId("calendar-title").press("Enter");
  await expect(page.getByTestId("calendar-detail-title")).toHaveText("Storyboard");
  await expect(page.getByTestId("calendar-section-where")).toContainText("Blue Bottle");
  await page.getByTestId("calendar-inspector-close").click();
  await page.keyboard.press("/");
  await page.getByTestId("palette-input").fill("Storyboard Blue Bottle");
  await page.getByTestId("calendar-history").click();
  await page.getByTestId("history-hit").click();
  await expect(page.getByTestId("calendar-inspector")).toContainText("Storyboard");
  await shot(page, "history-day");
  await axeBothModes(page, "[data-testid=calendar-main]");
  await page.getByTestId("calendar-history-back").click();
  await expect(page.getByTestId("calendar-history-back")).toHaveCount(0);
  await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
});
test("availability checks stay separate from organizer changes", async ({ app: page, server }) => {
  const service = server.backend.calendar;
  const dev = { clientId: "setup", origin: "dev" as const };
  await server.backend.server.invoke("settings.update", { calendarEnabled: true }, dev);
  const home = (await service.state()).calendars.find((c) => c.writable && c.primary && c.accountId !== null)!;
  await server.backend.server.invoke("calendar.save", { draft: {
    calendarId: home.id, title: "Studio review", allDay: false,
    start: { kind: "zoned", local: "2026-10-22T10:00", zone: "America/Mexico_City" },
    end: { kind: "zoned", local: "2026-10-22T10:30", zone: "America/Mexico_City" },
  } }, dev);

  // Make one local fixture look connected to the renderer. Both provider operations terminate here.
  const state = service.state.bind(service);
  const event = service.event.bind(service);
  let outlook = false;
  let existing = false;
  let writable = true;
  const checks: Parameters<typeof service.schedules>[0][] = [];
  const updates: Parameters<typeof service.organize>[0][] = [];
  service.state = async () => {
    const data = await state();
    return {
      ...data,
      calendars: data.calendars.map((c) => c.id === home.id ? { ...c, source: outlook ? "graph" as const : "google" as const, mirrorReady: true, mirrorEndMs: Date.UTC(2028, 9, 1) } : c),
      connections: [{ accountId: home.accountId!, provider: outlook ? "outlook" : "google", grant: "granted", checkedAt: server.backend.now(), trouble: null }],
    };
  };
  service.event = async (...args) => {
    const row = await event(...args);
    return row && { ...row, canInvite: false, writable, organizerRevision: outlook ? undefined : "original", attendees: existing ? [{ email: "maya@example.org", name: null, answer: "accepted" }] : [] };
  };
  service.schedules = async (query) => {
    checks.push(query);
    return query.addresses.map((email) => ({ email, busy: email.startsWith("jon@") ? null :
      email.startsWith("studio@") && query.endMs - query.startMs === 30 * 60000 ? [{ startMs: query.startMs, endMs: query.endMs }] : [] }));
  };
  service.organize = async (command) => { updates.push(command); return { ok: true }; };

  await page.setViewportSize({ width: 1100, height: 700 });
  await fresh(page);
  await page.keyboard.press("Meta+2");
  await page.getByTestId("calendar-main").getByTestId("find-time").click();
  const options = page.getByTestId("time-options");
  await expect(options.getByTestId("time-option").first()).toBeInViewport();
  await expect(options).not.toContainText(/Booking file/);
  await shot(page, "finder");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (value: string) => { document.body.dataset.copied = value; } },
  }));
  const visible = await options.getByTestId("time-option").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("title")));
  await options.getByRole("button", { name: "Copy times" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", [...visible, "(Mexico City time)"].join("\n"));
  await options.getByRole("button", { name: /9 AM.*6 PM/ }).click();
  await page.getByRole("checkbox", { name: "Include weekends" }).click();
  await page.keyboard.press("Escape");
  await expect(options).toContainText("Every day");
  await options.getByRole("button", { name: /Oct 18.*24/ }).click();
  await page.getByRole("combobox", { name: "Starting" }).click();
  await page.getByRole("option", { name: "Tomorrow" }).click();
  await page.keyboard.press("Escape");
  await expect(options.getByTestId("time-option").first()).toHaveAttribute("title", /Fri, Oct 23/);
  await options.getByRole("button", { name: "Reset" }).click();
  await expect(options).toContainText(/Oct 18.*24/);
  await expect(options).toContainText("Weekdays");
  await expect(options.getByTestId("time-option").first()).toHaveAttribute("title", /Thu, Oct 22/);
  await options.getByRole("button", { name: "Check with guests or rooms" }).click();
  const people = options.getByRole("textbox");
  await people.fill("jon@example.org");
  const lookup = options.getByRole("button", { name: "Check availability" });
  await expect(lookup).toBeDisabled();
  await options.getByRole("combobox", { name: /Choose an account/ }).click();
  await page.getByRole("option").last().click();
  await expect(options).toContainText("No invitations will be sent");
  expect(checks).toHaveLength(0);
  await lookup.click();
  await expect(options).toContainText("Unknown");
  await expect(options.getByTestId("time-option")).toHaveCount(0);
  await people.fill("maya@example.org");
  await expect(options).not.toContainText("Unknown");
  await lookup.click();
  await expect(options).toContainText("Shared openings");
  await shot(page, "finder-guests");
  await page.keyboard.press("Escape");
  await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Studio review/ }).click();
  await detail(page, "guests");
  await page.getByRole("button", { name: "Guests and rooms", exact: true }).click();
  const team = page.getByTestId("team-time");
  const review = team.getByRole("button", { name: "Review changes" });
  await expect(review).toBeDisabled();
  await expect(team).not.toContainText("No one has been notified");
  await team.getByRole("button", { name: "Add a guest or room" }).click();
  await team.getByLabel("Guest email addresses").fill(Array.from({ length: 20 }, (_, i) => "guest" + i + "@example.org").join(", "));
  await expect(team.getByRole("button", { name: "Check availability" })).toBeEnabled();
  await expect(team).toContainText("19 guests");
  await expect(review).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByTestId("calendar-inspector-close").click();
  existing = true;
  await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Studio review/ }).click();
  await detail(page, "guests");
  await page.getByRole("button", { name: "Guests and rooms", exact: true }).click();
  await team.getByRole("button", { name: "Add a guest or room" }).click();
  await team.getByLabel("Guest email addresses").fill("jon@example.org");
  await team.getByLabel("Room email address").fill("studio@example.org");
  await team.getByRole("button", { name: "Check availability" }).click();
  await expect(team).toContainText("Checked with Google Calendar");
  expect(checks.at(-1)?.addresses).toEqual(["maya@example.org", "jon@example.org", "studio@example.org"]);
  await expect(team).toContainText(/maya@example.org.*Free.*jon@example.org.*Unknown.*studio@example.org.*Busy/s);
  await shot(page, "team-results");
  await axeBothModes(page, "[data-testid=team-time]");
  const workDay = (enabled: boolean) => server.backend.server.invoke("settings.update", {
    calendarWorkHours: { enabled: true, day: { index: 4, end: 990, enabled } },
  }, dev);
  await workDay(false);
  await expect(team).toContainText("day off");
  await expect(team.getByRole("button", { name: "Check later times" })).toHaveCount(0);
  await workDay(true);
  await expect(team).toContainText(/until 4:30 PM/);
  await team.getByRole("button", { name: "Check later times" }).click();
  await team.getByRole("button", { name: /Move to 10:30/ }).click();
  expect(checks.at(-1)?.addresses).toEqual(["maya@example.org", "studio@example.org"]);
  expect(checks.at(-1)?.endMs).toBe(Date.UTC(2026, 9, 22, 22, 30));
  await server.backend.server.invoke("settings.update", { calendarWorkHours: { enabled: false } }, dev);
  await expect(team).toContainText("Proposed time");
  await expect(team).toContainText("Unknown");
  await expect(team).not.toContainText("Busy");
  await team.getByRole("switch").click();
  await review.click();
  await expect(team).toContainText(/2026.*2026/s);
  await expect(team).toContainText("Google Calendar will send updates to all guests");
  await expect(team).toContainText("Unknown");
  await shot(page, "team-review");
  expect(updates).toHaveLength(0);
  await team.getByRole("button", { name: "Back" }).click();
  await team.getByRole("button", { name: "Check again" }).click();
  await expect(team).toContainText("Busy");
  await expect(team.getByRole("button", { name: "Check again" })).toBeFocused();
  await page.keyboard.press("Escape");
  await detail(page, "guests");
  await page.getByRole("button", { name: "Guests and rooms", exact: true }).click();
  await expect(team).not.toContainText("Busy");
  await team.getByRole("button", { name: "Edit guests or room" }).click();
  await team.getByLabel("Room email address").fill("annex@example.org");
  await expect(team).not.toContainText("Busy");
  await review.click();
  await expect(team).toContainText("Not checked");
  await axeBothModes(page, "[data-testid=team-time]");
  expect(updates).toHaveLength(0);
  await team.getByRole("button", { name: "Update meeting and notify" }).click();
  await expect(team).toHaveCount(0);
  expect(updates).toMatchObject([{ guests: ["jon@example.org"], room: "annex@example.org", moveTo: Date.parse("2026-10-22T16:30:00Z"), conference: true }]);

  await scenario("a block made in Google Calendar stays made when its line closes and opens", async () => {
    const other = (await state()).calendars.find((c) => c.writable && c.id !== home.id)!;
    const at = (local: string) => ({ kind: "zoned" as const, local: `2026-10-23T${local}`, zone: "America/Mexico_City" });
    await server.backend.server.invoke("calendar.save", { draft: { calendarId: other.id, title: "Deep work", allDay: false, start: at("10:00"), end: at("11:00"),
      protection: { kind: "focus", before: 0, after: 0, departure: false } } }, dev);
    let made = 0;
    service.protect = async () => { made++; return { ok: true }; };
    await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Deep work/ }).click();
    const line = page.getByTestId("calendar-options");
    await line.click();
    const block = page.getByTestId("calendar-inspector").getByRole("button", { name: "Block this time on Google Calendar" });
    await block.click();
    const panel = page.getByRole("dialog", { name: "Block this time on Google Calendar" });
    await panel.getByRole("combobox").click();
    await page.getByRole("option").last().click();
    await panel.getByRole("button").last().click();
    await expect(block).toBeDisabled();
    await line.click();
    await expect(block).toHaveCount(0);
    await line.click();
    await expect(block).toBeDisabled();
    expect(made).toBe(1);
    await page.getByTestId("calendar-inspector-close").click();
  });

  await scenario("Spanish Outlook availability without organizer permission", async () => {
    outlook = true;
    existing = false;
    await server.backend.server.invoke("settings.update", { language: "es" }, dev);
    await fresh(page);
    await page.keyboard.press("Meta+2");
    // nobody can be added from here: the line doesn't offer it
    for (const change of [true, false]) {
      writable = change;
      await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Studio review/ }).click();
      await expect(page.getByTestId("calendar-section-guests")).toHaveAccessibleName("Invitados y salas");
      await expect(page.getByTestId("calendar-more-actions")).toHaveCount(change ? 1 : 0);
      await page.getByTestId("calendar-inspector-close").click();
      await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
    }
    writable = true;
    existing = true;
    await page.getByTestId("calendar-main").getByTestId("find-time").click();
    await expect(options.getByTestId("time-option").first()).toBeInViewport();
    await shot(page, "finder-es");
    await page.keyboard.press("Escape");
    await page.getByTestId("calendar-time-grid").getByRole("button", { name: /Studio review/ }).click();
    await detail(page, "guests");
    await page.getByRole("button", { name: "Invitados y salas", exact: true }).click();
    await expect(team).toContainText("Outlook");
    await expect(team.getByRole("switch")).toHaveCount(0);
    await expect(team.getByRole("button", { name: "Revisar cambios" })).toHaveCount(0);
    await team.getByRole("button", { name: "Consultar disponibilidad" }).click();
    await expect(team).toContainText("Libre");
    await shot(page, "team-es");
    expect(updates).toHaveLength(1);
  });
});

test("working hours in Settings, Find a time and Mail", { tag: "@design" }, async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  const calendarId = (await rpc.invoke("calendar.state", {}, dev)).calendars.find((c) => c.writable)!.id;
  await rpc.invoke("calendar.save", { draft: { title: "Design critique", calendarId, allDay: false,
    start: { kind: "zoned", local: "2026-10-22T14:00", zone: "America/Mexico_City" },
    end: { kind: "zoned", local: "2026-10-22T15:00", zone: "America/Mexico_City" } } }, dev);
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const shortcut = page.getByRole("button", { name: "Working hours", exact: true });
  const popup = page.getByRole("dialog", { name: "Working hours" });
  const enabled = popup.getByRole("switch", { name: "Working hours" });
  const friday = popup.getByRole("switch", { name: "Friday" });
  const thursday = popup.getByRole("combobox", { name: /Thursday.*Starts/ });
  const grid = page.getByTestId("calendar-hours");
  await expect(grid).toBeVisible();
  const position = await grid.evaluate((el) => el.scrollTop);
  await shortcut.press("Enter");
  await expect(enabled).not.toBeChecked();
  await shot(page, "hours-off");
  await enabled.click();
  await friday.click();
  await thursday.click();
  await page.keyboard.press("Escape");
  await expect(thursday).toBeFocused();
  await thursday.click();
  await page.getByRole("option", { name: "1:30 PM", exact: true }).click();
  await expect(thursday).toContainText("1:30 PM");
  await expect(friday).not.toBeChecked();
  await shot(page, "hours-week");
  await axeBothModes(page, "[data-testid=work-hours-popup]");
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(shortcut).toBeFocused();
  expect(await grid.evaluate((el) => el.scrollTop)).toBe(position);
  await shortcut.click();
  await enabled.click();
  await expect(friday).toHaveCount(0);
  await enabled.click();
  await expect(thursday).toContainText("1:30 PM");
  await expect(friday).not.toBeChecked();
  await page.getByTestId("calendar-range").click({ position: { x: 8, y: 8 } });
  await expect(popup).toHaveCount(0);
  await page.keyboard.press("Meta+1");
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-calendar").click();
  const hours = page.getByTestId("working-hours");
  const editWeek = hours.getByTestId("edit-work-week");
  await expect(editWeek).toContainText(/Mon.*Thu.*Custom/);
  await expect(hours.getByRole("switch")).toHaveCount(1);
  await shot(page, "work-collapsed");
  await editWeek.press("Enter");
  // The animated panel must reach zero height before unmounting.
  await expect(hours.locator("[data-slot=collapsible-panel]")).toHaveCSS("padding-bottom", "0px");
  await expect(hours.getByRole("switch", { name: "Friday" })).not.toBeChecked();
  const thursdayStart = hours.getByRole("combobox", { name: /Thursday.*Starts/ });
  await expect(thursdayStart).toContainText("1:30 PM");
  await thursdayStart.click();
  await page.getByRole("option", { name: "9:00 AM", exact: true }).click();
  await hours.getByRole("switch", { name: "Friday" }).click();
  await expect(editWeek).toContainText(/Weekdays.*9:00 AM.*6:00 PM/);
  await hours.getByRole("switch", { name: "Friday" }).click();
  await thursdayStart.click();
  await page.getByRole("option", { name: "1:30 PM", exact: true }).click();
  await expect(thursdayStart).toContainText("1:30 PM");
  await hours.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot(page, "work-hours");
  await axeBothModes(page, "[data-testid=working-hours]");
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 580, height: 760 });
  const start = hours.getByRole("combobox", { name: /Thursday.*Starts/ });
  await start.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await start.boundingBox())!.y > (await hours.getByRole("switch", { name: "Thursday" }).boundingBox())!.y).toBe(true);
  expect(await hours.locator('[data-slot="select-value"]').evaluateAll((values) => values.every((v) => v.scrollWidth <= v.clientWidth + 1))).toBe(true);
  await shot(page, "work-narrow");
  await page.setViewportSize(viewport);
  await editWeek.click();
  await expect(editWeek).toHaveAttribute("aria-expanded", "false");
  await expect(editWeek).toContainText(/Mon.*Thu.*Custom/);
  await expect(editWeek).not.toContainText("Fri");
  await page.keyboard.press("Escape");
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const find = page.getByTestId("calendar-main").getByTestId("find-time");
  const options = page.getByTestId("time-options");
  const slot = options.getByTestId("time-option").first();
  await find.click();
  await expect(slot).toHaveAttribute("title", /Thu, Oct 22.*1:30/);
  await expect(options.getByTestId("time-option").nth(1)).toHaveAttribute("title", /Thu, Oct 22.*3:00/);
  await options.getByRole("button", { name: "Your daily availability" }).click();
  const days = options.getByTestId("availability-days");
  await expect(days).toContainText("Design critique");
  await expect(days.getByRole("button", { name: /Fri/ })).toContainText("Day off");
  await days.scrollIntoViewIfNeeded();
  await shot(page, "work-days");
  await rpc.invoke("calendar.save", { draft: { title: "New blocker", calendarId, allDay: false,
    start: { kind: "zoned", local: "2026-10-22T17:00", zone: "America/Mexico_City" },
    end: { kind: "zoned", local: "2026-10-22T17:30", zone: "America/Mexico_City" } } }, dev);
  await expect(days).toContainText("New blocker");
  await expect(days).toContainText("Design critique");
  await axeBothModes(page, "[data-testid=time-options]");
  await options.getByRole("button", { name: "Working hours" }).click();
  await shot(page, "work-summary");
  await page.getByRole("checkbox", { name: "Use my working hours" }).click();
  await page.getByRole("combobox", { name: "Starts" }).click();
  await page.getByRole("option", { name: "11 AM", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(slot).toHaveAttribute("title", /Thu, Oct 22.*11:00/);
  await page.keyboard.press("Escape");
  await find.click();
  await expect(slot).toHaveAttribute("title", /Thu, Oct 22.*1:30/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("m");
  const date = page.getByTestId("calendar-month-day").filter({ has: page.getByRole("button", { name: "Friday, October 23", exact: true }) });
  await date.dblclick({ position: { x: 8, y: 8 } });
  await expect(date).toHaveAttribute("data-calendar-draft-day", "2026-10-23");
  await expect.poll(async () => {
    const card = (await page.getByTestId("calendar-inspector").boundingBox())!;
    const box = (await date.boundingBox())!;
    return Math.min(Math.abs(card.x - box.x - box.width), Math.abs(box.x - card.x - card.width));
  }).toBeLessThan(20);
  await shot(page, "month-anchored");
  await scheduling(page);
  const status = page.getByTestId("calendar-busy");
  await expect(status).toHaveText("Free");
  await status.click();
  await page.getByRole("option", { name: "Busy", exact: true }).click();
  await expect(status).toHaveText("Busy");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+1");
  await page.keyboard.press("c");
  await page.getByTestId("composer").getByTestId("find-time").click();
  await expect(slot).toHaveAttribute("title", /Thu, Oct 22.*1:30/);
});

test("Calendar reviews dropped files and applies reminder commands only on selection", async ({ app: page, server }) => {
  const rpc = server.backend.server;
  const dev = { clientId: "setup", origin: "dev" as const };
  await rpc.invoke("settings.update", { calendarEnabled: true, motionMs: 0 }, dev);
  await fresh(page);
  await page.keyboard.press("Meta+2");
  const grid = page.getByTestId("calendar-main");
  await expect(grid).toBeVisible();
  const destination = page.locator("[data-calendar-id]").last();
  const id = Number(await destination.getAttribute("data-calendar-id"));
  const source = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:review@example.org",
    "DTSTART:20261022T150000Z", "DTEND:20261022T160000Z", "SUMMARY:Project review", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const drop = async (target: Locator, names: string[], type = "", text = source) => {
    const dataTransfer = await page.evaluateHandle(({ names, text, type }) => {
      const data = new DataTransfer();
      for (const name of names) data.items.add(new File([text], name, { type }));
      return data;
    }, { names, text, type });
    await target.dispatchEvent("dragover", { dataTransfer });
    await target.dispatchEvent("drop", { dataTransfer });
    await dataTransfer.dispose();
  };
  const review = page.getByTestId("calendar-import-review");
  await drop(grid, ["photo.png"], "image/png");
  await expect(page.getByTestId("snack-message")).toHaveCount(0);
  await drop(grid, ["one.ics", "two.ics"]);
  await expect(page.getByTestId("snack-message")).toContainText("one .ics");
  await expect(review).toHaveCount(0);
  await drop(grid, ["oversize.ics"], "text/calendar", "BEGIN:VCALENDAR\r\nMETHOD:CAN\r\n CEL\r\n" + "x".repeat(256 * 1024));
  await expect(page.getByTestId("snack-message")).toContainText("256 KB");
  await expect(review).toHaveCount(0);
  await drop(grid, ["project.ICS"]);
  await expect(review).toContainText("Project review");
  await expect(review.getByRole("combobox")).toBeEnabled();
  await shot(page, "drop-preview");
  await review.getByRole("combobox").click();
  await page.getByRole("option").last().click();
  await expect(review).toContainText("iCloud");
  await review.getByText("Cancel").click();
  await page.setViewportSize({ width: 1000, height: 550 });
  await drop(grid, ["very-long-name-".repeat(15) + ".ics"], "", source.replace("SUMMARY:Project review", "SUMMARY:Project review\r\nLOCATION:Studio 2").replace(/BEGIN:VEVENT[\s\S]+?END:VEVENT/, (event) =>
    Array.from({ length: 9 }, (_, n) => event.replace("review@", n + "review@")).join("\r\n")));
  await expect(review).toContainText("Project review");
  await expect(review.getByRole("button", { name: "Import events" })).toBeInViewport({ ratio: 1 });
  await expect(review.getByRole("heading")).toBeInViewport({ ratio: 1 });
  await shot(page, "drop-long");
  await review.getByText("Cancel").click();
  await expect(grid.getByTestId("calendar-event")).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await rpc.invoke("calendar.updateCalendar", { id, name: "Production" }, dev);
  const group = page.getByTestId("calendar-account").filter({ hasText: "Production" });
  await expect(group).toBeVisible();
  await drop(group.getByRole("button", { name: /iCloud/ }), ["project.ics"]);
  await expect(review).toHaveCount(0);
  await expect(page.getByTestId("snack-message")).toContainText("writable local calendar");
  const previous = source.slice(source.indexOf("BEGIN:VEVENT"), source.indexOf("END:VCALENDAR"))
    .replaceAll("20261022", "20260929").replace("review@", "kickoff@").replace("Project review", "Project kickoff");
  await drop(destination, ["project.ics"], "text/calendar", source.replace("END:VCALENDAR", previous + "END:VCALENDAR"));
  await expect(review).toContainText("Project review");
  await review.getByRole("button", { name: "Import events" }).click();
  await expect(grid.getByTestId("calendar-event").filter({ hasText: "Project review" })).toBeVisible();
  const range = () => rpc.invoke("calendar.range", { fromMs: Date.parse("2026-10-22T00:00Z"), toMs: Date.parse("2026-10-23T00:00Z") }, dev);
  expect((await range()).find((i) => i.title === "Project review")?.calendarId).toBe(id);

  await page.getByTestId("calendar-view-month").click();
  const adjacent = page.locator("[data-testid=calendar-month-day][data-outside]").filter({ hasText: "Project kickoff" });
  const kickoff = adjacent.getByTestId("calendar-event");
  await kickoff.hover();
  await expect.poll(() => kickoff.evaluate((el) => {
    const color = getComputedStyle(el).backgroundColor;
    return color !== "rgba(0, 0, 0, 0)" && color !== getComputedStyle(el.parentElement!).backgroundColor;
  })).toBe(true);
  await page.getByTestId("calendar-view-week").click();
  const ask = page.getByRole("button", { name: "Ask your calendar" });
  const query = page.getByTestId("palette-input");
  const reminder = async () => (await rpc.invoke("app.bootstrap", {}, dev)).settings.calendarDefaults.reminder;
  await ask.click();
  await query.fill("Start my week on Monday");
  await expect(page.getByTestId("calendar-default-command")).toContainText("Monday");
  await query.press("Enter");
  await expect(grid.getByTestId("calendar-range")).toContainText("Oct 19");
  await page.getByTestId("snack-action").click();
  await expect(grid.getByTestId("calendar-range")).toContainText("Oct 18");
  await ask.click();
  await query.fill("always set reminders 10 min before my events");
  const command = page.getByTestId("calendar-default-command");
  await expect(command).toContainText("10 minutes before");
  await expect(page.getByTestId("calendar-history")).toBeVisible();
  await shot(page, "reminder-command");
  expect(await reminder()).toBeNull();
  await query.press("Enter");
  await expect.poll(reminder).toBe(10);
  await page.getByTestId("snack-action").click();
  await expect.poll(reminder).toBeNull();
  await ask.click();
  await query.fill("always remind me 10 minutes before my events");
  await command.click();
  await expect.poll(reminder).toBe(10);
  await page.getByTestId("calendar-new").click();
  await expect(page.getByTestId("calendar-section-reminders")).toContainText("10 minutes before");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
  await page.keyboard.press("Meta+,");
  await page.getByTestId("tab-calendar").click();
  const defaults = page.getByTestId("calendar-defaults");
  await defaults.getByRole("button", { name: /Calendar defaults/ }).click();
  const alert = defaults.getByRole("combobox", { name: "Reminders" });
  for (const minutes of [15, 10]) {
    await alert.click();
    const label = minutes + " minutes before";
    await page.getByRole("option", { name: label }).click();
    await expect(alert).toContainText(label);
    await expect.poll(reminder).toBe(minutes);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
  await page.keyboard.press("z");
  await expect(page.getByTestId("snack-message")).toContainText("reminder has changed");
  expect(await reminder()).toBe(10);
});
