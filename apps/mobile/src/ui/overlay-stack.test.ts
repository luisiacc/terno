import { describe, expect, it, vi } from "vitest";
import { GAP, LAYERS, offsets, overlayStack, tabFootInSight } from "./overlay-stack";

describe("plan 400, Astra's UI review 17: the overlays at the foot, one measured stack", () => {
  it("Undo Send sits above a snack by the snack's own height, whatever it is", () => {
    expect(offsets({})).toEqual({ foot: 0, snack: 0, held: 0 });
    expect(offsets({ snack: 48 })).toEqual({ foot: 0, snack: 0, held: 48 + GAP });
    // two lines in larger text: more than the 60 pt it used to reserve
    expect(offsets({ snack: 92 }).held).toBe(92 + GAP);
    // a snack that's gone takes no room
    expect(offsets({ snack: 0, held: 48 })).toEqual({ foot: 0, snack: 0, held: 0 });
  });

  it("plan 431: Ask's field at the foot lifts the snack and Undo Send over it, and takes no room once gone", () => {
    expect(offsets({ foot: 60, snack: 48 })).toEqual({ foot: 0, snack: 60 + GAP, held: 60 + GAP + 48 + GAP });
    expect(offsets({ foot: 0, snack: 48 }).snack).toBe(0);
  });

  it("plan 431 (Astra's code review, 3): every overlay drawn stands on the layers under it, its view lifted by its place", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL("./", import.meta.url);
    const source = readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.includes(".test.")).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
    // the foot is a page's own field, never drawn by the overlays: it only lifts them
    for (const layer of LAYERS.filter((l) => l !== "foot")) expect(source, layer).toContain(`useStackLift("${layer}")`);
  });

  it("tells its readers of a real change only", () => {
    const heard = vi.fn();
    const off = overlayStack.subscribe(heard);
    overlayStack.measure("snack", 64);
    overlayStack.measure("snack", 64.2);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(overlayStack.heights().snack).toBe(64);
    overlayStack.measure("snack", 0);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
  });

  it("keeps the tab bar's room only where the tab bar (or a screen's bar in its place) is in sight", () => {
    expect(tabFootInSight("(tabs)", false)).toBe(true);
    // the composer, Settings, Show Setup Again and Welcome are pages over the tabs, their foot the screen's own
    expect(tabFootInSight("(tabs)", true)).toBe(false);
    expect(tabFootInSight("settings", false)).toBe(false);
    expect(tabFootInSight("setup", false)).toBe(false);
    expect(tabFootInSight("welcome", false)).toBe(false);
    // the engine opening: no screens yet
    expect(tabFootInSight(undefined, false)).toBe(false);
  });
});
