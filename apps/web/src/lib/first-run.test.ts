// @vitest-environment jsdom
/** Plan 297: Help → Show Setup Again… walks the setup as a preview and leaves the real setup's place as it was. */
import { beforeEach, describe, expect, it } from "vitest";
import { moveSetup, previewSetup, STEP_KEY, useSetup } from "./first-run";

beforeEach(() => {
  localStorage.setItem(STEP_KEY, "done");
  useSetup.setState({ place: "done", open: false, busy: false, preview: false });
});

describe("the setup's preview", () => {
  it("starts at the first step, moves without saving, and its end puts the setup back as it was", () => {
    previewSetup();
    expect(useSetup.getState()).toMatchObject({ preview: true, place: "layout" });
    moveSetup("look");
    moveSetup("pro");
    expect(useSetup.getState().place).toBe("pro");
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
    moveSetup("done");
    expect(useSetup.getState()).toMatchObject({ preview: false, place: "done" });
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
  });

  it("another window's setup doesn't move a preview", () => {
    previewSetup();
    localStorage.setItem(STEP_KEY, "account");
    window.dispatchEvent(new StorageEvent("storage", { key: STEP_KEY }));
    expect(useSetup.getState().place).toBe("layout");
  });
});
