import { expect, imapForm, test } from "./fixtures";
import { startOllamaStub } from "./ollama-stub";
import type { Page } from "@playwright/test";

async function addImap(page: Page, email: string) {
  await imapForm(page);
  await page.getByTestId("imap-email").fill(email);
  await page.getByTestId("imap-password").fill("app-password");
  await page.getByTestId("imap-submit").click();
  await expect(page.getByTestId("add-account-dialog")).toHaveCount(0);
}

test.describe("owner identity", () => {
  test.use({ backendOptions: { ownerClaims: true } });

  test("the first connected mailbox becomes the Terno account, and stays it after that mailbox is removed", async ({ app: page, server }) => {
    await page.getByTestId("open-settings").click();
    // plan 297: the Terno account is under My Account
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("owner-card")).toHaveText(/Your Terno account will be the first email address you connect/);
    await page.getByTestId("tab-accounts").click();
    await page.getByRole("button", { name: "Add account" }).click();
    // nothing to sign in to or bill yet, so adding an account promises neither
    await expect(page.getByTestId("add-account-dialog")).toBeVisible();
    await expect(page.getByTestId("owner-first-copy")).toHaveCount(0);
    await addImap(page, "luis@fastmail.com");

    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    const card = page.getByTestId("owner-card");
    await expect(page.getByTestId("owner-email")).toHaveText("luis@fastmail.com");
    await expect(card).toContainText("Used to sign in and for billing.");
    await expect(card).toContainText(/Verified with IMAP · Oct 22, 2026/);

    // a second mailbox doesn't replace it
    await page.getByTestId("tab-accounts").click();
    await page.getByRole("button", { name: "Add account" }).click();
    await addImap(page, "work@acme.studio");

    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-accounts").click();
    const luis = page.locator("[data-testid=settings-account]").filter({ hasText: "luis@fastmail.com" });
    await luis.getByTestId("account-toggle").click();
    await page.getByTestId("account-remove").click();
    const confirm = page.getByTestId("account-remove-dialog");
    await expect(confirm).toContainText("Remove luis@fastmail.com?");
    await expect(confirm).toContainText("It stays your Terno account.");
    await page.getByTestId("account-remove-dialog-confirm").click();
    await expect(luis).toHaveCount(0);
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("owner-email")).toHaveText("luis@fastmail.com");
    await expect(card).toContainText("its mailbox is no longer connected");

    // change it to the other mailbox: the password must be typed again
    await page.getByTestId("change-owner-open").click();
    // a password typed for one mailbox is cleared when another is picked (it would go to that server)
    const pick = async (name: string | RegExp) => {
      await page.getByTestId("change-owner-account").click();
      await page.getByRole("option", { name }).first().click();
    };
    await pick("work@acme.studio");
    await page.getByTestId("change-owner-password").fill("password-typed-for-work");
    await pick(/^(?!work@acme\.studio).*@/);
    await page.getByTestId("change-owner-account").click();
    await page.getByRole("option", { name: "work@acme.studio" }).click();
    await expect(page.getByTestId("change-owner-account")).toContainText("work@acme.studio");
    await expect(page.getByTestId("change-owner-password")).toHaveValue("");
    await expect(page.getByTestId("change-owner-submit")).toBeDisabled();

    // while verifying, the target and password are locked
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const options = server.backend.options as { providers: typeof server.backend.options.providers };
    options.providers = { ...options.providers, verifyImap: () => gate };
    await page.getByTestId("change-owner-password").fill("app-password");
    await page.getByTestId("change-owner-submit").click();
    await expect(page.getByTestId("change-owner-account")).toBeDisabled();
    await expect(page.getByTestId("change-owner-password")).toBeDisabled();
    release();
    await expect(page.getByTestId("owner-email")).toHaveText("work@acme.studio");
  });
});

test.describe("first run", () => {
  test.use({ backendOptions: { empty: true, ownerClaims: true } });

  // plan 233: AI is off on a fresh install, even with a model running on this Mac; it is found only once chosen in Settings
  test("fresh install: no mode step, and the AI stays off with Ollama or LM Studio running; the setup ends by adding the first account", async ({ app: page, server }) => {
    const ollama = await startOllamaStub();
    try {
      // Ollama and LM Studio answering where Terno would look for them (the stub, never this machine's own)
      const ctx = { clientId: "setup", origin: "dev" as const };
      await server.backend.server.invoke("settings.update", { ai: { provider: "lmstudio", baseURL: `${ollama.url}/v1` } }, ctx);
      await server.backend.server.invoke("settings.update", { ai: { provider: "ollama", baseURL: `${ollama.url}/v1` } }, ctx);
      await server.backend.server.invoke("settings.update", { ai: { provider: "none" } }, ctx);
      await page.reload();
      const dialog = page.getByTestId("first-run");
      await expect(dialog).toContainText("Terno is one email app for all your accounts");
      await expect(dialog).not.toContainText("Local (recommended)");
      await page.getByTestId("first-run-continue").click();
      await page.getByTestId("first-run-continue").click();
      // nothing to sign in to or bill yet, so the account step promises neither
      await expect(dialog).toHaveAttribute("data-step", "account");
      await expect(dialog).not.toContainText("Terno account");
      await imapForm(dialog);
      await page.getByTestId("imap-email").fill("ana@icloud.com");
      await page.getByTestId("imap-password").fill("app-password");
      await page.getByTestId("imap-submit").click();
      await expect(dialog).toHaveCount(0);

      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-ai").click();
      await expect(page.getByTestId("ai-provider")).toHaveText("Off");
      // nothing asked either for its models: no probe until one is chosen
      expect(ollama.requests).toEqual([]);
      await page.getByTestId("tab-account").click();
      await expect(page.getByTestId("owner-email")).toHaveText("ana@icloud.com");

      // finished: it doesn't come back
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await expect(page.getByTestId("first-run")).toHaveCount(0);
    } finally {
      await ollama.close();
    }
  });
});
