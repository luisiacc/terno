/**
 * Plan 351: signatures. Made in Settings → Signatures with the composer's own
 * editor (bold, a picture), every account's default when it's the first;
 * chosen per account in Settings → Accounts; in a draft under the text,
 * picked from the Signature menu (none, another), edited for one message;
 * sent as made: the text part under "-- ", the HTML without it, the picture
 * an inline part.
 */
import AxeBuilder from "@axe-core/playwright";
import { parseRaw } from "@terno/mail";
import type { Page } from "@playwright/test";
import { expect, focusList, scenario, test, type CapturedMail } from "./fixtures";

test.use({ backendOptions: { smtpCapture: true } });

const dev = { clientId: "setup", origin: "dev" as const };
const sigBody = (page: Page) => page.getByTestId("compose-signature-body");
/** a 1×1 PNG */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function captured(server: { smtp: CapturedMail[] }, n = 1): Promise<CapturedMail> {
  await expect.poll(() => server.smtp.length, { timeout: 15_000 }).toBe(n);
  return server.smtp[n - 1]!;
}

test("made in Settings, every account's at first, chosen and edited in a draft, sent as made", async ({ app: page, server }) => {
  const { accounts } = await server.backend.server.invoke("app.bootstrap", {}, dev);

  await scenario("Settings → Signatures: a name, bold text and a picture, autosaved; the first is every account's", async () => {
    await page.keyboard.press("ControlOrMeta+Comma");
    await page.getByTestId("tab-signatures").click();
    await expect(page.getByTestId("signatures-empty")).toBeVisible();
    await page.getByTestId("settings-signature-new").click();
    await expect(page.getByTestId("signature-name")).toBeFocused();
    await page.keyboard.type("Work");
    await page.getByTestId("signature-body").click();
    await page.keyboard.type("Luis Cordero");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type("Acme");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.press("Enter");
    await page.getByTestId("signature-picture-input").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByTestId("signature-body").locator("img.rt-image")).toHaveCount(1);
    await expect(page.getByTestId("signature-status")).toHaveText("Saved");
    await expect(page.getByTestId("signature-first-default")).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      expect((await new AxeBuilder({ page }).include("[data-testid=signature-editor]").analyze()).violations).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByTestId("signature-done").click();
    const row = page.getByTestId("settings-signature");
    await expect(row).toContainText("Work");
    await expect(row.getByTestId("settings-signature-used")).toContainText("New messages and replies");
    const [stored] = (await server.backend.server.invoke("signatures.list", {}, dev)) as { id: string; html: string; text: string }[];
    expect(stored!.html).toMatch(/<b>Acme<\/b>/);
    expect(stored!.html).toMatch(/src="cid:terno-sig-[0-9a-f]{32}@terno"/);
    const boot = await server.backend.server.invoke("app.bootstrap", {}, dev);
    for (const a of boot.accounts) expect(a).toMatchObject({ signatureNew: stored!.id, signatureReply: stored!.id });
  });

  await scenario("Settings → Accounts: each account's two selects name it", async () => {
    await page.getByTestId("tab-accounts").click();
    await page.getByTestId("account-toggle").first().click();
    await expect(page.getByTestId("account-signature-new").first()).toHaveText(/Work/);
    await expect(page.getByTestId("account-signature-reply").first()).toHaveText(/Work/);
    await page.keyboard.press("Escape");
  });

  await scenario("a new message shows it under the text; the menu picks none and back; typing in it makes this message's own", async () => {
    await focusList(page);
    await page.keyboard.press("c");
    await page.getByTestId("compose-to").fill("ana@example.com");
    await page.getByTestId("compose-subject").fill("Con firma");
    await page.getByTestId("compose-body").click();
    await page.keyboard.type("Hola Ana.");
    await expect(sigBody(page)).toContainText("Luis Cordero");
    await expect(sigBody(page).locator("img.rt-image")).toHaveCount(1);
    await page.getByTestId("compose-signature-menu").click();
    await page.getByTestId("compose-signature-none").click();
    await expect(sigBody(page)).toHaveCount(0);
    await page.getByTestId("compose-signature-menu").click();
    await page.getByTestId("compose-signature-option").filter({ hasText: "Work" }).click();
    await expect(sigBody(page)).toContainText("Luis Cordero");
    // ↓ from the text's last line goes into the signature, at its start
    await page.getByTestId("compose-body").click();
    await page.keyboard.press("ArrowDown");
    await expect(sigBody(page)).toBeFocused();
    await page.keyboard.type("Saludos, ");
    await page.getByTestId("compose-signature-menu").click();
    await expect(page.getByTestId("compose-signature-saved")).toBeVisible();
    await page.keyboard.press("Escape");
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      expect((await new AxeBuilder({ page }).include("[data-testid=composer]").analyze()).violations).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: "light" });
  });

  await scenario("sent: the text part under \"-- \", the HTML as made without it, the picture an inline part", async () => {
    await page.getByTestId("compose-body").click();
    await page.keyboard.press("ControlOrMeta+Enter");
    const mail = await captured(server);
    const parsed = await parseRaw(mail.raw);
    const text = parsed.text!.replace(/\r\n/g, "\n");
    expect(text).toMatch(/^Hola Ana\.\n\n-- \nSaludos, Luis Cordero\nAcme/);
    expect(parsed.html).toMatch(/<b>Acme<\/b>/);
    expect(parsed.html).not.toMatch(/-- <br>/);
    const cid = /src="cid:(terno-sig-[0-9a-f]{32}@terno)"/.exec(parsed.html!)?.[1];
    expect(cid).toBeTruthy();
    expect(mail.raw).toContain(`Content-ID: <${cid}>`);
  });

  await scenario("the next draft shows the picture too (the last composer closing didn't let its URL go)", async () => {
    await focusList(page);
    await page.keyboard.press("c");
    const img = sigBody(page).locator("img.rt-image");
    await expect(img).toHaveCount(1);
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  });

  expect(accounts.length).toBeGreaterThan(0);
});
