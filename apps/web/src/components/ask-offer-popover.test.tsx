// @vitest-environment jsdom
/** Plan 432: Pro's offer for Ask, grown from the sidebar's row: gone with the row, it leaves nothing open behind it. */
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {}, connectionVersion: 1 } }));
// what it shows is the e2e's (pro-offer.spec.ts); here only whether it stays open
vi.mock("./first-run-pro", () => ({ ProBuy: () => null }));
vi.mock("./first-run-pro-examples", () => ({ AskSample: () => null }));

const { AskOfferPopover } = await import("./ask-offer-popover");
const { useAskOffer } = await import("~/lib/ask-offer");

describe("AskOfferPopover", () => {
  it("unmounted while open (the row gone: Pro no longer sold, AI turned on), it's closed, so the mailbox keys come back (the Codex code review)", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const row = createRef<HTMLButtonElement>();
    act(() => root.render(<button ref={row}>row</button>));
    act(() => root.render(<><button ref={row}>row</button><AskOfferPopover row={row} /></>));
    act(() => useAskOffer.setState({ open: true }));
    act(() => root.render(<button ref={row}>row</button>));
    expect(useAskOffer.getState().open).toBe(false);
    act(() => root.unmount());
  });
});
