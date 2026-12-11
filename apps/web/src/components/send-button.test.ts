// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {} } }));
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
const { canSendTo } = await import("./send-button");

const draft = (toText: string, ccText = "", bccText = "") => ({ toText, ccText, bccText });

it("plan 392: Send is ready with anyone in To, Cc or Bcc, Bcc alone too, and never with nobody or a wrong entry", () => {
  expect(canSendTo(draft("", "", "hidden@x.io"))).toBe(true);
  expect(canSendTo(draft("", "copy@x.io"))).toBe(true);
  expect(canSendTo(draft("ana@x.io"))).toBe(true);
  expect(canSendTo(draft(""))).toBe(false);
  expect(canSendTo(draft("", "", "hidden@x.io, bob@"))).toBe(false);
});
