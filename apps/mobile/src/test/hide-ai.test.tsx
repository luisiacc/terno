import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 505: "Hide AI and Pro offers" on the phone: Settings → AI's switch, what's left while it's on, and Categories
 * without AI's row, rendered by hand as the elements they return. (My Account and Settings are in my-account.test.tsx.)
 */
const h = vi.hoisted(() => ({ boot: null as unknown, saved: [] as unknown[], effects: [] as (() => void)[] }));

vi.mock("react-native", () => ({ ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s }, View: "View" }));
vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useState: (v: unknown) => [typeof v === "function" ? (v as () => unknown)() : v, () => {}],
  useEffect: (f: () => void) => void h.effects.push(f),
}));
vi.mock("expo-router", () => ({ Stack: { Screen: "Screen" }, useRouter: () => ({ push() {} }) }));
vi.mock("../theme", () => ({ usePalette: () => ({}), markOf: () => "blue" }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
vi.mock("../lib/use-rpc", () => ({ useRpc: () => ({ data: undefined }) }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot, useCounts: () => null, useChangeSettings: () => async (patch: unknown) => (h.saved.push(patch), true) }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: "mail" }) }));
vi.mock("../ui/grouped", () => ({ Row: "Row", Section: "Section" }));
vi.mock("../ui/kit", () => ({ Loading: "Loading" }));
vi.mock("../ui/snack-store", () => ({ snack: { error() {} } }));

const { default: Ai } = await import("../app/settings/ai");
const { default: Categories } = await import("../app/settings/categories");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}
type Toggle = { on: boolean; onChange(on: boolean): void };
const draw = (screen: () => ReactNode) => {
  const all = [...elements(screen())];
  return { rows: all.filter((e) => e.type === "Row").map((e) => e.props as { label: string; accessory?: Toggle }), notes: all.filter((e) => e.type === "Section").map((e) => e.props.note) };
};

const free = { plan: { tier: "free" }, offer: { available: true, tiers: [], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
const boot = (hideAi: boolean, over: object = {}) => ({
  devAi: null,
  plan: free,
  owner: null,
  accounts: [],
  categories: [],
  settings: { hideAi, autoCategorize: "auto", aiCategorize: true, aiCategorizeWidened: true, summaries: { enabled: true }, ask: { enabled: true }, replies: { enabled: true }, followups: { enabled: true }, ai: { provider: "fake", model: "demo", local: true, keys: {}, managed: { state: "on", pausedUntil: null }, ...(hideAi ? { hidden: true } : {}) } },
  ...over,
});

beforeEach(() => {
  h.saved.length = 0;
  h.effects.length = 0;
});

describe("Settings → AI (plan 505)", () => {
  it("has the switch first, off, over Terno AI and its features; a tap hides AI", () => {
    h.boot = boot(false);
    const { rows, notes } = draw(Ai);
    expect(rows[0]).toMatchObject({ label: t("ai.hide"), accessory: { on: false } });
    expect(notes[0]).toBe(t("ai.hide.hint"));
    expect(rows.map((r) => r.label)).toContain(t("ai.summaries.switch"));
    rows[0]!.accessory!.onChange(true);
    expect(h.saved).toEqual([{ hideAi: true }]);
  });

  it("on, is the switch alone, which shows AI again; a subscriber reads that the plan goes on", () => {
    h.boot = boot(true);
    const { rows, notes } = draw(Ai);
    expect(rows.map((r) => r.label)).toEqual([t("ai.hide")]);
    expect(notes).toEqual([t("ai.hide.hint")]);
    rows[0]!.accessory!.onChange(false);
    expect(h.saved).toEqual([{ hideAi: false }]);
    h.boot = boot(true, { plan: { ...free, plan: { tier: "pro" } } });
    expect(draw(Ai).notes[0]).toContain(t("ai.hide.pro"));
  });
});

describe("Settings → Categories (plan 505)", () => {
  it("has no AI row while it's hidden, and keeps AI's one notice for when it's shown", () => {
    h.boot = boot(true);
    expect(draw(Categories).rows.map((r) => r.label)).not.toContain(t("settings.categories.askAi"));
    for (const f of h.effects) f();
    expect(h.saved).toEqual([]);
    h.effects.length = 0;
    h.boot = boot(false);
    expect(draw(Categories).rows.map((r) => r.label)).toContain(t("settings.categories.askAi"));
    for (const f of h.effects) f();
    expect(h.saved).toEqual([{ aiCategorizeWidened: false }]);
  });
});
