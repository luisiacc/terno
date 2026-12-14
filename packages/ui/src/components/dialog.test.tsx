// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandDialog } from "./command";
import { Dialog, DialogContent, DialogTitle } from "./dialog";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let cleanup: (() => void) | null = null;
afterEach(() => cleanup?.());

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
}

const moves = (slot: string) => /\banimate-(in|out)\b/.test(document.querySelector(`[data-slot=${slot}]`)!.className);

describe("a still dialog (plan 460)", () => {
  it("a dialog grows in over a fading scrim", async () => {
    await render(<Dialog open><DialogContent><DialogTitle>Rules</DialogTitle></DialogContent></Dialog>);
    expect(moves("dialog-content")).toBe(true);
    expect(moves("dialog-overlay")).toBe(true);
  });

  it("the command palette (⌘K) is there and gone at once: neither its panel nor its scrim animates", async () => {
    await render(<CommandDialog open title="Find a command" description="Search commands"><button>Run</button></CommandDialog>);
    expect(moves("dialog-content")).toBe(false);
    expect(moves("dialog-overlay")).toBe(false);
  });
});
