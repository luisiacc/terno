// @vitest-environment jsdom
/**
 * Plan 456: people pinned to People's top: one person at a time (`people.pin`), shown at once, never put back by an older
 * copy while an edit is on its way; Undo is the inverse edit of that one person.
 */
import { PEOPLE_PINNED_MAX, personKey, type PersonPin } from "@terno/core";
import { beforeEach, expect, it, vi } from "vitest";

type Pin = { email: string; name: string; on: boolean; at?: number };
/** each people.pin the store sends, answered by the test */
const calls: { pin: Pin; resolve: (r: { pins: PersonPin[]; at: number }) => void; reject: (e: Error) => void }[] = [];
vi.mock("~/rpc/connection", () => ({
  client: {
    connectionVersion: 1,
    on: () => () => {},
    call: (method: string, pin: Pin) => (method === "people.pin" ? new Promise((resolve, reject) => calls.push({ pin, resolve, reject })) : new Promise(() => {})),
  },
}));
const errors: string[] = [];
const undos: (() => unknown)[] = [];
const said: string[] = [];
vi.mock("./snack", () => ({
  snack: Object.assign(() => {}, { error: (m: string) => errors.push(m), success: (m: string) => said.push(m) }),
  registerUndo: (run: () => unknown) => (undos.push(run), { id: undos.length }),
}));
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const { setApp } = await import("~/state/app");
const { usePeople } = await import("~/state/people");
const m = await import("./people-pins");

/** the backend's pins, as its atomic edit keeps them */
let held: PersonPin[] = [];
const answer = (i: number) => {
  const { pin, on, at } = { pin: calls[i]!.pin, on: calls[i]!.pin.on, at: calls[i]!.pin.at };
  const key = personKey(pin.email);
  const was = held.findIndex((p) => personKey(p.email) === key);
  if (on && was < 0) held = [...held.slice(0, at ?? 0), { email: pin.email, name: pin.name }, ...held.slice(at ?? 0)];
  if (!on && was >= 0) held = held.filter((_, j) => j !== was);
  calls[i]!.resolve({ pins: held, at: on ? (at ?? 0) : was });
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const shown = () => usePeople.getState().pins.map((p) => p.email);
const settings = () => ({ peoplePinned: held }) as never;

let stop = () => {};
beforeEach(async () => {
  stop();
  for (const c of calls) c.resolve({ pins: held, at: -1 });
  await tick();
  calls.length = errors.length = undos.length = said.length = 0;
  held = [{ email: "bo@x.test", name: "Bo" }];
  setApp({ settings: settings() });
  stop = m.followPeoplePins();
});

it("follows the settings (bootstrap, another window or device)", () => {
  expect(shown()).toEqual(["bo@x.test"]);
  held = [{ email: "ana@x.test", name: "Ana" }, ...held];
  setApp({ settings: settings() });
  expect(shown()).toEqual(["ana@x.test", "bo@x.test"]);
});

it("pinning shows them first at once, as one edit of that person; pinned again, unpinned", async () => {
  void m.togglePersonPin("ana@x.test", "Ana Ruiz");
  expect(shown()).toEqual(["ana@x.test", "bo@x.test"]);
  expect(calls[0]!.pin).toEqual({ email: "ana@x.test", name: "Ana Ruiz", on: true });
  answer(0);
  await tick();
  expect(said).toEqual(["Pinned to the top"]);
  // the same person however spelled: unpinned
  void m.togglePersonPin("Ana@X.test", "Ana Ruiz");
  expect(calls[1]!.pin.on).toBe(false);
  expect(shown()).toEqual(["bo@x.test"]);
});

it("quick toggles build on each other; an older copy (another window's event) never puts one back meanwhile", async () => {
  void m.togglePersonPin("ana@x.test", "Ana");
  void m.togglePersonPin("cy@x.test", "Cy");
  expect(shown()).toEqual(["cy@x.test", "ana@x.test", "bo@x.test"]);
  answer(0);
  await tick();
  setApp({ settings: settings() });
  expect(shown()).toEqual(["cy@x.test", "ana@x.test", "bo@x.test"]);
  answer(1);
  await tick();
  expect(shown()).toEqual(["cy@x.test", "ana@x.test", "bo@x.test"]);
});

it("a refused edit says so, and what the backend holds is shown", async () => {
  void m.togglePersonPin("ana@x.test", "Ana");
  calls[0]!.reject(new Error("nope"));
  await tick();
  expect(errors).toEqual(["Couldn’t pin that. Try again in a moment."]);
  expect(shown()).toEqual(["bo@x.test"]);
});

it("past the cap: said, nothing asked, nothing changed", async () => {
  held = Array.from({ length: PEOPLE_PINNED_MAX }, (_, i) => ({ email: `p${i}@x.test`, name: "" }));
  setApp({ settings: settings() });
  await m.togglePersonPin("ana@x.test", "Ana");
  expect(calls).toHaveLength(0);
  expect(errors).toEqual([`You can pin up to ${PEOPLE_PINNED_MAX} people. Unpin someone to pin another.`]);
});

it("Undo of an unpin puts them back where they were; a pin made meanwhile elsewhere stays", async () => {
  held = [{ email: "ana@x.test", name: "Ana" }, { email: "bo@x.test", name: "Bo" }, { email: "cy@x.test", name: "Cy" }];
  setApp({ settings: settings() });
  void m.togglePersonPin("bo@x.test", "Bo");
  answer(0);
  await tick();
  // another device pins Dee first
  held = [{ email: "dee@x.test", name: "Dee" }, ...held];
  setApp({ settings: settings() });
  const undo = undos[0]!();
  expect(calls[1]!.pin).toEqual({ email: "bo@x.test", name: "Bo", on: true, at: 1 });
  answer(1);
  await undo;
  expect(held.map((p) => p.email)).toEqual(["dee@x.test", "bo@x.test", "ana@x.test", "cy@x.test"]);
});

it("Undo of a pin unpins only that person; a refused Undo rejects (the snack offers it again)", async () => {
  void m.togglePersonPin("ana@x.test", "Ana");
  answer(0);
  await tick();
  const undo = undos[0]!();
  expect(calls[1]!.pin).toEqual({ email: "ana@x.test", name: "Ana", on: false });
  calls[1]!.reject(new Error("offline"));
  await expect(undo).rejects.toThrow("offline");
  expect(shown()).toEqual(["ana@x.test", "bo@x.test"]);
});
