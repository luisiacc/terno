/**
 * Plan 78 in the web build: local mode (the default) offers Send for a
 * problem, nothing leaves until the user clicks it, and what leaves is the
 * report "What gets sent" showed, to the build's DSN only. The DSN points at
 * reports.invalid, routed here: the test sees every request the page makes.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";

const DEMO = "/?demo=200";
const INGEST = "https://reports.invalid/api/7/envelope/";

async function boot(page: Page) {
  await page.goto(DEMO);
  await page.getByTestId("thread-row").first().waitFor({ timeout: 60_000 });
}

/** A tab that died without a goodbye: the next start reports it. */
async function deadTab(page: Page) {
  await page.evaluate(() =>
    localStorage.setItem("terno:diag:tab:dead-tab", JSON.stringify({ session: "deadbeefdeadbeefdeadbeefdeadbeef", version: "0.1.0", build: "0.1.0+test", crumbs: [{ ts: Date.now() - 5000, cat: "nav", code: "nav.thread", level: "info", fields: { threadId: 7 } }] })),
  );
  await page.reload();
  await page.getByTestId("thread-row").first().waitFor({ timeout: 60_000 });
}

function ingest(page: Page, status: () => number, headers: () => Record<string, string> = () => ({})) {
  const sent: Request[] = [];
  const elsewhere: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("reports.invalid") && !r.url().startsWith(INGEST)) elsewhere.push(r.url());
  });
  void page.route("https://reports.invalid/**", async (route) => {
    sent.push(route.request());
    await route.fulfill({ status: status(), body: "{}", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "x-sentry-rate-limits, retry-after", "content-type": "application/json", ...headers() } });
  });
  return { sent, elsewhere };
}

test("local mode offers Send; nothing leaves before the click, and what leaves is the preview", async ({ page }) => {
  const net = ingest(page, () => 200);
  await boot(page);
  // a new install starts in local mode
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-about").click();
  await page.keyboard.press("Escape");
  await deadTab(page);
  const row = page.getByTestId("report-row");
  await expect(row).toHaveAttribute("data-offer", "ask");
  await expect(page.getByTestId("report-send")).toHaveText("Send");
  await expect(page.getByTestId("report-export")).toHaveCount(0);
  expect(net.sent).toHaveLength(0);

  await page.getByTestId("report-preview").click();
  await expect(page.getByTestId("report-preview-dialog")).toContainText("reports.invalid");
  const shown = JSON.parse((await page.getByTestId("report-preview-json").textContent()) ?? "{}");
  await page.getByTestId("report-preview-close").click();
  expect(net.sent).toHaveLength(0);

  await page.getByTestId("report-send").click();
  await expect(page.getByTestId("snack-message")).toHaveText("Report sent. Thank you.");
  await expect(row).toHaveCount(0);
  expect(net.sent).toHaveLength(1);
  const req = net.sent[0]!;
  expect(req.method()).toBe("POST");
  expect(req.url()).toMatch(new RegExp(`^${INGEST.replace(/[.?/]/g, "\\$&")}\\?sentry_version=7&sentry_key=testkey&sentry_client=terno%2F`));
  // a simple request: no cookie, no referrer
  const headers = await req.allHeaders();
  expect(headers.cookie).toBeUndefined();
  expect(headers.referer).toBeUndefined();
  const lines = (req.postData() ?? "").trim().split("\n");
  expect(JSON.parse(lines[1]!)).toMatchObject({ type: "event" });
  expect(JSON.parse(lines[2]!)).toEqual(shown);
  expect(net.elsewhere).toEqual([]);

  // sent for good: a reload neither shows it nor sends it again
  await page.reload();
  await page.getByTestId("thread-row").first().waitFor({ timeout: 60_000 });
  await expect(page.getByTestId("report-row")).toHaveCount(0);
  expect(net.sent).toHaveLength(1);
});

test("a report that couldn't go stays, with Send to try again", async ({ page }) => {
  let status = 503;
  const net = ingest(page, () => status);
  await boot(page);
  await deadTab(page);
  await page.getByTestId("report-send").click();
  await expect(page.getByTestId("snack-message")).toHaveText("The report couldn’t be sent. It’s still saved on this computer.");
  await expect(page.getByTestId("report-row")).toHaveAttribute("data-offer", "ask");
  status = 200;
  await page.getByTestId("report-send").click();
  await expect(page.getByTestId("report-row")).toHaveCount(0);
  expect(net.sent).toHaveLength(2);
});

test("Settings: the choice is open in local mode; Never keeps reports here", async ({ page }) => {
  const net = ingest(page, () => 200);
  await boot(page);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-about").click();
  await page.getByTestId("diagnostics-section").scrollIntoViewIfNeeded();
  const select = page.getByTestId("error-reports-select");
  await expect(select).toBeEnabled();
  await expect(page.getByTestId("error-reports-row")).toContainText("Terno asks before sending each one.");
  await select.click();
  await page.getByTestId("error-reports-never").click();
  await expect(page.getByTestId("error-reports-row")).toContainText("Never sent.");
  await page.keyboard.press("Escape");
  await deadTab(page);
  await expect(page.getByTestId("report-row")).toHaveAttribute("data-offer", "local");
  await expect(page.getByTestId("report-export")).toBeVisible();
  expect(net.sent).toHaveLength(0);
});

