// @vitest-environment jsdom
/** Plan 366: one login-item state for Settings → General's row and Settings' find (Codex code review #4). */
import { afterEach, expect, it, vi } from "vitest";
import type { LoginItemState } from "~/desktop";
import { readLoginItem, setLoginItem, useLoginItem } from "./login-item";

const bridgeWith = (state: LoginItemState) => ({ state: vi.fn(async () => state), set: vi.fn(async (on: boolean) => ({ ...state, on })) });
const install = (loginItem: unknown) => Object.assign(window, { ternoDesktop: loginItem ? { loginItem } : undefined });

afterEach(() => {
  install(undefined);
  useLoginItem.setState({ state: null });
});

it("a shell that can't open Terno at sign-in (a dev or test copy) leaves the row and find's entry out", async () => {
  install(bridgeWith({ can: false, on: false, blocked: false }));
  expect(await readLoginItem()).toEqual({ can: false, on: false, blocked: false });
  expect(useLoginItem.getState().state?.can).toBe(false);
});

it("the user's own copy offers it, and a change shows what Windows then reports", async () => {
  const b = bridgeWith({ can: true, on: false, blocked: false });
  install(b);
  await readLoginItem();
  expect(useLoginItem.getState().state?.can).toBe(true);
  await setLoginItem(true);
  expect(b.set).toHaveBeenCalledWith(true);
  expect(useLoginItem.getState().state).toEqual({ can: true, on: true, blocked: false });
});

it("without the bridge (macOS, Linux, web) nothing is asked and the state stays empty", async () => {
  expect(await readLoginItem()).toBeNull();
  await setLoginItem(true);
  expect(useLoginItem.getState().state).toBeNull();
});
