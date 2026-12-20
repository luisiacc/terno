import { contrast } from "@terno/core/color";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { publications } from "../../booking/publications.mjs";
import { guestServer } from "../../booking/server.mjs";

const slot = (start) => ({ startMs: Date.parse(start), endMs: Date.parse(start) + 30 * 60000 });
const times = ["17:30", "16:00", "16:45"].map((time) => slot("2026-12-22T" + time + ":00Z"));
async function visit(page, slots = times) {
  let now = slots[0].startMs - 86400000;
  await page.clock.setFixedTime(now);
  const store = publications(":memory:", () => now);
  const server = guestServer(store);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  page.once("close", () => { server.close(); store.close(); });
  const offer = store.publish({ kind: "slots", slots, zone: "Europe/London" }, now + 5 * 86400000);
  await page.goto("http://127.0.0.1:" + server.address().port + "/#" + offer.id);
  return { offer, store, advance: (time) => { now = time; return page.clock.setFixedTime(time); } };
}
async function check(page, name) {
  await expect(page.locator("h1")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.BOOKING_SHOTS) await page.screenshot({ path: process.env.BOOKING_SHOTS + "/" + name + ".png", fullPage: true });
  const scan = await new AxeBuilder({ page }).setLegacyMode().withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations).toEqual([]);
}

test.use({ timezoneId: "America/Costa_Rica" });
test("guest can review a change, keep the reservation or deliberately release it", async ({ page, context }) => {
  const { offer, store } = await visit(page);
  const button = (name) => page.getByRole("button", { name });
  await expect(button(/^Request /).first()).toContainText("10:00");
  await check(page, "choose");
  await page.getByRole("textbox").fill("guest@example");
  await button(/^Request /).first().click();
  await expect(page.getByRole("textbox")).toBeFocused();
  await page.getByRole("textbox").fill("guest@example.org");
  await button(/^Request /).first().click();
  await button("Request booking").click();
  await expect(page.getByText("Awaiting confirmation")).toBeVisible();
  await check(page, "booking");
  await page.emulateMedia({ colorScheme: "dark" });
  await check(page, "dark");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await button("Copy private link").click();
  await expect(page.getByText(/Private link copied/)).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toBe(page.url());
  const [row] = store.requests(offer.id);
  const next = button(/^Move to .*10:45/);
  await next.click();
  await expect(page.getByRole("dialog")).toContainText("organizer must confirm");
  await page.keyboard.press("Escape");
  await expect(next).toBeFocused();
  await next.press("Enter");
  store.decide(offer.id, row.request, row.version, true);
  await button("Request new time").click();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("updated times");
  await expect(page.locator("h1")).toContainText("10:00");
  await page.reload();
  await next.click();
  await check(page, "move");
  await button("Request new time").click();
  await expect(page.getByText("Awaiting confirmation")).toBeVisible();
  await page.goto("about:blank");
  await page.goto(url);
  await expect(page.locator("h1")).toContainText("10:45");
  await button("Cancel booking").click();
  await button("Keep booking").click();
  expect(store.requests(offer.id)).toHaveLength(1);
  await button("Cancel booking").click();
  await page.getByRole("dialog").getByText("Cancel booking", { exact: true }).click();
  await expect(page.getByText("Booking cancelled")).toBeVisible();
  await expect(button(/^Request /)).toHaveCount(3);
  expect(store.requests(offer.id)).toHaveLength(0);
});

