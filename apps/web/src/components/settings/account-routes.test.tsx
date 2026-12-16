// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AccountRoutes } from "./account-routes";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { call, success, error } = vi.hoisted(() => ({ call: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: { call } }));
vi.mock("~/lib/snack", () => ({ snack: { success, error }, registerUndo: (run: () => unknown) => run }));
let root: Root, container: HTMLDivElement;
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); vi.clearAllMocks(); });

const mount = async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<AccountRoutes accountId={7} />));
};

it("plan 484: shows nothing until an address is learned", async () => {
  call.mockResolvedValueOnce([]);
  await mount();
  expect(call).toHaveBeenCalledWith("accounts.routes", { id: 7 });
  expect(container.innerHTML).toBe("");
});

it("plan 484: lists the learned addresses; × stops one counting, and Undo brings it back", async () => {
  call.mockResolvedValueOnce(["support@example.com", "sales@example.com"]);
  await mount();
  expect(container.textContent).toContain("Also reaches you at");
  const chips = () => [...container.querySelectorAll('[data-testid="account-route"]')].map((c) => c.textContent);
  expect(chips()).toEqual(["support@example.com", "sales@example.com"]);
  call.mockResolvedValueOnce({ ok: true });
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Stop counting support@example.com"]')!.click());
  expect(call).toHaveBeenLastCalledWith("accounts.removeRoute", { id: 7, address: "support@example.com" });
  expect(chips()).toEqual(["sales@example.com"]);
  expect(success).toHaveBeenCalledWith("Mail to support@example.com no longer counts as written to you", expect.objectContaining({ action: expect.objectContaining({ name: "Count support@example.com again" }) }));
  call.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(["support@example.com", "sales@example.com"]);
  await act(async () => { await (success.mock.calls[0]![1].action.undo as () => Promise<void>)(); });
  expect(call).toHaveBeenCalledWith("accounts.restoreRoute", { id: 7, address: "support@example.com" });
  expect(chips()).toEqual(["support@example.com", "sales@example.com"]);
});

it("plan 484: a failed remove says so and shows the list as it is", async () => {
  call.mockResolvedValueOnce(["support@example.com"]);
  await mount();
  call.mockRejectedValueOnce(new Error("gone")).mockResolvedValueOnce(["support@example.com"]);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Stop counting support@example.com"]')!.click());
  expect(error).toHaveBeenCalledWith("Couldn't change that address. Try again.");
  expect(container.querySelectorAll('[data-testid="account-route"]')).toHaveLength(1);
});

it("plan 484 (the Codex code review, 12): Undo reaches the row shown now, after the one it came from was closed", async () => {
  call.mockResolvedValueOnce(["support@example.com"]);
  await mount();
  call.mockResolvedValueOnce({ ok: true });
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Stop counting support@example.com"]')!.click());
  await act(async () => root.unmount());
  // the account closed and opened again: nothing learned is left to show
  call.mockResolvedValueOnce([]);
  root = createRoot(container);
  await act(async () => root.render(<AccountRoutes accountId={7} />));
  expect(container.querySelectorAll('[data-testid="account-route"]')).toHaveLength(0);
  call.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(["support@example.com"]);
  await act(async () => { await (success.mock.calls[0]![1].action.undo as () => Promise<void>)(); });
  expect(container.querySelectorAll('[data-testid="account-route"]')).toHaveLength(1);
});
