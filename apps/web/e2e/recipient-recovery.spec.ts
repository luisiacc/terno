import AxeBuilder from "@axe-core/playwright";
import { bytesBase64, encodeText } from "@terno/core";
import { L } from "@terno/i18n";
import { expect, test } from "./fixtures";

// plan 139: the copy is the language's and contrast the theme's
for (const [language, theme] of [["en", "light"], ["es", "dark"]] as const) test(`recipient outcomes remain discoverable (${language}, ${theme})`, async ({ app: page, server }) => {
  await page.route("**/*", (route) => { const url = new URL(route.request().url()); return url.hostname === "127.0.0.1" || url.hostname === "localhost" ? route.continue() : route.abort(); });
  const ctx = { clientId: "recipient-ui", origin: "dev" as const }, store = server.backend.store;
  let recoveryCalls = 0, clearCalls = 0, releaseRecovery!: () => void;
  const gate = new Promise<void>((resolve) => { releaseRecovery = resolve; });
  server.backend.recoverRejectedRecipients = async () => { recoveryCalls++; await gate; return crypto.randomUUID(); };
  const originalClear = server.backend.forgetRecipientReceipt.bind(server.backend);
  server.backend.forgetRecipientReceipt = async (id) => { clearCalls++; return originalClear(id); };
  const account = (await store.accounts.list()).find((entry) => entry.kind === "imap")!;
  const config = (await store.accounts.config<Record<string, unknown>>(account.id))!;
  await store.accounts.setProviderConfig(account.id, { ...config, appendToSent: false });
  const queued = await store.compose.queueSend({ accountId: account.id, to: [{ name: "", email: "accepted@example.test" }, { name: "", email: "refused@example.test" }], cc: [], bcc: [{ name: "", email: "unknown@example.test" }], subject: "Synthetic recipient receipt", bodyText: "Synthetic", recordReply: false, now: Date.now() });
  expect((await store.ops.claimReady(Date.now(), 100)).some((op) => op.id === queued.opId)).toBe(true);
  await store.sendCopies.startWire(queued.opId, 1); await store.sendCopies.appendWire(queued.opId, 0, bytesBase64(new Uint8Array([65]))); await store.sendCopies.sealWire(queued.opId);
  const warning = encodeText(L("errors.smtp.notDeliveredTo", { recipients: "refused@example.test" }));
  await store.ops.complete(queued.opId, { warning, sendAccepted: { warning, outcomes: [{ email: "accepted@example.test", outcome: "accepted" }, { email: "refused@example.test", outcome: "rejected" }, { email: "unknown@example.test", outcome: "unknown" }] } }, Date.now());
  await server.backend.server.invoke("settings.update", { theme, language, senderIcons: false }, ctx);
  await page.addInitScript((value) => localStorage.setItem("terno:language", value), language);
  await page.reload(); await page.locator("[data-ready]").waitFor(); await page.getByTestId("open-settings").click(); await page.getByTestId("tab-accounts").click();
  const editor = page.locator(`[data-testid=settings-account][data-account-id="${account.id}"]`);
  await page.getByTestId("settings-find").fill(`${account.displayName} recipient outcomes`);
  await page.locator('[data-setting-id="account.recipientReceipts"]').first().click();
  const recovery = editor.getByTestId("recipient-recovery"); await expect(recovery.getByTestId("recipient-receipt-row")).toHaveCount(1);
  await expect(recovery.getByRole("button", { name: language === "en" ? "Show recipients" : "Mostrar destinatarios" })).toBeFocused();
  await recovery.getByRole("button", { name: language === "en" ? "Show recipients" : "Mostrar destinatarios" }).click();
  await expect(recovery).toContainText("accepted@example.test"); await expect(recovery).toContainText("refused@example.test"); await expect(recovery).toContainText("unknown@example.test");
  await expect(recovery.getByRole("button", { name: language === "en" ? "Send to refused recipients" : "Enviar a destinatarios rechazados" })).toBeEnabled();
  expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=settings-dialog]").analyze()).violations).toEqual([]);
  await recovery.scrollIntoViewIfNeeded();
  await recovery.getByRole("button", { name: language === "en" ? "Send to refused recipients" : "Enviar a destinatarios rechazados" }).focus(); await page.keyboard.press("Enter");
  await expect.poll(() => recoveryCalls).toBe(1);
  const clear = recovery.getByRole("button", { name: language === "en" ? "Clear details" : "Borrar detalles" });
  await expect(clear).toBeDisabled(); await clear.focus(); await page.keyboard.press("Enter");
  expect(clearCalls).toBe(0); await expect(recovery.getByTestId("recipient-receipt-row")).toHaveCount(1);
  releaseRecovery(); await expect(clear).toBeEnabled();
  await clear.focus(); await page.keyboard.press("Enter");
  await expect(recovery.getByTestId("recipient-receipt-row")).toHaveCount(0); expect(clearCalls).toBe(1);
  expect((await store.ops.get(queued.opId))?.last_error).not.toContain("refused@example.test");
  expect((await store.ops.sendSubmission(queued.opId))?.accepted).toBe(true);
  expect(await store.sendCopies.list(account.id)).toEqual([]);
});

