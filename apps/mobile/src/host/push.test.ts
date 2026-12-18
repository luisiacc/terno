import { afterEach, expect, it, vi } from "vitest";
import { phoneWakes } from "./push";

afterEach(() => { vi.useRealTimers(); });

function setup() {
  const port = { pushDone: vi.fn() };
  const host = { active: vi.fn(() => false), which: vi.fn((): "demo" | "mail" => "mail"), pull: vi.fn(async (_signal: AbortSignal): Promise<"idle" | "updated" | "failed"> => "updated"), posted: vi.fn(async () => true) };
  const wakes = phoneWakes(port, host);
  const push = (age = 0) => wakes.push({ id: "one", kind: "sync", at: Date.now() - age });
  return { port, host, wakes, push };
}

it("declines expired, active and sample wakes before opening a mailbox", async () => {
  const { host, port, push } = setup();
  await push(24_000);
  host.active.mockReturnValueOnce(true);
  await push();
  host.which.mockReturnValueOnce("demo");
  await push();
  expect(host.pull).not.toHaveBeenCalled();
  expect(port.pushDone.mock.calls).toEqual(Array(3).fill(["one", "idle"]));
});

it("completes after posting and reports a failed pull", async () => {
  const { host, port, push } = setup();
  await push();
  expect(host.posted).toHaveBeenCalledOnce();
  host.pull.mockRejectedValueOnce(new Error("offline"));
  await push();
  expect(port.pushDone.mock.calls).toEqual([["one", "updated"], ["one", "failed"]]);
});

it.each(["idle", "failed", "updated"] as const)("settles notices before reporting a mail check as %s", async (result) => {
  vi.useFakeTimers();
  const { host, port, wakes } = setup();
  host.pull.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(12000);
    return result;
  });
  await wakes.push({ id: "mail", kind: "mail", at: Date.now() - 10000 });
  expect(host.posted).toHaveBeenCalledWith(1000);
  expect(port.pushDone).toHaveBeenCalledWith("mail", result);
});

it("counts startup against expiry and aborts work when the screen takes over", async () => {
  vi.useFakeTimers();
  const { host, port, push, wakes } = setup();
  host.pull.mockImplementation((signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve("idle"))));
  const first = push(22_000);
  await vi.advanceTimersByTimeAsync(1000);
  await first;
  const second = push();
  wakes.cancel();
  await second;
  expect(host.posted).not.toHaveBeenCalled();
  expect(port.pushDone.mock.calls).toEqual([["one", "idle"], ["one", "idle"]]);
});
