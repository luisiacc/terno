import { join } from "node:path";
import { addRecipients, axeBothModes, expect, focusList, freshStart, scenario, test } from "./fixtures";

test("Gmail Send As keeps the selected address and its signature through save and send", async ({ app: page, server }) => {
  const { store } = server.backend;
  const [account] = await store.accounts.list();
  expect(account!.kind).toBe("gmail");
  const alias = { name: "Support", email: "support@example.test", isDefault: true };
  const other = { name: "Studio", email: "studio@example.test", isDefault: false };
  const ctx = { clientId: "setup", origin: "dev" as const };
  await store.accounts.update(account!.id, { sendAs: [alias, other] });
  await server.backend.server.invoke("signatures.save", { id: "g_studio01", name: "Studio team", text: "The studio", html: "<div>The studio</div>", base: null }, ctx);
  await freshStart(page);
  const shots = async (name: string) => {
    const dir = process.env.SEND_AS_SHOTS;
    if (dir) for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(dir, name + "-" + colorScheme + ".png") });
    }
  };
  await scenario("set a signature for one alias", async () => {
    await page.keyboard.press("ControlOrMeta+Comma");
    await page.getByTestId("tab-accounts").click();
    await page.getByTestId("account-toggle").first().click();
    const sender = page.getByTestId("account-default-sender");
    await sender.click();
    await page.getByRole("option", { name: other.email, exact: true }).click();
    await expect(sender).toHaveText(other.email);
    await sender.click();
    await page.getByRole("option", { name: "Gmail default" }).click();
    await expect(sender).toHaveText("Gmail default");
    const choice = page.getByTestId("alias-signature-new").last();
    await choice.click();
    await page.getByRole("option", { name: "Studio team" }).click();
    await expect(choice).toHaveText("Studio team");
    await page.getByTestId("alias-signature-reply").last().scrollIntoViewIfNeeded();
    await axeBothModes(page, '[data-testid="account-part-sending"]');
    await shots("accounts");
    // The demo provider has no identity endpoint. Its refusal belongs in the open Settings panel.
    await page.getByTestId("account-refresh-send-as").click();
    await expect(page.getByTestId("send-as-refresh-error")).toContainText("Couldn’t refresh addresses from Gmail");
    await expect(choice).toHaveText("Studio team");
    await shots("refresh-error");
    const refresh = page.getByTestId("account-refresh-send-as");
    await expect(refresh).toHaveAccessibleDescription(/Couldn’t refresh addresses from Gmail/);
    const handlers = (server.backend.server as unknown as { handlers: Record<string, (...a: unknown[]) => unknown> }).handlers;
    const original = handlers["accounts.refreshSendAs"]!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    handlers["accounts.refreshSendAs"] = async () => { await gate; return {}; };
    await refresh.click();
    await expect(refresh).toBeDisabled();
    release();
    await expect(refresh).toBeEnabled();
    await expect(page.getByTestId("send-as-refresh-error")).toHaveCount(0);
    await expect(refresh).not.toHaveAccessibleDescription(/Couldn’t refresh/);
    handlers["accounts.refreshSendAs"] = original;
    await page.keyboard.press("Escape");
  });
  const from = page.getByTestId("compose-from");
  await scenario("start from Gmail's default and change sender without changing the text", async () => {
    await focusList(page);
    await page.keyboard.press("c");
    await expect(from).toHaveText(alias.email);
    await addRecipients(page, "compose-to", "client@example.test");
    await page.getByTestId("compose-subject").fill("Studio news");
    await page.getByTestId("compose-body").fill("Welcome!");
    await expect(page.getByTestId("compose-signature-body")).toHaveCount(0);
    await from.click();
    await shots("menu");
    await page.getByRole("option", { name: /studio@example.test/ }).click();
    await expect(from).toHaveText(other.email);
    await expect(page.getByTestId("compose-signature-body")).toContainText("The studio");
    await expect.poll(async () => (await store.drafts.list()).find((d) => d.subject === "Studio news")?.send_as).toBe(other.email);
    await shots("compose");
  });
  await page.getByTestId("compose-send").click();
  await expect.poll(async () => {
    const ops = (await store.debug.snapshot()).ops.filter((o) => o.kind === "send");
    return Promise.all(ops.map(async (o) => JSON.parse((await store.ops.get(o.id))!.payload_json)));
  }).toContainEqual(expect.objectContaining({ from: { name: other.name, email: other.email }, text: "Welcome!\n\n-- \nThe studio" }));
});
