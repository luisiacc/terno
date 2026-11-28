// @vitest-environment jsdom
/** Plan 297: Help → Show Setup Again… walks the setup as a preview and leaves the real setup, and the look, as they were. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateAppearance = vi.fn(async () => null);
vi.mock("~/lib/appearance", () => ({ updateAppearance }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {} } }));

const { moveSetup, previewSetup, STEP_KEY, useSetup } = await import("./first-run");
const { setApp } = await import("~/state/app");

const LOOK = { layout: "split", previewLines: 2, design: "lumen", theme: "system", lightTheme: "github-light", darkTheme: "github-dark" };

beforeEach(() => {
  localStorage.setItem(STEP_KEY, "done");
  useSetup.setState({ place: "done", open: false, busy: false, preview: false, restore: null });
  setApp({ settings: { ...LOOK, density: "comfortable" } as never });
  updateAppearance.mockClear();
});

describe("the setup's preview", () => {
  it("starts at the first step, moves without saving, and its end puts the setup and the look back as they were", () => {
    previewSetup();
    expect(useSetup.getState()).toMatchObject({ preview: true, place: "layout" });
    moveSetup("look");
    moveSetup("pro");
    expect(useSetup.getState().place).toBe("pro");
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
    moveSetup("done");
    expect(useSetup.getState()).toMatchObject({ preview: false, place: "done" });
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
    // the Codex code review #3: the styles and colors picked in it don't stay
    expect(updateAppearance).toHaveBeenCalledWith(LOOK);
  });

  it("never reaches the account step: that ends it (the Codex code review #2)", () => {
    previewSetup();
    moveSetup("account");
    expect(useSetup.getState()).toMatchObject({ preview: false, place: "done" });
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
  });

  it("doesn't open over the real setup, or twice (the Codex code review #4, #5, #8)", () => {
    useSetup.setState({ open: true, place: "look" });
    previewSetup();
    expect(useSetup.getState()).toMatchObject({ preview: false, place: "look" });
    useSetup.setState({ open: false, place: "done" });
    previewSetup();
    moveSetup("look");
    previewSetup();
    expect(useSetup.getState().place).toBe("look");
  });

  it("another window's setup doesn't move a preview", () => {
    previewSetup();
    localStorage.setItem(STEP_KEY, "account");
    window.dispatchEvent(new StorageEvent("storage", { key: STEP_KEY }));
    expect(useSetup.getState().place).toBe("layout");
  });
});
