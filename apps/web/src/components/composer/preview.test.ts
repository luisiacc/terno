// @vitest-environment jsdom
import { expect, it } from "vitest";
import { writePreview } from "./preview";

it("reveals only new visible text, keeping settled lines and the previous piece in place", () => {
  const el = document.createElement("div");
  writePreview(el, "  Hello\r\n\r\nThanks ");
  const first = el.firstChild;
  writePreview(el, "Hello\n\nThanks for ", true);
  const piece = el.querySelector(".stream-piece");
  expect(piece?.textContent).toBe(" for");
  writePreview(el, "Hello\n\nThanks for this", true);
  expect(el.firstChild).toBe(first);
  expect(el.querySelector(".stream-piece")).toBe(piece);
  expect(el.querySelector("p:nth-child(2) br")).toBeTruthy();
  expect(el.lastElementChild?.textContent).toBe("Thanks for this");
});

it("bounds active pieces and immediately settles a stopped or replaced preview", () => {
  const el = document.createElement("div");
  const text = "Please confirm this by Friday";
  for (let n = 1; n <= text.length; n++) writePreview(el, text.slice(0, n), true);
  expect(el.querySelectorAll("span")).toHaveLength(6);
  expect(el.textContent).toBe(text);
  writePreview(el, text);
  expect(el.querySelector("span")).toBeNull();
  writePreview(el, "Replacement", true);
  expect(el.innerHTML).toContain(">Replacement</p>");
  writePreview(el, "");
  expect(el.childElementCount).toBe(0);
});

it("keeps only the current paragraph animated through a long reply", () => {
  const el = document.createElement("div");
  let text = "";
  for (let i = 0; i < 100; i++) {
    text += "Hello\n";
    writePreview(el, text, true);
  }
  expect(el.childElementCount).toBe(100);
  expect(el.querySelectorAll(".stream-piece")).toHaveLength(1);
  expect(el.lastElementChild?.textContent).toBe("Hello");
});