test("Always: an ordinary error that couldn't go keeps a row with Send (review finding 2)", async ({ page }) => {
  let status = 503;
  const net = ingest(page, () => status);
  await boot(page);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-about").click();
  await page.getByTestId("diagnostics-section").scrollIntoViewIfNeeded();
  await page.getByTestId("error-reports-select").click();
  await page.getByTestId("error-reports-always").click();
  await expect(page.getByTestId("error-reports-row")).toContainText("Sent automatically");
  await page.keyboard.press("Escape");
  await page.getByTestId("thread-row").first().dispatchEvent("mousedown");
  await page.evaluate(() => (window as unknown as { __terno: { throwIn(a: string): void } }).__terno.throwIn("reader"));
  await expect(page.getByTestId("reader-boundary")).toBeVisible();
  // sent automatically, refused by the ingest: the row says so and offers Send
  await expect.poll(() => net.sent.length).toBe(1);
  const row = page.getByTestId("report-row");
  await expect(row).toHaveAttribute("data-offer", "retry");
  await expect(row).toContainText("The report couldn’t be sent yet.");
  status = 200;
  await page.getByTestId("report-send").click();
  await expect(page.getByTestId("snack-message")).toHaveText("Report sent. Thank you.");
  await expect(row).toHaveCount(0);
  expect(net.sent).toHaveLength(2);
});

// plan 332: About's feedback, sent through the page's pipe as Sentry's User Feedback
test("feedback: ⌘K lands on the message; a problem goes as one feedback item, only on Send; a failure keeps every word", async ({ page }) => {
  let status = 200;
  const net = ingest(page, () => status);
  await boot(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("palette-input").fill("send feedback");
  await page.getByTestId("palette-feedback").click();
  const message = page.getByTestId("feedback-message");
  await expect(message).toBeFocused();
  const shots = process.env.TERNO_SHOTS;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect((await new AxeBuilder({ page }).include('[data-testid="feedback-group"]').analyze()).violations).toEqual([]);
    if (shots) await page.getByTestId("about-tab").screenshot({ path: `${shots}/about-feedback-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });

  await page.getByTestId("feedback-kind-problem").click();
  await message.fill("Search froze after I pasted a long query");
  await page.getByTestId("feedback-email").fill("me@example");
  await page.getByTestId("feedback-send").click();
  await expect(page.getByTestId("feedback-email-error")).toBeVisible();
  await expect(page.getByTestId("feedback-email")).toBeFocused();
  expect(net.sent).toHaveLength(0);
  await page.getByTestId("feedback-email").fill("me@example.com");
  if (shots) for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.getByTestId("feedback-group").screenshot({ path: `${shots}/feedback-filled-${scheme}.png` });
  }

  // the ingest refuses: the words stay, the error says what to do
  status = 503;
  await message.focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("feedback-error")).toHaveText("Couldn’t send your feedback. Check your connection and try again.");
  await expect(message).toHaveValue("Search froze after I pasted a long query");
  expect(net.sent).toHaveLength(1);

  status = 200;
  await page.getByTestId("feedback-send").click();
  const thanks = page.getByTestId("feedback-sent");
  await expect(thanks).toContainText("We’ll write to me@example.com if we have questions.");
  await expect(thanks.getByRole("status")).toBeFocused();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect((await new AxeBuilder({ page }).include('[data-testid="feedback-group"]').analyze()).violations).toEqual([]);
    if (shots) await page.getByTestId("feedback-group").screenshot({ path: `${shots}/feedback-sent-${scheme}.png` });
  }
  expect(net.sent).toHaveLength(2);
  const req = net.sent[1]!;
  expect(req.url()).toMatch(/^https:\/\/reports\.invalid\/api\/7\/envelope\/\?sentry_version=7&sentry_key=testkey&/);
  const [header, item, payload] = (req.postData() ?? "").trim().split("\n").map((l) => JSON.parse(l));
  expect(item).toMatchObject({ type: "feedback" });
  expect(header.event_id).toBe(payload.event_id);
  expect(payload.tags).toMatchObject({ type: "problem" });
  expect(payload.contexts.feedback).toEqual({ message: "Search froze after I pasted a long query", contact_email: "me@example.com", source: "settings" });
  // nothing that ties it to this copy's error reports
  expect(payload.user).toBeUndefined();
  expect(payload.breadcrumbs).toBeUndefined();
  expect(net.elsewhere).toEqual([]);

  // Send More: an empty message, the address kept, the field focused
  await page.getByTestId("feedback-more").click();
  await expect(message).toBeFocused();
  await expect(message).toHaveValue("");
  await expect(page.getByTestId("feedback-email")).toHaveValue("me@example.com");
});
