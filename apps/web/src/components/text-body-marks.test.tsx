// @vitest-environment jsdom
/** A plain-text body's search marks are bounded, as an HTML mail's are: one budget for the whole body (Codex series review). */
import { rowMatchOf } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.mock("~/rpc/connection", () => ({ client: { call: () => Promise.resolve({}), on: () => () => {} } }));

const { TextBody } = await import("./mail-body");
const { needlesMatch } = await import("~/lib/reader-marks");

it("a 500,000-character body repeating the words, links among them: a few hundred marks, every character still there", async () => {
  const text = "pago https://x.example/pago ".repeat(18_000);
  expect(text.length).toBeGreaterThan(500_000);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TextBody text={text} marks={needlesMatch(rowMatchOf("pago")!.body)} />));
  const marks = host.querySelectorAll("mark[data-reader-match]");
  expect(marks.length).toBeGreaterThan(0);
  expect(marks.length).toBeLessThanOrEqual(300);
  // links keep being links, and the text reads as it was
  expect(host.querySelectorAll("a").length).toBe(18_000);
  expect(host.textContent).toBe(text);
  await act(async () => root.unmount());
});

it("a link's address is the text as written, not as normalized (Codex code review, round 2)", async () => {
  const text = "See https://cafe\u0301.example/menu today";
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TextBody text={text} />));
  expect(host.querySelector("a")?.getAttribute("href")).toBe("https://cafe\u0301.example/menu");
  expect(host.textContent).toBe(text);
  await act(async () => root.unmount());
});

it("history starts folded under a search whose words are only there; the find bar's match opens it (plan 318)", async () => {
  const text = "Listo, firmado.\n\nOn Monday, Ana wrote:\n> ¿Firmas el zzcontrato hoy?";
  const search = needlesMatch(rowMatchOf("zzcontrato")!.body)!;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TextBody text={text} marks={search} />));
  expect(host.querySelector('[data-testid="quote-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).not.toContain("zzcontrato");
  await act(async () => root.render(<TextBody text={text} marks={{ key: "find:zzcontrato", parts: search.parts }} />));
  expect(host.querySelector('[data-testid="quote-toggle"]')?.getAttribute("aria-expanded")).toBe("true");
  expect(host.querySelector("mark[data-reader-match]")?.textContent).toBe("zzcontrato");
  await act(async () => root.unmount());
});
