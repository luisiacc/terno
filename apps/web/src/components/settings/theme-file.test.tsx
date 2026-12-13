// @vitest-environment jsdom
/**
 * A custom palette's file: what doesn't hold its contrast is said before it's added. Codex's code review (plan 435, after
 * the UI rating): an off switch's track a file sets itself is checked too, not only the derived pairs.
 */
import { expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
const { parseThemeFile } = await import("./appearance-tab");

const file = (tokens: Record<string, string>) => JSON.stringify({ id: "pale", name: "Pale", extends: "lumen-light", mode: "light", tokens });

it("a white off track on a white page is said", () => {
  const r = parseThemeFile(file({ "switch-off": "#ffffff" }), []);
  expect("warnings" in r && r.warnings.some((w) => w.includes("switch-off"))).toBe(true);
});

it("a pair checked as text and as a switch's track is said once, at the stricter bar (Codex's code review)", () => {
  const r = parseThemeFile(file({ primary: "#cccccc" }), []);
  const card = "warnings" in r ? r.warnings.filter((w) => w.includes("primary / card")) : [];
  expect(card).toHaveLength(1);
  expect(card[0]).toContain("4.5");
});

it("a pale muted, the off knob's lower half, on the track is said (Codex's code review)", () => {
  const r = parseThemeFile(file({ muted: "#c4c4c4" }), []);
  expect("warnings" in r && r.warnings.some((w) => w.includes("muted / switch-off"))).toBe(true);
});

it("the derived track says nothing", () => {
  const r = parseThemeFile(file({}), []);
  expect("warnings" in r && r.warnings.some((w) => w.includes("switch-off"))).toBe(false);
});
