// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const { SendLaterPicker } = await import("./send-later-picker");

afterEach(() => vi.useRealTimers());

it("a custom moment that passed while the picker stayed open isn't scheduled (it would send at once): it says so", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 22, 10, 14));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onPick = vi.fn();
  await act(async () => root.render(<SendLaterPicker onPick={onPick} done={() => {}} />));
  await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=send-later-custom]")!.click());
  // tomorrow 8:00 by default; the clock jumps past it with the picker still open
  vi.setSystemTime(new Date(2026, 9, 23, 8, 1));
  const set = host.querySelector<HTMLButtonElement>("[data-testid=send-later-set]")!;
  expect(set.disabled).toBe(false);
  await act(async () => set.click());
  expect(onPick).not.toHaveBeenCalled();
  expect(host.querySelector("[data-testid=send-later-past]")).not.toBeNull();
  expect(set.disabled).toBe(true);
  await act(async () => root.unmount());
  host.remove();
});

it("plan 371 (Astra's review 3): a shared send whose cancel waits for Terno says so", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const current = { draftId: 1, sendAt: Date.now() + 3_600_000, accountId: 1, threadId: null, mode: "new" as const, to: [], subject: "Lunch", error: null, retryAt: null, cancelling: true as const };
  await act(async () => root.render(<SendLaterPicker current={current} onPick={() => {}} done={() => {}} />));
  expect(host.querySelector("[data-testid=send-later-cancelling]")?.textContent).toBe("It won’t be sent. Terno finishes cancelling it once it’s back online, and the draft comes back then.");
  await act(async () => root.render(<SendLaterPicker current={{ ...current, cancelling: undefined }} onPick={() => {}} done={() => {}} />));
  expect(host.querySelector("[data-testid=send-later-cancelling]")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("plan 435: a reply's picker offers Don't send if they reply (off until turned on, remembered), taken with the time picked; a new message's doesn't", async () => {
  const { useUnlessReply } = await import("~/lib/send-later");
  localStorage.clear();
  useUnlessReply.setState({ on: false });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onPick = vi.fn();
  await act(async () => root.render(<SendLaterPicker onPick={onPick} done={() => {}} />));
  expect(host.querySelector("[data-testid=send-later-unless-reply-switch]")).toBeNull();
  await act(async () => root.render(<SendLaterPicker reply onPick={onPick} done={() => {}} />));
  const sw = host.querySelector<HTMLElement>("[data-testid=send-later-unless-reply-switch]")!;
  expect(sw.getAttribute("aria-checked")).toBe("false");
  await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=send-later-tomorrow]")!.click());
  expect(onPick).toHaveBeenLastCalledWith(expect.any(Number), { unlessReply: false });
  await act(async () => sw.click());
  expect(sw.getAttribute("aria-checked")).toBe("true");
  expect(localStorage.getItem("terno:send-unless-reply")).toBe("1");
  await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=send-later-tomorrow]")!.click());
  expect(onPick).toHaveBeenLastCalledWith(expect.any(Number), { unlessReply: true });
  // remembered, but a new message has nobody to wait for
  await act(async () => root.render(<SendLaterPicker onPick={onPick} done={() => {}} />));
  await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=send-later-tomorrow]")!.click());
  expect(onPick).toHaveBeenLastCalledWith(expect.any(Number), { unlessReply: false });
  await act(async () => root.unmount());
  host.remove();
});

it("plan 435: a scheduled conditional send says so in the one short form, and while it waits for a check of its mail, that", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const current = { draftId: 1, sendAt: Date.now() + 3_600_000, accountId: 1, threadId: 3, mode: "reply" as const, to: [], subject: "Lunch", error: null, retryAt: null, unlessReply: true as const };
  await act(async () => root.render(<SendLaterPicker current={current} onPick={() => {}} done={() => {}} />));
  // (the UI rating: one phrase, on the time's own line, never a second note)
  expect(host.querySelector("[data-testid=send-later-current]")?.textContent).toMatch(/^Sends .+ unless they reply$/);
  expect(host.querySelector("[data-testid=send-later-checking]")).toBeNull();
  await act(async () => root.render(<SendLaterPicker current={{ ...current, checking: true }} onPick={() => {}} done={() => {}} />));
  expect(host.querySelector("[data-testid=send-later-checking]")?.textContent).toBe("Checking for a reply before it goes.");
  await act(async () => root.unmount());
  host.remove();
});

