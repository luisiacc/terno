// @vitest-environment jsdom
/** Plan 514: the time to put right before it goes in the calendar stays the one it was opened on (Astra's review). */
import type { SchedulingView } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {}, connectionVersion: 1 } }));

// the fields themselves are the e2e's (scheduling.spec.ts); here only what the panel holds on to
vi.mock("~/calendar/event-when", () => ({ When: () => null }));
vi.mock("~/calendar/zones", () => ({ ZonePicker: () => null }));

const { SchedulingCheck } = await import("./scheduling-check");

const FRI = Date.UTC(2026, 9, 30, 16);
const option = { startMs: FRI, endMs: null, window: false, zone: "America/Mexico_City" };
const event = { id: 5, calendarId: 1, title: "Design review", startMs: FRI - 3_600_000, endMs: FRI, allDay: false, messageId: 11, plain: true, updatedMs: 0 };
const view = (over: Partial<SchedulingView> = {}): SchedulingView => ({ threadId: 1, accountId: 7, messageId: 12, sourceMessageId: 12, kind: "moved", options: [option], answered: false, unsure: false, doubt: null, place: null, name: null, title: "Design review", meetingUrl: null, language: "en", person: null, event, ...over });

describe("SchedulingCheck", () => {
  it("closes when what it was opened on changes under it, and gives back what it was opened on when it doesn't", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onDone = vi.fn();
    const render = (v: SchedulingView) => act(() => root.render(<SchedulingCheck view={v} option={option} label="Update" trigger={<button data-testid="open">Change</button>} onDone={onDone} />));
    const panel = () => document.querySelector("[data-testid=scheduling-check]");
    const first = view();
    render(first);
    act(() => document.querySelector<HTMLButtonElement>("[data-testid=open]")!.click());
    expect(panel()).not.toBeNull();
    // the same, read again: it stays, and Done is about what it opened on
    render(view());
    expect(panel()).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>("[data-testid=scheduling-check-done]")!.click());
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ zone: "America/Mexico_City" }), first);
    // opened again, then the event it would change is another length: it closes, and nothing is done
    act(() => document.querySelector<HTMLButtonElement>("[data-testid=open]")!.click());
    expect(panel()).not.toBeNull();
    render(view({ event: { ...event, endMs: FRI + 3_600_000 } }));
    expect(panel()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
