// @vitest-environment jsdom
/** Plan 317: where focus goes when the find bar closes. */
import { expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
vi.mock("~/rpc/connection", () => ({ client: { call: () => Promise.resolve({}), on: () => () => {} } }));

const { closeFind, findHost, openFind } = await import("./reader-find");
const { setApp } = await import("~/state/app");

it("a reader focusable only while it held focus (after F6) still gets it back; else what had it does (Codex code review)", () => {
  document.body.innerHTML = `<section data-testid="reader"></section><button id="row">row</button><div data-reader-find><input id="field"></div>`;
  const reader = document.querySelector<HTMLElement>("[data-testid=reader]")!;
  setApp({ selectedId: 3, dialog: null });
  findHost.current = { threadId: 3 };
  // F6 put focus on the reader, which takes its tabindex away once focus leaves
  reader.tabIndex = -1;
  reader.focus();
  expect(openFind()).toBe(true);
  document.getElementById("field")!.focus();
  reader.removeAttribute("tabindex");
  closeFind();
  expect(document.activeElement).toBe(reader);
  // a control that can take focus back simply does
  document.getElementById("row")!.focus();
  openFind();
  document.getElementById("field")!.focus();
  closeFind();
  expect(document.activeElement).toBe(document.getElementById("row"));
  findHost.current = null;
});