it("plan 435 (the owner's pick B1): a scheduled reply's own menu turns its condition in place: the switch shows that send's, the menu stays open, the remembered choice is left alone", async () => {
  const { useUnlessReply } = await import("~/lib/send-later");
  localStorage.clear();
  useUnlessReply.setState({ on: false });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const done = vi.fn(), onUnlessReply = vi.fn(), onPick = vi.fn();
  const current = { draftId: 1, sendAt: Date.now() + 3_600_000, accountId: 1, threadId: 3, mode: "reply" as const, to: [], subject: "Lunch", error: null, retryAt: null, unlessReply: true as const };
  await act(async () => root.render(<SendLaterPicker current={current} onPick={onPick} onEdit={() => {}} onUnlessReply={onUnlessReply} done={done} />));
  const sw = host.querySelector<HTMLElement>("[data-testid=send-later-unless-reply-switch]")!;
  expect(sw.getAttribute("aria-checked")).toBe("true");
  // first, under the header it changes, above Send now and the times (rating round 2); its caption names what happens
  const order = [...host.querySelectorAll("[data-testid^=send-later-]")].map((el) => el.getAttribute("data-testid"));
  expect(order.indexOf("send-later-unless-reply-row")).toBeLessThan(order.indexOf("send-later-now"));
  expect(order.indexOf("send-later-unless-reply-row")).toBeLessThan(order.indexOf("send-later-custom"));
  expect(sw.getAttribute("aria-describedby")).toBe(host.querySelector("[data-testid=send-later-unless-reply-hint]")!.id);
  expect(host.querySelector("[data-testid=send-later-unless-reply-hint]")!.textContent).toBe("If anyone replies, it returns to Drafts.");
  await act(async () => sw.click());
  expect(onUnlessReply).toHaveBeenCalledWith(false);
  expect(done).not.toHaveBeenCalled();
  expect(localStorage.getItem("terno:send-unless-reply")).toBeNull();
  // the header follows what the send says
  const { unlessReply: _, ...plain } = current;
  await act(async () => root.render(<SendLaterPicker current={plain} onPick={onPick} onEdit={() => {}} onUnlessReply={onUnlessReply} done={done} />));
  expect(host.querySelector("[data-testid=send-later-current]")?.textContent).toMatch(/^Sends .+ AM$|^Sends .+ PM$/);
  expect(sw.getAttribute("aria-checked")).toBe("false");
  // without the handler (a new message, a forward, a cancel waiting), none
  await act(async () => root.render(<SendLaterPicker current={plain} onPick={onPick} onEdit={() => {}} done={done} />));
  expect(host.querySelector("[data-testid=send-later-unless-reply-switch]")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("plan 446: the time a sentence asked for comes first, and is looked at again on the press (past, it isn't scheduled)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 13, 9, 0));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onPick = vi.fn();
  const asked = new Date(2026, 11, 14, 10, 0).getTime();
  await act(async () => root.render(<SendLaterPicker asked={{ at: asked, exact: true }} onPick={onPick} done={() => {}} />));
  const row = () => host.querySelector<HTMLButtonElement>("[data-testid=send-later-asked]");
  expect(host.querySelector("[data-send-later-choice]")).toBe(row());
  expect(row()!.textContent).toContain("10:00");
  await act(async () => row()!.click());
  expect(onPick).toHaveBeenCalledWith(asked, { unlessReply: false });
  onPick.mockClear();
  await act(async () => root.render(<SendLaterPicker asked={{ at: asked, exact: true }} onPick={onPick} done={() => {}} />));
  vi.setSystemTime(new Date(2026, 11, 14, 10, 1));
  await act(async () => row()!.click());
  expect(onPick).not.toHaveBeenCalled();
  expect(row()).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("plan 446 (Codex review): ⌘↵ shown beside the asked time schedules that time, even with Send now focused", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 13, 9, 0));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onPick = vi.fn();
  const asked = new Date(2026, 11, 14, 10, 0).getTime();
  await act(async () => root.render(<SendLaterPicker asked={{ at: asked, exact: true }} sendKeys="mod+enter" onPick={onPick} done={() => {}} />));
  const now = () => host.querySelector<HTMLButtonElement>("[data-testid=send-later-now]")!;
  const press = () => act(async () => { now().focus(); now().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true })); });
  await press();
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(onPick).toHaveBeenCalledWith(asked, { unlessReply: false });
  // a guessed time (the words weren't exact) is a row to press: the keys stay Send now's, said there
  onPick.mockClear();
  await act(async () => root.render(<SendLaterPicker asked={{ at: asked, exact: false }} sendKeys="mod+enter" onPick={onPick} done={() => {}} />));
  expect(host.querySelector("[data-testid=send-later-asked]")).not.toBeNull();
  expect(host.querySelector("[data-testid=send-later-asked] [data-slot=shortcut]")).toBeNull();
  expect(host.querySelector("[data-testid=send-later-now] [data-slot=shortcut]")).not.toBeNull();
  await press();
  expect(onPick).toHaveBeenCalledWith("now", { unlessReply: false });
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});
