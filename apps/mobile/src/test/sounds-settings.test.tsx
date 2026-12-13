import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 437 §10: Settings → Sounds & Haptics (`app/settings/sounds.tsx`; a test can't sit in `app`, where every file is a
 * route), rendered by hand as the elements it returns, its record and sounds stood in.
 */
const h = vi.hoisted(() => ({ record: { haptics: true, sounds: true, open: "felt", back: "wood" } as Record<string, unknown>, changes: [] as unknown[], heard: [] as string[] }));
vi.mock("react-native", () => ({ ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s } }));
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useSyncExternalStore: (_: unknown, get: () => unknown) => get() }));
vi.mock("expo-router", () => ({ Stack: { Screen: "Screen" } }));
vi.mock("../host/feedback-record", () => ({ feedbackRecord: { get: () => h.record, subscribe: () => () => {}, change: (c: Record<string, unknown>) => (h.changes.push(c), Object.assign(h.record, c)) } }));
vi.mock("../host/ui-sounds", () => ({ uiSounds: { open: (s: string) => void h.heard.push(`open:${s}`), back: (s: string) => void h.heard.push(`back:${s}`) } }));
vi.mock("../ui/grouped", () => ({ Row: "Row", Section: "Section" }));

const { default: Sounds } = await import("../app/settings/sounds");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

type RowProps = { label: string; accessory: { kind: string; on: boolean; onChange?: (on: boolean) => void }; onPress?: () => void };
const sections = () => [...elements(Sounds())].filter((e) => e.type === "Section");
const rows = (section: ReactElement<Record<string, unknown>>) => [...elements(section.props.children as ReactNode)].filter((e) => e.type === "Row").map((e) => e.props as unknown as RowProps);

beforeEach(() => {
  h.record = { haptics: true, sounds: true, open: "felt", back: "wood" };
  h.changes.length = 0;
  h.heard.length = 0;
});

describe("plan 437 §10: Settings → Sounds & Haptics", () => {
  it("the two switches, as the record stands; a flip is kept", () => {
    const [switches] = sections();
    const [haptics, sounds] = rows(switches!);
    expect([haptics!.label, haptics!.accessory.on, sounds!.label, sounds!.accessory.on]).toEqual([t("mobile.sounds.haptics"), true, t("mobile.sounds.sounds"), true]);
    haptics!.accessory.onChange!(false);
    sounds!.accessory.onChange!(false);
    expect(h.changes).toEqual([{ haptics: false }, { sounds: false }]);
  });

  it("five sounds each way while Sounds is on, the chosen one ticked; a tap chooses it and plays it, the chosen one too", () => {
    const [, open, back] = sections();
    expect(open!.props.title).toBe(t("mobile.sounds.open"));
    expect(rows(open!).map((r) => [r.label, r.accessory.on])).toEqual([
      [t("mobile.sound.bubble"), false],
      [t("mobile.sound.marimba"), false],
      [t("mobile.sound.glass"), false],
      [t("mobile.sound.felt"), true],
      [t("mobile.sound.air"), false],
    ]);
    expect(rows(back!).map((r) => r.label)).toEqual([t("mobile.sound.bubble"), t("mobile.sound.marimba"), t("mobile.sound.wood"), t("mobile.sound.felt"), t("mobile.sound.air")]);
    expect(rows(back!).map((r) => r.accessory.on)).toEqual([false, false, true, false, false]);
    // the one already chosen plays too (Codex's code review of §11, 8)
    rows(back!)[2]!.onPress!();
    rows(open!)[2]!.onPress!();
    rows(back!)[1]!.onPress!();
    expect(h.changes).toEqual([{ back: "wood" }, { open: "glass" }, { back: "marimba" }]);
    expect(h.heard).toEqual(["back:wood", "open:glass", "back:marimba"]);
  });

  it("with Sounds off, no choices", () => {
    h.record.sounds = false;
    expect(sections()).toHaveLength(1);
  });
});
