import AxeBuilder from "@axe-core/playwright";
import { bytesBase64 } from "@terno/core";
import { expect, test } from "./fixtures";

for (const scheme of ["light", "dark"] as const) test(`Sent recovery remains discoverable after reload (${scheme})`, async ({ app: page, server }) => {
  const ctx = { clientId: "sent-copy-ui", origin: "dev" as const };
  const store = server.backend.store;
  const account = (await store.accounts.list()).find((a) => a.kind === "imap")!;
  const config = (await store.accounts.config<Record<string, unknown>>(account.id))!;
  await store.accounts.setProviderConfig(account.id, { ...config, appendToSent: true });
  const queued = await store.compose.queueSend({ accountId: account.id, to: [{ name: "", email: "recipient@example.test" }], cc: [], bcc: [], subject: "Synthetic UI receipt", bodyText: "Synthetic", recordReply: false, now: Date.now() });
  expect((await store.ops.claimReady(Date.now(), 100)).some((op) => op.id === queued.opId)).toBe(true);
  // The protocol suite supplies real SMTP/APPEND evidence; this fixture exercises its durable renderer projection.
  await store.sendCopies.startWire(queued.opId, 1);
  await store.sendCopies.appendWire(queued.opId, 0, bytesBase64(new Uint8Array([65])));
  await store.sendCopies.sealWire(queued.opId);
  await store.sendCopies.accepted(queued.opId, null);
  await store.sendCopies.record(queued.opId, "rejected", { mailbox: "Sent" });
  await store.ops.complete(queued.opId, { warning: "Synthetic copy warning" }, Date.now());
  await server.backend.server.invoke("settings.update", { theme: scheme }, ctx);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-accounts").click();
  const editor = page.locator(`[data-testid=settings-account][data-account-id="${account.id}"]`);
  await page.getByTestId("settings-find").fill(`${account.displayName} sent-copy recovery`);
  await page.locator('[data-setting-id="account.sentCopies"]').first().click();
  const recovery = editor.getByTestId("sent-copy-recovery");
  await expect(recovery.getByTestId("sent-copy-row")).toHaveCount(1);
  await expect(recovery).toContainText("Copy missing");
  await expect(recovery.getByRole("button", { name: "Check and repair" })).toBeEnabled();
  await expect(recovery.getByRole("button", { name: "Check and repair" })).toBeFocused();
  expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=settings-dialog]").analyze()).violations).toEqual([]);
  await recovery.scrollIntoViewIfNeeded();
  await recovery.getByRole("button", { name: "Clear recovery data" }).focus();
  await page.keyboard.press("Enter");
  await expect(recovery.getByTestId("sent-copy-row")).toHaveCount(0);
  expect((await store.ops.get(queued.opId))?.state).toBe("succeeded");
  expect(await store.sendCopies.get(queued.opId)).toBeNull();
});

// plan 139: the copy is the language's and contrast the theme's
for (const [language, scheme] of [["en", "light"], ["es", "dark"]] as const) test(`clear saved copy after uncertain completion (${language}, ${scheme})`, async ({ app: page, server }) => {
  await page.route("**/*", (route) => { const url = new URL(route.request().url()); return url.hostname === "127.0.0.1" || url.hostname === "localhost" ? route.continue() : route.abort(); });
  const store = server.backend.store, account = (await store.accounts.list()).find((a) => a.kind === "imap")!;
  const config = (await store.accounts.config<Record<string, unknown>>(account.id))!;
  await store.accounts.setProviderConfig(account.id, { ...config, appendToSent: true });
  const { opId } = await store.compose.queueSend({ accountId: account.id, to: [{ name: "", email: "recipient@example.test" }], cc: [], bcc: [], subject: "Synthetic", bodyText: "Exact", recordReply: false, now: Date.now() });
  await store.ops.claimReady(Date.now(), 100); await store.sendCopies.startWire(opId, 1); await store.sendCopies.appendWire(opId, 0, "YQ=="); await store.sendCopies.sealWire(opId);
  await store.sendCopies.accepted(opId, null); await store.sendCopies.record(opId, "saved"); await store.ops.markUnknown(opId, "Synthetic local completion failure", Date.now());
  await server.backend.server.invoke("settings.update", { theme: scheme, language, senderIcons: false }, { clientId: "copy-clear-ui", origin: "dev" });
  await page.addInitScript((value) => localStorage.setItem("terno:language", value), language);
  await page.reload(); await page.locator("[data-ready]").waitFor(); await page.getByTestId("open-settings").click(); await page.getByTestId("tab-accounts").click();
  const editor = page.locator(`[data-testid=settings-account][data-account-id="${account.id}"]`); await editor.getByTestId("account-toggle").click();
  const recovery = editor.getByTestId("sent-copy-recovery"), clear = recovery.getByRole("button", { name: language === "en" ? "Clear recovery data" : "Borrar datos de recuperación" });
  await expect(recovery.getByTestId("sent-copy-row")).toHaveCount(1); await expect(clear).toBeEnabled();
  expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=settings-dialog]").analyze()).violations).toEqual([]);
  await recovery.scrollIntoViewIfNeeded();
  await clear.focus(); await page.keyboard.press("Enter"); await expect(recovery.getByTestId("sent-copy-row")).toHaveCount(0);
  expect((await store.ops.get(opId))?.state).toBe("unknown"); expect((await store.ops.sendSubmission(opId))?.accepted).toBe(true);
});
