import { nativeRef } from "@terno/core";
import { join } from "node:path";
import { addRecipients, axeBothModes, expect, focusList, freshStart, scenario, test } from "./fixtures";

test.use({ backendOptions: { smtpCapture: true } });

test("native Send As confirms a test code and delivers from a Gmail mailbox over independent SMTP", async ({ app: page, server }) => {
  const { store } = server.backend;
  const [account] = await store.accounts.list();
  expect(account!.kind).toBe("gmail");
  const email = "team@example.test";
  const shots = async (name: string) => {
    const dir = process.env.NATIVE_SEND_SHOTS;
    if (dir) for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(dir, name + "-" + colorScheme + ".png") });
    }
  };
  await freshStart(page);
  await scenario("confirm a new sending address", async () => {
    await page.keyboard.press("ControlOrMeta+Comma");
    await page.getByTestId("tab-accounts").click();
    await page.getByTestId("account-toggle").first().click();
    await page.getByTestId("smtp-add").first().click();
    await page.locator("#sending-address").fill(email);
    await page.locator("#sending-name").fill("Team");
    await page.locator("#sending-host").fill("smtp.example.test");
    await page.locator("#sending-pass").fill("synthetic-password");
    await shots("setup");
    await axeBothModes(page, '[data-testid="smtp-setup"]');
    await page.getByRole("button", { name: "Send test code" }).click();
    await expect(page.locator("#sending-code")).toBeVisible();
    await shots("code");
    expect(server.smtp).toHaveLength(1);
    expect(server.smtp[0]).toMatchObject({ from: email, rcpt: [email] });
    await page.getByRole("button", { name: "Edit details" }).click();
    await expect(page.locator("#sending-host")).toHaveValue("smtp.example.test");
    await expect(page.locator("#sending-pass")).toHaveValue("");
    await page.locator("#sending-pass").fill("synthetic-password");
    await page.getByRole("button", { name: "Send test code" }).click();
    await expect(page.locator("#sending-code")).toBeVisible();
    const code = /code is ([A-F0-9]{8})/.exec(server.smtp[1]!.raw)?.[1];
    expect(code).toBeTruthy();
    await page.locator("#sending-code").fill(code!);
    await page.getByRole("button", { name: "Confirm address" }).click();
    await expect(page.getByTestId("smtp-setup")).toHaveCount(0);
    const sender = page.getByTestId("account-default-sender").first();
    await sender.click();
    await page.getByRole("option", { name: /team@example.test/ }).click();
    await expect(sender).toContainText(email);
    await shots("settings");
    await page.keyboard.press("Escape");
  });
  await scenario("send with the new default", async () => {
    await focusList(page);
    await page.keyboard.press("c");
    await expect(page.getByTestId("compose-from")).toContainText(email);
    await addRecipients(page, "compose-to", "reader@example.test");
    await page.getByTestId("compose-subject").fill("Team news");
    await page.getByTestId("compose-body").fill("Welcome!");
    await shots("compose");
    await page.getByTestId("compose-send").click();
    await expect.poll(() => server.smtp.length).toBe(3);
    expect(server.smtp[2]).toMatchObject({ from: email, rcpt: ["reader@example.test"] });
    expect(server.smtp[2]!.raw).toContain("From: Team <team@example.test>");
    expect(server.smtp[2]!.raw).not.toContain("smtp:");
  });
  await scenario("resolve an uncertain submission without sending again", async () => {
    const accountId = account!.id;
    const sender = (await store.accounts.get(accountId))!.nativeSenders![0]!;
    const { opId } = await store.compose.queueSend({
      accountId, sendAs: nativeRef(sender), to: [{ name: "", email: "reader@example.test" }], cc: [], bcc: [],
      subject: "Missing reply", bodyText: "Example", recordReply: false, now: Date.now(),
    });
    expect((await store.ops.claimReady(Date.now(), 100)).some((op) => op.id === opId)).toBe(true);
    await store.ops.markUnknown(opId, "connection closed", Date.now());
    await page.keyboard.press("ControlOrMeta+Comma");
    await page.getByTestId("tab-accounts").click();
    const add = page.getByTestId("smtp-add").first();
    if (!await add.isVisible()) await page.getByTestId("account-toggle").first().click();
    const row = page.getByTestId("recipient-receipt-row").filter({ hasText: "Check with the sending provider" });
    await expect(row).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await shots("recovery");
    await row.getByRole("button", { name: "Discard local copy" }).click();
    await page.getByRole("dialog").filter({ hasText: "It can’t recall" }).last().getByRole("button", { name: "Cancel", exact: true }).click();
    await row.getByRole("button", { name: "Mark as sent" }).click();
    await expect(row).toHaveCount(0);
    expect((await store.ops.get(opId))?.state).toBe("succeeded");
    expect(server.smtp).toHaveLength(3);
  });
});
