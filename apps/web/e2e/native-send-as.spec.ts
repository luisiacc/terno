import { nativeRef } from "@terno/core";
import { join } from "node:path";
import { addRecipients, axeBothModes, expect, focusList, freshStart, scenario, test } from "./fixtures";

test.use({ backendOptions: { smtpCapture: true } });

test("native Send As confirms a test code and delivers from a Gmail mailbox over independent SMTP", async ({ app: page, server }) => {
  const { store } = server.backend;
  const [account] = await store.accounts.list();
  expect(account!.kind).toBe("gmail");
  const email = "team@example.test";
  const alias = "desk@example.test";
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
    await page.locator("#sending-host").fill("other.example.test");
    await expect(page.locator("#sending-pass")).toHaveValue("");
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
    const picker = page.locator("#sending-provider");
    await picker.click();
    await page.getByRole("option", { name: "Cloudflare Email Sending" }).click();
    await expect(page.locator("#sending-host, #sending-user")).toHaveCount(0);
    await expect(page.locator("#sending-pass")).toHaveValue("");
    await expect(page.getByText(/Email Routing alone/)).toBeVisible();
    await shots("cloudflare");
    await page.locator("#sending-pass").fill("synthetic-token");
    await picker.click();
    await page.getByRole("option", { name: "SMTP2GO" }).click();
    await expect(page.locator("#sending-pass")).toHaveValue("");
    await page.locator("#sending-user").fill("team");
    await page.locator("#sending-pass").fill("synthetic-password");
    await shots("smtp2go");
    await page.getByRole("button", { name: "Send test code" }).click();
    await expect(page.locator("#sending-code")).toBeVisible();
    const code = /code is ([A-F0-9]{8})/.exec(server.smtp[1]!.raw)?.[1];
    expect(code).toBeTruthy();
    await page.locator("#sending-code").fill(code!);
    await page.getByRole("button", { name: "Confirm address" }).click();
    await expect(page.getByTestId("smtp-setup")).toHaveCount(0);
  });
  await scenario("verify an alias without re-entering SMTP credentials", async () => {
    await page.getByTestId("smtp-add-alias").first().click();
    const picker = page.locator("#sending-provider");
    await expect(picker).toContainText("SMTP2GO · " + email);
    await expect(page.locator("#sending-host, #sending-user, #sending-pass")).toHaveCount(0);
    await page.locator("#sending-address").fill(alias);
    await page.locator("#sending-name").fill("Desk");
    await shots("alias");
    await picker.click();
    await shots("picker");
    await page.keyboard.press("Escape");
    await axeBothModes(page, '[data-testid="smtp-setup"]');
    await page.getByRole("button", { name: "Send test code" }).click();
    await expect(page.locator("#sending-code")).toBeVisible();
    expect(server.smtp[2]).toMatchObject({ from: alias, rcpt: [alias] });
    await page.locator("#sending-code").fill(/code is ([A-F0-9]{8})/.exec(server.smtp[2]!.raw)![1]!);
    await page.getByRole("button", { name: "Confirm address" }).click();
    await expect(page.getByTestId("smtp-setup")).toHaveCount(0);
    await expect(page.getByTestId("smtp-add-alias")).toHaveCount(1);
    const sender = page.getByTestId("account-default-sender").first();
    await sender.click();
    await page.getByRole("option", { name: /desk@example.test/ }).click();
    await expect(sender).toContainText(alias);
    const remove = page.getByRole("button", { name: "Remove " + email + "?" });
    await page.getByRole("button", { name: "Remove " + alias + "?" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shots("settings");
    await remove.click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Your other addresses" }).last();
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(remove).toHaveCount(0);
    await expect(sender).toContainText(alias);
    await page.keyboard.press("Escape");
  });
  await scenario("send with the new default", async () => {
    await focusList(page);
    await page.keyboard.press("c");
    await expect(page.getByTestId("compose-from")).toContainText(alias);
    await addRecipients(page, "compose-to", "reader@example.test");
    await page.getByTestId("compose-subject").fill("Team news");
    await page.getByTestId("compose-body").fill("Welcome!");
    await shots("compose");
    await page.getByTestId("compose-send").click();
    await expect.poll(() => server.smtp.length).toBe(4);
    expect(server.smtp[3]).toMatchObject({ from: alias, rcpt: ["reader@example.test"] });
    expect(server.smtp[3]!.raw).toContain("From: Desk <desk@example.test>");
    expect(server.smtp[3]!.raw).not.toContain("smtp:");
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
    expect(server.smtp).toHaveLength(4);
  });
});
