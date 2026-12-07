/**
 * Plan 348: the general settings, custom themes and snippets on two Macs of one Pro Terno account (one SQLite, one
 * IndexedDB), through the app's own commands, records engine and transport, against the real Worker: O's seeded inside the
 * pairing, N's first join (the account's win, N's explicit extras pushed, an AI switch's "off" tightening both), then
 * changes both ways.
 */
import { cleanup } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { email } from "./share-kit";
import { cloudMac, pair, type Mac } from "./share-macs";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 15_000 };
const general = async (m: Mac) => (await m.store.settings.get<Record<string, unknown>>("app", {}));
const snippets = async (m: Mac) => ((await m.store.settings.get<{ id: string }[]>("snippets", [])) ?? []).map((s) => s.id).sort();
const fields = { bodyHtml: "<p>Hi</p>", bodyText: "Hi", subject: "", to: "", cc: "", bcc: "" };

describe("plan 348: settings between two Macs against the real Worker", () => {
  it("a first join takes the account's settings, adds this Mac's own and tightens an AI switch; then themes, choices and snippets go both ways", async () => {
    const address = email("settings");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, settings: true });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", settings: true });
    await O.settings.update({ theme: "dark", density: "compact" });
    await O.settings.saveSnippet({ ...fields, name: "Intro", id: "s_ooooooooooo1", base: null });
    await N.settings.update({ theme: "light", tips: false, dated: { enabled: false } });
    await N.settings.saveSnippet({ ...fields, name: "Thanks", id: "s_nnnnnnnnnnn1", base: null });

    await O.stepUp();
    await pair(O, N);
    await vi.waitFor(async () => {
      const n = await general(N);
      expect([n.theme, n.density, n.tips, (n.dated as { enabled: boolean }).enabled]).toEqual(["dark", "compact", false, false]);
      expect(await snippets(N)).toEqual(["s_nnnnnnnnnnn1", "s_ooooooooooo1"]);
    }, SLOW);
    await vi.waitFor(async () => {
      O.devices.wake();
      const o = await general(O);
      expect([o.theme, o.tips, (o.dated as { enabled: boolean }).enabled]).toEqual(["dark", false, false]);
      expect(await snippets(O)).toEqual(["s_nnnnnnnnnnn1", "s_ooooooooooo1"]);
    }, SLOW);

    // a custom theme and the choice naming it from N; a snippet deleted on O
    const ocean = { id: "ocean", name: "Ocean", mode: "light" as const, extends: "github-light" as const, tokens: { primary: "#0055aa" } };
    await N.settings.update({ customThemes: [ocean], lightTheme: "custom:ocean" });
    await O.settings.deleteSnippet("s_ooooooooooo1");
    await vi.waitFor(async () => {
      O.devices.wake();
      N.devices.wake();
      const o = await general(O);
      expect(o.lightTheme).toBe("custom:ocean");
      expect((o.customThemes as { id: string }[]).map((t) => t.id)).toEqual(["ocean"]);
      expect(await snippets(N)).toEqual(["s_nnnnnnnnnnn1"]);
    }, SLOW);
    // what was applied from the other Mac was never pushed back
    for (const m of [O, N]) await vi.waitFor(async () => expect(await m.store.syncRecords.outbox.count(m.accountId)).toBe(0), SLOW);
  }, 60_000);
});
