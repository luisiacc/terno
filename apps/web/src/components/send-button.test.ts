// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {} } }));
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
const { canSendTo } = await import("./send-button");

const draft = (toText: string, ccText = "", bccText = "") => ({ toText, ccText, bccText });

it("plan 392: Send is ready with anyone in To, Cc or Bcc, Bcc alone too, and never with nobody or a wrong entry", () => {
  expect(canSendTo(draft("", "", "hidden@x.io"))).toBe(true);
  expect(canSendTo(draft("", "copy@x.io"))).toBe(true);
  expect(canSendTo(draft("ana@x.io"))).toBe(true);
  expect(canSendTo(draft(""))).toBe(false);
  expect(canSendTo(draft("", "", "hidden@x.io, bob@"))).toBe(false);
});

it("plan 392 after landing (Codex review #5): Send without the attachments? asked once a wait ended puts focus on Cancel; asked by a press, on Send", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SendOrAsk } = await import("./send-button");
  const { clearEmptySend, useEmptySend } = await import("~/lib/send-problem");
  const { createDraft, useDrafts } = await import("~/lib/drafts");
  const { newFields } = await import("~/lib/compose-fields");
  const key = createDraft({ ...newFields(1), toText: "ana@x.io", bodyText: "Hi", bodyHtml: "<p>Hi</p>" });
  const form = document.body.appendChild(document.createElement("form"));
  const root = createRoot(form);
  const render = () => act(() => root.render(createElement(SendOrAsk, { d: useDrafts.getState().drafts[key]!, onSend: () => {}, children: null })));
  const focused = () => document.activeElement?.getAttribute("data-testid");
  for (const waited of [true, false]) {
    act(() => useEmptySend.setState({ key, reason: "attaching" }));
    await render();
    (form.querySelector("[data-testid=compose-attaching-cancel]") as HTMLElement).focus();
    act(() => useEmptySend.setState({ key, reason: "files", waited }));
    await render();
    expect(focused()).toBe(waited ? "compose-empty-cancel" : "compose-empty-send");
    act(() => clearEmptySend(key));
    await render();
  }
  // only the files question asked after a wait: another question's Send keeps the keys (round 2 #6)
  const blank = createDraft({ ...newFields(1), toText: "ana@x.io" });
  act(() => useEmptySend.setState({ key: blank, reason: "empty", waited: true }));
  (document.activeElement as HTMLElement | null)?.blur();
  await act(() => root.render(createElement(SendOrAsk, { d: useDrafts.getState().drafts[blank]!, onSend: () => {}, children: null })));
  expect(focused()).toBe("compose-empty-send");
  act(() => clearEmptySend(blank));
  act(() => root.unmount());
  form.remove();
});

it("plan 505: AI hidden since a note for it was typed: Send still asks, with Cancel in Generate's place, focused", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SendOrAsk } = await import("./send-button");
  const { clearEmptySend, useEmptySend } = await import("~/lib/send-problem");
  const { createDraft, useDrafts } = await import("~/lib/drafts");
  const { newFields } = await import("~/lib/compose-fields");
  const { setApp } = await import("~/state/app");
  const ai = { provider: "fake", model: "demo", local: true, keys: {}, profiles: {} };
  const key = createDraft({ ...newFields(1), toText: "ana@x.io", bodyText: "tell her yes", bodyHtml: "<p>tell her yes</p>" });
  const form = document.body.appendChild(document.createElement("form"));
  const root = createRoot(form);
  const q = (id: string) => form.querySelector<HTMLElement>(`[data-testid=${id}]`);
  for (const hidden of [false, true]) {
    setApp({ accounts: [{ id: 1, email: "me@x.io" }] as never, settings: { hideAi: hidden, ai: { ...ai, ...(hidden ? { hidden: true } : {}) } } as never });
    act(() => useEmptySend.setState({ key, reason: "note" }));
    act(() => root.render(createElement(SendOrAsk, { d: useDrafts.getState().drafts[key]!, onSend: () => {}, children: null })));
    expect(q("compose-note-write") === null).toBe(hidden);
    expect(q("compose-note-cancel")).not.toBeNull();
    if (hidden) {
      expect(q("compose-note-cancel")!.textContent).toBe("Cancel");
      act(() => q("compose-note-cancel")!.click());
      expect(q("compose-note-cancel")).toBeNull();
    } else act(() => clearEmptySend(key));
  }
  act(() => root.unmount());
  form.remove();
});
