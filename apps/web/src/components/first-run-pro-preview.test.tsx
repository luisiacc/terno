// @vitest-environment jsdom
/**
 * Plan 297: the setup step's six examples, each drawn by the app's own views from the sample mailbox alone: the stores left
 * empty, nothing asked of the backend, every word from the catalog, in English and in Spanish.
 */
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
const call = vi.fn(async () => ({}));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));

const { ProPreview } = await import("./first-run-pro-preview");
const { PRO_FEATURES } = await import("./first-run-pro");
const { designById } = await import("@terno/ui/designs/index");
const { THEMES } = await import("@terno/ui/themes/registry");

const KEYS = Object.keys(en);
/** a word of each example's sample, in the catalog's words */
const SAMPLE = {
  whatMatters: "firstRun.pro.sample.lumio.pay",
  people: "firstRun.pro.sample.sara.ask",
  summary: "firstRun.pro.sample.halden.question",
  reply: "firstRun.pro.sample.maya.reply",
  followups: "firstRun.pro.sample.jonas.promise",
  ask: "firstRun.pro.sample.ask.question",
} as const;

afterEach(() => setLocale("en", en));

describe("Pro's setup step: the six examples", () => {
  for (const [locale, catalog] of [["en", en], ["es", es]] as const) {
    it.each(PRO_FEATURES)(`%s draws its sample in ${locale}, asks nothing and misses no word`, async (feature) => {
      setLocale(locale, catalog);
      call.mockClear();
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      const theme = THEMES.find((x) => x.id === "github-light")!;
      await act(async () => root.render(<ProPreview feature={feature} design={designById("lumen")} theme={theme} base={theme.id} mode="light" caption="Sample mail." />));
      const example = host.querySelector<HTMLElement>("[data-testid=first-run-pro-example]")!;
      const text = example.textContent ?? "";
      // its own words, as the app frames them (the promise said by the app's sentence, the reply as it was written)
      const word = (catalog as Record<string, unknown>)[SAMPLE[feature]] as string;
      expect(text).toContain(word.split("\n")[0]!.slice(0, 24));
      expect(KEYS.filter((k) => text.includes(k))).toEqual([]);
      expect(text).not.toMatch(/\{[a-z]+\}/);
      // the recipient in the language shown, not the one at import (the Codex code review #14: "Para: you")
      if (locale === "es") expect(text).not.toMatch(/:\s*you\b/);
      // plan 498: the labels People's note names are ones its rows show ("Waiting on you" was on none of them)
      if (feature === "people") for (const label of catalog["firstRun.pro.2.note2.body"].split(":")[0]!.split(", ")) expect(text).toContain(label);
      // made-up people: none of their rows has the layer that asks a site for its icon
      if (feature === "people") expect(example.querySelectorAll("[data-testid=sender-avatar]").length).toBeGreaterThan(0);
      if (feature === "people") expect(example.querySelectorAll("[data-testid=sender-avatar] > span")).toHaveLength(0);
      expect(call).not.toHaveBeenCalled();
      act(() => root.unmount());
      host.remove();
    });
  }
});
