import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 455: Settings → Motions (`app/settings/motions.tsx`; a test can't sit in `app`, where every file is a route),
 * rendered by hand as the elements it returns: its rows and pictures as stand-ins, the boot and its save given here.
 */
const h = vi.hoisted(() => ({ boot: null as unknown, saved: [] as unknown[], ok: true, errors: [] as string[] }));

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s }, View: "View" }));
vi.mock("../theme", () => ({ usePalette: () => ({ bg: "bg", swipe: { more: "fill:more" } }) }));
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useMemo: <T,>(f: () => T) => f() }));
// the picture's button: the act's word, as the live row draws it
vi.mock("../ui/thread-row", () => ({ ThreadRowStill: "ThreadRowStill", swipeLook: (_: unknown, action: string) => ({ color: `fill:${action}`, icon: action, label: action }) }));
vi.mock("../ui/swipe-row", () => ({ SwipeOpenStill: "SwipeOpenStill" }));
vi.mock("expo-router", () => ({ Stack: { Screen: "Screen" } }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot, useChangeSettings: () => async (patch: unknown) => (h.saved.push(patch), h.ok) }));
vi.mock("../ui/grouped", () => ({ Row: "Row", Section: "Section" }));
vi.mock("../ui/kit", () => ({ Loading: "Loading" }));
vi.mock("../ui/snack-store", () => ({ snack: { error: (s: string) => h.errors.push(s) } }));

const { default: Motions } = await import("../app/settings/motions");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

type ChoiceRow = ReactElement<{ label: string; name: string; accessory: { on: boolean }; onPress: () => void }>;
type Still = ReactElement<{ side: number; act: { label: string } | null; more: string | null }>;

/** each way's group: its choices and its picture as drawn, with the phone's settings at `right` and `left` */
function page(right?: string, left?: string) {
  h.boot = { settings: { phoneSwipeRight: right, phoneSwipeLeft: left, phonePreviewLines: 2, phoneSenderLine: "above" } };
  const tree = [...elements(Motions())];
  const way = (title: string) => {
    const section = tree.find((e) => e.type === "Section" && e.props.title === t(title))!;
    const inside = [...elements(section.props.children as ReactNode)];
    const picture = inside.find((e) => typeof e.type === "function")!;
    const still = [...elements((picture.type as (p: object) => ReactNode)(picture.props))].find((e) => e.type === "SwipeOpenStill") as Still;
    return { rows: inside.filter((e) => e.type === "Row") as ChoiceRow[], still: still.props };
  };
  const note = tree.find((e) => e.type === "Section" && !e.props.title)!.props.note;
  return { right: way("mobile.motions.right"), left: way("mobile.motions.left"), note };
}

const ticked = (rows: ChoiceRow[]) => rows.filter((r) => r.props.accessory.on).map((r) => r.props.label);

beforeEach(() => {
  h.saved.length = 0;
  h.errors.length = 0;
  h.ok = true;
});

describe("Settings → Motions (plan 455)", () => {
  it("each way offers the five choices and ticks the phone's own", () => {
    const { right, left } = page("star", "trash");
    expect(right.rows.map((r) => r.props.label)).toEqual([t("mobile.motions.read"), t("actions.archive"), t("actions.trash"), t("mobile.motions.star"), t("mobile.motions.none")]);
    expect(ticked(right.rows)).toEqual([t("mobile.motions.star")]);
    expect(ticked(left.rows)).toEqual([t("actions.trash")]);
  });

  it("a value this build doesn't know ticks that way's default, never nothing (Codex's critique, 4)", () => {
    const { right, left } = page("snooze", undefined);
    expect(ticked(right.rows)).toEqual([t("mobile.motions.read")]);
    expect(ticked(left.rows)).toEqual([t("actions.archive")]);
  });

  it("a tap saves that way alone", () => {
    const { right, left } = page();
    right.rows.find((r) => r.props.label === t("actions.archive"))!.props.onPress();
    left.rows.find((r) => r.props.label === t("mobile.motions.none"))!.props.onPress();
    expect(h.saved).toEqual([{ phoneSwipeRight: "archive" }, { phoneSwipeLeft: "none" }]);
  });

  it("a failed save says so", async () => {
    h.ok = false;
    page().left.rows[0]!.props.onPress();
    await vi.waitFor(() => expect(h.errors).toEqual([t("mobile.settings.saveFailed")]));
  });

  it("each picture opens its way with the chosen act's button, More beside a left swipe's; None draws no button", () => {
    const set = page("archive", "star");
    expect(set.right.still).toMatchObject({ side: 1, act: { label: "archive" }, more: null });
    expect(set.left.still).toMatchObject({ side: -1, act: { label: "star" }, more: "fill:more" });
    expect(page("none", "none").right.still.act).toBeNull();
  });

  it("a screen reader hears each choice with its way, as both groups hold the same words (Codex's critique, 12)", () => {
    const { right, left } = page();
    expect(right.rows[1]!.props.name).toBe(t("mobile.motions.choice", { way: t("mobile.motions.right"), choice: t("actions.archive") }));
    expect(left.rows[1]!.props.name).not.toBe(right.rows[1]!.props.name);
  });

  it("what Archive and Delete do where they can't is said once, under both ways, whichever way holds them (Codex's code review, 2)", () => {
    expect(page("archive", "none").note).toBe(`${t("mobile.motions.how")} ${t("mobile.motions.places")}`);
  });
});
