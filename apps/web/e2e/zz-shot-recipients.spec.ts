import { E2E_NOW } from "./constants";
import { ingestConversation, selectThread, test } from "./fixtures";

const OUT = process.env.SHOT_DIR!;
test.use({ design: null, viewport: { width: 1440, height: 900 } });

for (const scheme of ["light", "dark"] as const) {
  test(`recipient addresses ${scheme}`, async ({ app: page, server }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const one = await ingestConversation(server, { subject: "ia con jurisprudencia al dia", count: 2, mineFirst: true, now: E2E_NOW });
    await selectThread(page, one, 'subject:"ia con jurisprudencia al dia"');
    const messages = page.getByTestId("reader").getByTestId("message");
    await messages.nth(0).getByTestId("message-toggle").click();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    await page.getByTestId("reader").screenshot({ path: `${OUT}/${scheme}-n1-rest.png` });
    await messages.nth(0).getByTestId("recipients").hover();
    await page.getByTestId("recipients-addresses").waitFor();
    await page.waitForTimeout(300);
    await page.getByTestId("reader").screenshot({ path: `${OUT}/${scheme}-n1-hover.png` });
  });
}
