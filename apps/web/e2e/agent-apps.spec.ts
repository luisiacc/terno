/**
 * Plan 330: Settings → Agents' one-click rows, driven by a stand-in for main (render-probe builds): the rows in their
 * states, light and dark with axe, Add and its snack, and Set up by hand. Main's own work (the CLIs, the files) is
 * apps/desktop's agent-apps.test.ts and the packaged smoke.
 */
import type { Page } from "@playwright/test";
import { axeBothModes, expect, scenario, stabilize, test } from "./fixtures";

async function fakeMain(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __aa: { seq: number; apps: Record<string, unknown>; adds: string[] }; __terno: { agentAppsBridge(b: unknown): void } };
    const aa = (w.__aa = {
      seq: 0,
      adds: [] as string[],
      apps: {
        "claude-code": { id: "claude-code", status: "absent", skill: "missing" },
        codex: { id: "codex", status: "set-up" },
        "claude-desktop": { id: "claude-desktop", status: "other" },
      } as Record<string, { id: string; status: string; skill?: string }>,
    });
    w.__terno.agentAppsBridge({
      read: async (id: string) => ({ can: true, seq: aa.seq, app: aa.apps[id] }),
      add: async (id: string, seen: string) => {
        aa.adds.push(`${id}:${seen}`);
        aa.apps[id] = { ...(aa.apps[id] as object), status: "set-up", ...(id === "claude-code" ? { skill: "current" } : {}) };
        return { ok: true, seq: ++aa.seq, app: aa.apps[id] };
      },
      remove: async (id: string) => {
        aa.apps[id] = { ...(aa.apps[id] as object), status: "absent" };
        return { ok: true, seq: ++aa.seq, app: aa.apps[id] };
      },
      addSkill: async () => ({ ok: true, seq: ++aa.seq, app: aa.apps["claude-code"] }),
      onChanged: () => () => {},
    });
  });
}

test("plan 330: Settings → Agents adds Terno to an agent app in one click", async ({ app: page }, info) => {
  await scenario("the rows in their states, light and dark, axe; Add; Set up by hand", async () => {
    await fakeMain(page);
    await page.keyboard.press("Meta+Comma");
    await page.getByTestId("tab-agents").click();
    const claude = page.getByTestId("agent-app-claude-code");
    await expect(claude).toContainText("Not set up");
    await expect(page.getByTestId("agent-app-codex")).toContainText("Set up");
    await expect(page.getByTestId("agent-app-claude-desktop")).toContainText("Set up for another copy of Terno");
    await expect(page.getByRole("button", { name: "Add Terno to Claude Code" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove Terno from Codex" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Update Terno in Claude Desktop" })).toBeVisible();
    const tab = page.getByTestId("agents-tab");
    await stabilize(page);
    await tab.screenshot({ path: info.outputPath("agents-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await tab.screenshot({ path: info.outputPath("agents-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
    await axeBothModes(page, "[data-testid=agents-tab]");

    await page.getByRole("button", { name: "Add Terno to Claude Code" }).click();
    await expect(page.getByTestId("snack-message")).toContainText("Terno is set up in Claude Code. Start a new session to use it.");
    await expect(page.getByRole("button", { name: "Remove Terno from Claude Code" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __aa: { adds: string[] } }).__aa.adds)).toEqual(["claude-code:absent"]);

    // the copy blocks, closed until asked for
    await expect(page.getByTestId("mcp-claude")).toHaveCount(0);
    await page.getByTestId("agent-apps-by-hand").click();
    await expect(page.getByTestId("mcp-claude")).toContainText("claude mcp add --scope user terno");
    await stabilize(page);
    await tab.screenshot({ path: info.outputPath("agents-by-hand-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await tab.screenshot({ path: info.outputPath("agents-by-hand-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
  });
});