test("recipient history refreshes after account and operation events while reads are delayed", async ({ app: page, server }) => {
  await page.route("**/*", (route) => { const url = new URL(route.request().url()); return url.hostname === "127.0.0.1" || url.hostname === "localhost" ? route.continue() : route.abort(); });
  const store = server.backend.store, account = (await store.accounts.list()).find((entry) => entry.kind === "imap")!;
  const queued = await store.compose.queueSend({ accountId: account.id, to: [{ name: "", email: "synthetic@example.test" }, { name: "", email: "refused@example.test" }], cc: [], bcc: [], subject: "Synthetic", bodyText: "Exact", recordReply: false, now: Date.now() });
  const original = store.recipientReceipts.list.bind(store.recipientReceipts); let calls = 0, release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  store.recipientReceipts.list = async (id) => { calls++; if (calls === 1) await gate; return original(id); };
  try {
    await page.getByTestId("open-settings").click(); await page.getByTestId("tab-accounts").click();
    const editor = page.locator(`[data-testid=settings-account][data-account-id="${account.id}"]`); await editor.getByTestId("account-toggle").click();
    const recovery = editor.getByTestId("recipient-recovery"); await expect.poll(() => calls).toBe(1);
    server.backend.server.emit("accounts", await store.accounts.list());
    await expect.poll(() => calls).toBeGreaterThan(1); release();
    await expect(recovery.getByTestId("recipient-receipt-row")).toHaveCount(1); await expect(recovery).toContainText("Submission pending");
    await store.ops.claimReady(Date.now(), 100); await store.sendCopies.startWire(queued.opId, 1); await store.sendCopies.appendWire(queued.opId, 0, "YQ=="); await store.sendCopies.sealWire(queued.opId);
    await store.ops.complete(queued.opId, { sendAccepted: { warning: null, outcomes: [{ email: "synthetic@example.test", outcome: "accepted" }, { email: "refused@example.test", outcome: "rejected" }] } }, Date.now());
    server.backend.server.emit("op", server.backend.opInfo((await store.ops.get(queued.opId))!));
    await expect(recovery).not.toContainText("Submission pending");
    const header = (await store.recipientReceipts.get(queued.opId))!;
    const child = await store.recipientReceipts.claimRecovery(queued.opId, header, Date.now());
    server.backend.server.emit("op", server.backend.opInfo((await store.ops.get(child))!));
    await expect(recovery.getByTestId("recipient-receipt-row")).toHaveCount(2); await expect(recovery).toContainText("Submission pending");
    await store.ops.claimReady(Date.now(), 100);
    await store.ops.complete(child, { sendAccepted: { warning: null, outcomes: [{ email: "refused@example.test", outcome: "accepted" }] } }, Date.now());
    server.backend.server.emit("op", server.backend.opInfo((await store.ops.get(child))!));
    await expect(recovery).not.toContainText("Submission pending");
  } finally { release(); store.recipientReceipts.list = original; }
});
