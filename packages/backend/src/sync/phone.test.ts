import { afterEach, expect, it, vi } from "vitest";
import type { PhoneTarget } from "@terno/cloud-protocol";
import { PhoneRegistration } from "./phone";
import { access, cleanup, openStore } from "./testing/fixtures";
import { FakeShare } from "./testing/fake-share";

afterEach(cleanup);

it("asks Apple again after a reconnect if the first registration gave no token", () => {
  const a = access(new FakeShare(), "inst_aaaaaaaa");
  const watch = vi.fn(() => () => {});
  const phone = new PhoneRegistration(watch, Date.now, openStore().syncRecords.state);
  phone.update(a, 1, true, true);
  phone.update(a, 1, true, false);
  phone.update(a, 1, true, true);
  expect(watch).toHaveBeenCalledTimes(2);
  phone.close();
});

it("registers on a paired phone, serializes rotation, and reconciles an offline disable", async () => {
  const a = access(new FakeShare(), "inst_aaaaaaaa");
  const post = vi.spyOn(a.client, "post").mockResolvedValue({ registered: true, delivered: false });
  let token!: (target: PhoneTarget) => void;
  const off = vi.fn();
  const phone = new PhoneRegistration((tell) => (token = tell, off), Date.now, openStore().syncRecords.state);
  phone.update(a, 1, true, true);
  token({ sandbox: true, token: "ab".repeat(32) });
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  token({ sandbox: true, token: "cd".repeat(32) });
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  phone.update(a, 1, true, true);
  phone.update(a, 1, false, false);
  expect(off).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledTimes(2);
  phone.update(a, 1, false, true);
  await vi.waitFor(() => expect(post.mock.calls.at(-1)?.[1]).toEqual({ epoch: 1, target: null }));
  phone.close();
});

it("a never-eligible phone makes no Apple calls or withdrawal requests", async () => {
  const a = access(new FakeShare(), "inst_aaaaaaaa");
  const post = vi.spyOn(a.client, "post");
  const watch = vi.fn(() => () => {});
  const phone = new PhoneRegistration(watch, Date.now, openStore().syncRecords.state);
  phone.update(a, 1, false, true);
  phone.update({ ...a, pro: false }, 1, false, true);
  await new Promise((resolve) => setImmediate(resolve));
  expect(post).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
  phone.close();
});

it("re-registers after a missed peer replacement even during the normal cache window", async () => {
  const a = access(new FakeShare(), "inst_aaaaaaaa");
  const post = vi.spyOn(a.client, "post").mockResolvedValue({ registered: true, delivered: false });
  const phone = new PhoneRegistration((tell) => {
    tell({ sandbox: true, token: "ab".repeat(32) });
    return () => {};
  }, Date.now, openStore().syncRecords.state);
  phone.update(a, 1, true, true);
  await vi.waitFor(() => expect(phone.registered).toBe(true));
  phone.invalidate();
  phone.update(a, 1, true, true);
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  phone.close();
});

it("withdraws only a previously registered account, installation and epoch, even across a restart", async () => {
  const a = access(new FakeShare(), "inst_aaaaaaaa");
  const post = vi.spyOn(a.client, "post").mockResolvedValue({ registered: true, delivered: false });
  const state = openStore().syncRecords.state;
  const phone = new PhoneRegistration((tell) => {
    tell({ sandbox: true, token: "ab".repeat(32) });
    return () => {};
  }, Date.now, state);
  phone.update(a, 1, true, true);
  await vi.waitFor(() => expect(phone.registered).toBe(true));
  post.mockResolvedValue({ registered: false, delivered: false });
  for (const [who, epoch] of [[{ ...a, accountId: "other" }, 1], [{ ...a, installId: "inst_bbbbbbbb" }, 1], [a, 2]] as const) {
    phone.update(who, epoch, false, true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(post).toHaveBeenCalledOnce();
  }
  phone.update(a, 1, false, false);
  phone.close();
  const next = new PhoneRegistration(() => () => {}, Date.now, state);
  next.update(a, 1, false, true);
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1]?.[1]).toEqual({ epoch: 1, target: null });
  next.close();
});