test("refreshes contested openings without losing email, and clears stale actions after a saved request", async ({ page }) => {
  const { store, offer } = await visit(page);
  const email = page.getByRole("textbox");
  await email.fill("one@example.org");
  await page.getByRole("button", { name: /^Request / }).first().click();
  store.visitor({ ...offer, startMs: times[1].startMs, action: "request", contact: "two@example.org" });
  await page.getByText("Request booking", { exact: true }).click();
  await expect(page.getByRole("button", { name: /^Request / })).toHaveCount(2);
  await expect(email).toHaveValue("one@example.org");
  await page.route("**/guest", (route) => route.request().postDataJSON().action === "view" ? route.abort() : route.continue());
  await page.getByRole("button", { name: /^Request / }).first().click();
  await page.getByText("Request booking", { exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Change saved");
  await expect(page.getByRole("button")).toHaveCount(0);
});

test.describe("mobile", () => {
  test.use({ locale: "es-CR", viewport: { width: 320, height: 640 } });
  test("a guest can still cancel the only opening", async ({ page }) => {
    const { offer } = await visit(page, [times[0]]);
    await page.getByRole("textbox").fill("guest@example.org");
    await page.getByRole("button", { name: /^Solicitar / }).click();
    await page.getByText("Solicitar cita", { exact: true }).click();
    await expect(page.getByText("No hay otros horarios disponibles.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancelar cita" })).toBeVisible();
    await check(page, "mobile");
    await page.goto(page.url().split("#")[0] + "#" + offer.id);
    await expect(page.getByText(/No hay horarios disponibles/)).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
  });
});

test.describe("clock changes", () => {
  test.use({ timezoneId: "America/New_York" });
  test("distinguishes repeated hours and labels the end day of an overnight slot", async ({ page }) => {
    await visit(page, ["05:15", "06:15", "03:45"].map((time) => slot("2026-11-01T" + time + ":00Z")));
    const buttons = page.getByRole("button", { name: /^Request / });
    await expect(buttons.first()).toContainText("November 1");
    await expect(buttons.nth(1)).toContainText("GMT-4");
    await expect(buttons.nth(2)).toContainText("GMT-5");
    await expect(page.getByRole("heading", { level: 3 })).toHaveCount(2);
  });
});

test("a lost receipt does not invite a second reservation", async ({ page }) => {
  const { store, offer } = await visit(page);
  await page.route("**/guest", async (route) => {
    if (route.request().postDataJSON().action !== "request") return route.continue();
    await route.fetch();
    await route.abort();
  });
  await page.getByRole("textbox").fill("guest@example.org");
  await page.getByRole("button").first().click();
  await page.getByText("Request booking", { exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("contact the organizer");
  await expect(page.getByRole("button")).toHaveCount(0);
  expect(store.requests(offer.id)).toHaveLength(1);
});

test.describe("midnight rollback", () => {
  test.use({ timezoneId: "America/Santiago" });
  test("different offsets stay visible in the review", async ({ page }) => {
    await visit(page, ["02:15", "03:15"].map((time) => slot("2026-04-05T" + time + ":00Z")));
    await page.getByRole("textbox").fill("guest@example.org");
    for (const offset of ["GMT-3", "GMT-4"]) {
      const choice = page.getByRole("button", { name: new RegExp(offset) });
      await expect(choice).toBeVisible();
      await choice.click();
      await expect(page.getByRole("dialog")).toContainText(offset);
      await page.keyboard.press("Escape");
    }
  });
});

test("guests can save the link without scrolling past a full offer", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await visit(page, Array.from({ length: 64 }, (_, i) => {
    const startMs = times[1].startMs + i * 3600000;
    return { startMs, endMs: startMs + 1800000 };
  }));
  await page.getByRole("textbox").fill("guest@example.org");
  await page.getByRole("button").first().click();
  await page.getByText("Request booking", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Copy private link" })).toBeInViewport();
  await expect(page.getByRole("button", { name: /^Move to / })).toHaveCount(63);
});

for (const open of [true, false]) {
  test("a meeting starts " + (open ? "during review" : "before review"), async ({ page }) => {
    const { store, offer, advance } = await visit(page);
    await page.getByRole("textbox").fill("guest@example.org");
    await page.getByRole("button").first().click();
    await page.getByText("Request booking", { exact: true }).click();
    await expect(page.getByText("Awaiting confirmation")).toBeVisible();
    const [row] = store.requests(offer.id);
    store.decide(offer.id, row.request, row.version, true);
    await page.reload();
    await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
    const move = page.getByRole("button", { name: /^Move to / }).first();
    const actions = [];
    page.on("request", (request) => {
      if (request.method() === "POST") actions.push(request.postDataJSON().action);
    });
    if (open) await move.click();
    await advance(row.starts + 1000);
    if (open) await page.getByText("Request new time", { exact: true }).click();
    else await move.click();
    await expect(page.getByText("This booking has already started.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel booking" })).toBeVisible();
    expect(actions).not.toContain("request");
  });
}

test("email outline has sufficient contrast in both schemes", async ({ page }) => {
  await visit(page);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    const [edge, fill] = await page.getByRole("textbox").evaluate((field) => {
      const style = getComputedStyle(field);
      return [style.borderTopColor, style.backgroundColor].map((color) => {
        const [r, g, b] = color.match(/\d+/g).map((value) => Number(value) / 255);
        return { r, g, b, alpha: 1 };
      });
    });
    expect(contrast(edge, fill)).toBeGreaterThanOrEqual(3);
  }
});
