// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Microphone } from "./microphone";
import { connected, loadMicrophones, openPicked, rememberMicrophone, SYSTEM, useMicrophones } from "./microphones";

const input = (deviceId: string, label: string, groupId = deviceId) => ({ kind: "audioinput", deviceId, label, groupId });
let here: ReturnType<typeof input>[];
beforeEach(() => {
  here = [input("default", "Default - MacBook Pro Microphone (Built-in)", "mac"), input("a", "MacBook Pro Microphone (Built-in)", "mac"), input("b", "Yeti Stereo Microphone (046d:0ab7)")];
  vi.stubGlobal("navigator", { mediaDevices: { enumerateDevices: async () => [...here, { ...input("c", "Camera"), kind: "videoinput" }] } });
  rememberMicrophone(null);
});
afterEach(() => vi.unstubAllGlobals());

const yeti = { id: "b", label: "Yeti Stereo Microphone" };
const events = { samples: () => {}, lost: () => {} };
const signal = () => new AbortController().signal;
const microphone = {} as Microphone;

it("the microphones there are, by name, and which one the system uses (plan 589)", async () => {
  await loadMicrophones();
  expect(useMicrophones.getState()).toMatchObject({ system: "MacBook Pro Microphone", devices: [{ id: "a", label: "MacBook Pro Microphone" }, yeti] });
});

it("the picked one is found by its id, or by a name only one has", () => {
  expect(connected(yeti, [{ id: "a", label: "Mac" }, yeti])).toBe(yeti);
  expect(connected({ ...yeti, id: "old" }, [yeti])).toBe(yeti);
  expect(connected({ ...yeti, id: "old" }, [yeti, { ...yeti, id: "b2" }])).toBeNull();
  expect(connected({ id: "old", label: "" }, [{ id: "a", label: "" }])).toBeNull();
  expect(connected(null, [yeti])).toBeNull();
});

it("remembered: used while it's connected, the system's meanwhile, and used again when it's back", async () => {
  const open = vi.fn<Parameters<typeof openPicked>[0]>(async () => microphone);
  const opened = async () => (await openPicked(open)(events, signal()), [open.mock.lastCall![2], useMicrophones.getState().active]);
  expect(await opened()).toEqual([undefined, SYSTEM]);
  rememberMicrophone(yeti);
  expect(JSON.parse(localStorage.getItem("terno:microphone")!)).toEqual(yeti);
  expect(await opened()).toEqual(["b", "b"]);
  const all = here;
  here = here.slice(0, 2);
  expect(await opened()).toEqual([undefined, SYSTEM]);
  expect(useMicrophones.getState().picked).toEqual(yeti);
  here = all;
  expect(await opened()).toEqual(["b", "b"]);
});

it("one that doesn't open gives way to the system's; a refusal doesn't ask twice; one asked for by name is that or none", async () => {
  rememberMicrophone(yeti);
  const open = vi.fn(async (_e: unknown, _s: unknown, device?: string) => {
    if (device === "b") throw new Error("busy");
    return microphone;
  });
  await openPicked(open)(events, signal());
  expect(open.mock.calls.map((c) => c[2])).toEqual(["b", undefined]);
  await expect(openPicked(open)(events, signal(), "b")).rejects.toThrow("busy");
  const refused = vi.fn(async () => { throw Object.assign(new Error(), { name: "NotAllowedError" }); });
  await expect(openPicked(refused)(events, signal())).rejects.toBeDefined();
  expect(refused).toHaveBeenCalledOnce();
});

it("given up while the list is read, nothing opens; one asked for by name isn't the one listening until it is (Codex's review)", async () => {
  rememberMicrophone(yeti);
  const abort = new AbortController();
  const open = vi.fn(async () => microphone);
  const opening = openPicked(open)(events, abort.signal);
  abort.abort();
  await expect(opening).rejects.toBeDefined();
  expect(open).not.toHaveBeenCalled();
  useMicrophones.setState({ active: SYSTEM });
  await openPicked(open)(events, signal(), "b");
  expect(useMicrophones.getState().active).toBe(SYSTEM);
});
