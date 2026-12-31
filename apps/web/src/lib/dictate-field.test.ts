// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dictateInField } from "./dictate-field";
import type { DictationPlace } from "./dictation";

const mock = vi.hoisted(() => ({ place: null as DictationPlace | null }));
vi.mock("./dictation", () => ({
  dictatingIn: (id: string) => mock.place?.id === id,
  toggleDictation: (place: DictationPlace) => void (mock.place = place),
  stopDictation: () => { mock.place?.end(); mock.place = null; },
  dropDictation: () => { mock.place?.end(); mock.place = null; },
}));

let input: HTMLInputElement;
beforeEach(() => void (input = document.body.appendChild(document.createElement("input"))));
afterEach(() => { mock.place = null; input.remove(); vi.restoreAllMocks(); });
const press = () => dictateInField({ id: "ask", input: () => input, set: (v) => void (input.value = v), max: 20 });

it("the words replace the selection; taken back, it's there again; a phrase stays and the next follows, within the field's length", () => {
  input.value = "ask Monday now";
  input.setSelectionRange(4, 10);
  press();
  mock.place!.show("", "");
  expect(input.value).toBe("ask Monday now");
  mock.place!.show("friday", "");
  expect(input.value).toBe("ask friday now");
  mock.place!.show("", "");
  expect(input.value).toBe("ask Monday now");
  mock.place!.commit("Friday");
  mock.place!.show("or", "");
  expect(input.value).toBe("ask Friday or now");
  mock.place!.show("", "");
  expect(input.value).toBe("ask Friday now");
  mock.place!.show("or some other day", "");
  expect(input.value).toHaveLength(20);
  expect(input.value.endsWith(" now")).toBe(true);
});

it("a text already past the length loses nothing (plan 587's review)", () => {
  input.value = "a question longer than twenty letters";
  press();
  mock.place!.show("", "");
  mock.place!.show("more", "");
  expect(input.value).toBe("a question longer than twenty letters");
});

it("each press leaves nothing behind (plan 587's review)", () => {
  const added = vi.spyOn(window, "addEventListener"), removed = vi.spyOn(window, "removeEventListener");
  for (let i = 0; i < 3; i++) { press(); press(); }
  expect(added.mock.calls.length).toBe(3);
  expect(removed.mock.calls.length).toBe(3);
});

it("Discard: the field as it was, its selection too (plan 588)", () => {
  input.value = "ask Monday now";
  input.setSelectionRange(4, 10);
  press();
  mock.place!.commit("Friday");
  mock.place!.show("or", "");
  mock.place!.discard();
  expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(["ask Monday now", 4, 10]);
});
