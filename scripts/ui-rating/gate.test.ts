import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aiProblems, belowBar, DESIGNS, FACETS, missingShots, modelsLine, RATERS, reportProblems, roundSet, SCREENS, verdict } from "./gate.mjs";
import { runRecord } from "./harness.mjs";
import { PRO_ROUTING } from "./keys.mjs";
import { briefFor, ratingWorkers, SETS, shotFiles, signatureSourcesMatch, usesAi } from "./sets.mjs";

function report(score = 9, screens: readonly string[] = SCREENS) {
  return {
    viewed_all_images: true,
    hands_on: ["tried it"],
    issues: [],
    overall: { score, why: "x" },
    ui: { score, why: "x" },
    ux: { score, why: "x" },
    screens: Object.fromEntries(screens.map((s) => [s, { overall: score, facets: Object.fromEntries(FACETS.map((f) => [f, { score, improve: "x" }])) }])),
  };
}
const round = (r = report) => DESIGNS.flatMap((design) => RATERS.map((rater) => ({ design, rater, report: r() })));

describe("the UI rating's bar (plan 158)", () => {
  it("passes when every rater gives every style at least the bar", () => {
    expect(verdict(round())).toMatchObject({ pass: true, below: [], missing: [], invalid: [] });
  });

  it("one facet of one screen from one rater fails the round, named", () => {
    const found = round();
    found[3].report.screens.search.facets.contrast = { score: 8.5, improve: "the selected row" };
    const v = verdict(found);
    expect(v.pass).toBe(false);
    expect(v.below).toEqual([{ design: found[3].design, rater: found[3].rater, screen: "search", facet: "contrast", score: 8.5, improve: "the selected row" }]);
  });

  it("a screen's overall counts as well as its facets", () => {
    const r = report();
    r.screens.row_menu.overall = 8;
    expect(belowBar([{ design: "lumen", rater: "codex", report: r }])).toMatchObject([{ screen: "row_menu", facet: "overall", score: 8 }]);
  });

  it("a missing report or a skipped cell can't pass by omission", () => {
    expect(verdict(round().slice(1))).toMatchObject({ pass: false, missing: ["lumen/claude"] });
    const r = report();
    delete r.screens.search.facets.clarity;
    expect(reportProblems(r)).toEqual(["search.clarity: no score"]);
  });

  it("a score under 10 has to say what would raise it, and images have to have been seen", () => {
    const r = report();
    r.screens.search.facets.clarity.improve = " ";
    r.viewed_all_images = false as true;
    expect(reportProblems(r)).toEqual(["did not view all the images", "search.clarity: no improve"]);
  });

  it("a report that never tried the app, or gives no reasons, is incomplete", () => {
    const r = report();
    r.hands_on = [];
    r.ui.why = "";
    expect(reportProblems(r)).toEqual(["did not try the app", "no ui reason"]);
  });
});

describe("plan 161: a round rates the set it froze", () => {
  const AI = SETS.ai.screens;

  it("an AI report is checked against the AI screens, an everyday one against the everyday screens", () => {
    const ai = () => report(9, AI);
    expect(verdict(round(ai), { screens: AI })).toMatchObject({ pass: true, invalid: [] });
    expect(verdict(round(), { screens: SETS.everyday.screens })).toMatchObject({ pass: true });
    // the other set's report can't pass for this one, by omission or by extra screens
    const crossed = verdict(round(), { screens: AI });
    expect(crossed.pass).toBe(false);
    expect(crossed.invalid).toContain("lumen/claude: no screen summary");
    expect(crossed.invalid).toContain("lumen/claude: split_inbox: not a screen of this round");
  });

  it("a cell under the bar is found on an AI screen too", () => {
    const found = round(() => report(9, AI));
    found[0]!.report.screens.ask.facets.feedback = { score: 8, improve: "say it's still searching" };
    expect(verdict(found, { screens: AI }).below).toEqual([{ design: found[0]!.design, rater: found[0]!.rater, screen: "ask", facet: "feedback", score: 8, improve: "say it's still searching" }]);
  });

  it("the screens come from round.json, never from a report; a round from before sets is everyday; an edited one is refused", () => {
    expect(roundSet({ designs: DESIGNS })).toEqual({ set: "everyday", screens: SETS.everyday.screens, shots: null });
    expect(roundSet({ set: "ai", screens: AI, shots: shotFiles("ai") }).screens).toEqual(AI);
    expect(() => roundSet({ set: "ai", screens: AI.slice(1), shots: shotFiles("ai") })).toThrow("screens aren't the ai set's");
    expect(() => roundSet({ set: "lunch" })).toThrow("unknown set");
    // a round with a set can't drop its evidence list, or thin it, and pass
    for (const shots of [undefined, null, [], shotFiles("ai").slice(2)]) expect(() => roundSet({ set: "ai", screens: AI, shots })).toThrow("shots aren't the ai set's");
  });

  it("rates the account overview, groups and smaller page in both modes", () => {
    const shots = shotFiles("accounts");
    const screens = ["account_settings"];
    expect(roundSet({ set: "accounts", screens, shots }).screens).toEqual(screens);
    expect(shots).toHaveLength(12);
  });

  it("rates both modes of the account and provider forms, including a small custom SMTP form", () => {
    const shots = shotFiles("senders");
    const screens = ["sending_providers"];
    expect(roundSet({ set: "senders", screens, shots }).screens).toEqual(screens);
    expect(shots).toHaveLength(12);
    for (const shot of ["accounts", "alias", "providers", "smtp2go", "cloudflare", "custom-small"]) {
      for (const mode of ["light", "dark"]) expect(shots.some((file) => file.endsWith("-" + shot + "-" + mode + ".png"))).toBe(true);
    }
  });

  it("requires the signature menu's actual sources, including both owners of the shared alias", () => {
    const sources = [
      "luis.cordero@gmail.com", "support@example.test via luis.cordero@gmail.com", "studio@example.test",
      "luis@acme.studio", "support@example.test via luis@acme.studio", "production-and-client-services@international.example.test",
    ];
    expect(signatureSourcesMatch(sources)).toBe(true);
    expect(signatureSourcesMatch(sources.with(2, "other@example.test"))).toBe(false);
    expect(signatureSourcesMatch(sources.with(4, sources[1]!))).toBe(false);
  });

  it("every set's brief is in the folder and names each screen its raters score", () => {
    for (const set of Object.values(SETS)) {
      const brief = readFileSync(join(import.meta.dirname, set.brief), "utf8");
      expect(set.screens.filter((s) => !brief.includes(`\`${s}\``))).toEqual([]);
    }
  });

  it("runs Calendar raters one at a time unless explicitly overridden", () => {
    expect(ratingWorkers("calendar")).toBe(1);
    expect(ratingWorkers("everyday")).toBe(6);
    expect(ratingWorkers("calendar", "2")).toBe(2);
    for (const value of ["0", "-1", "0.5", "bad"]) expect(() => ratingWorkers("calendar", value)).toThrow(/parallel/);
  });

  it("plan 475: Calendar's set rates its five screens without AI, its week also in 1100x700", () => {
    expect(SETS.calendar.screens).toEqual(["calendar_week", "event_inspector", "calendar_day_month", "calendar_list", "calendar_settings"]);
    expect(usesAi("calendar")).toBe(false);
    expect(shotFiles("calendar")).toEqual(expect.arrayContaining(["k01-week-small-light.png", "k01-week-small-dark.png", "k07-settings-dark.png"]));
    expect(shotFiles("calendar")).toHaveLength(16);
  });

  it("the round's evidence is whole: every frozen shot, for every style", () => {
    const dir = mkdtempSync("/tmp/gate-test-");
    try {
      const shots = shotFiles("ai");
      expect(shots).toHaveLength(2 * 17);
      expect(shots).toContain("a01-summary-small-dark.png");
      mkdirSync(join(dir, "lumen", "shots"), { recursive: true });
      for (const f of shots.slice(1)) writeFileSync(join(dir, "lumen", "shots", f), "");
      expect(missingShots(dir, { set: "ai", screens: AI, shots, designs: ["lumen"] })).toEqual([`lumen/${shots[0]}`]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("real models: round.json carries the model ids and each run, never a key", () => {
    const hosts = ["api.anthropic.com", "api.openai.com", "api.typesafe.ai"];
    const models = { ai: "real", providers: ["anthropic", "openai", "jev"], hosts };
    // the capture's own record (Codex review: a run's mode is light or dark, never the AI's)
    const run = (mode: string, reached = ["api.anthropic.com", "api.openai.com"]) => runRecord({ design: "lumen", mode, models, net: { hosts: reached, ai: 40 }, seen: {}, usage: { byTask: {}, total: { requests: 13, usd: 0.21 } } });
    const real = (over: object = {}) => ({ set: "ai", screens: AI, shots: shotFiles("ai"), designs: ["lumen"], hashes: {}, ai: { models: "real", providers: models.providers, hosts, routing: PRO_ROUTING, runs: { lumen: [run("light"), run("dark")] } }, ...over });

    it("a whole record, as the capture writes it, passes, and says which models answered and what they cost", () => {
      expect(run("dark")).toMatchObject({ mode: "dark", ai: "real" });
      expect(aiProblems(real())).toEqual([]);
      expect(modelsLine(real())).toContain("openai/gpt-6-luna");
      expect(modelsLine(real())).toContain("US$0.42");
    });

    it("an AI round with no record is the stub only if it froze the stub's hash; an everyday round has no models", () => {
      const before = { set: "ai", screens: AI, shots: shotFiles("ai"), designs: ["lumen"] };
      expect(aiProblems({ ...before, hashes: { stub: "abc" } })).toEqual([]);
      expect(modelsLine({ ...before, hashes: { stub: "abc" } })).toContain("stand-in");
      // Codex review: a real round can't pass by losing its record
      expect(aiProblems({ ...before, hashes: {} })).toEqual(["an AI round without its models' record"]);
      expect(modelsLine({ designs: DESIGNS })).toBeNull();
    });

    it("without every task's model, a run per mode that shows a model answering, or with a host no provider has, it fails", () => {
      const base = real();
      expect(aiProblems({ ...base, ai: { ...base.ai, routing: { summary: "openai/gpt-6-luna" } } })).toEqual(["a real-model round without the model each task ran on"]);
      expect(aiProblems({ ...base, ai: { ...base.ai, hosts: ["evil.example"] } })).toContain("a real-model round without its providers' hosts");
      expect(aiProblems({ ...base, ai: { ...base.ai, runs: { lumen: [run("light")] } } })).toEqual(["lumen dark: no record of the models' run"]);
      // Codex review: an empty run is no evidence
      expect(aiProblems({ ...base, ai: { ...base.ai, runs: { lumen: [run("light"), { mode: "dark" }] } } })).toEqual(["lumen dark: the run's record shows no model answering"]);
      expect(aiProblems({ ...base, ai: { ...base.ai, runs: { lumen: [run("light"), run("dark", ["api.groq.com"])] } } })).toEqual(["lumen dark: reached api.groq.com, not a provider in use"]);
      expect(aiProblems({ ...base, ai: { ...base.ai, models: "gpt" } })).toEqual(["round.json names unknown models: gpt"]);
    });

    it("plan 214: What matters' set runs real models too: its record is checked as the AI set's, and its stub brief is whole", () => {
      const wm = (over: object = {}) => real({ set: "whatmatters", screens: SETS.whatmatters.screens, shots: shotFiles("whatmatters"), ...over });
      expect(aiProblems(wm())).toEqual([]);
      expect(modelsLine(wm())).toContain("openai/gpt-6-luna");
      const base = wm();
      expect(aiProblems({ ...base, ai: { ...base.ai, runs: { lumen: [run("light")] } } })).toEqual(["lumen dark: no record of the models' run"]);
      expect(aiProblems(wm({ ai: undefined, hashes: {} }))).toEqual(["an AI round without its models' record"]);
      // a seeded round may ask the models nothing new (plan 214's code review); an unseeded one can't
      const quiet = { ...run("dark", []), usage: { byTask: {}, total: { requests: 0, usd: 0 } } };
      const seeded = wm({ hashes: { seed: "abc" } });
      expect(aiProblems({ ...seeded, ai: { ...seeded.ai, runs: { lumen: [run("light"), quiet] } } })).toEqual([]);
      expect(aiProblems({ ...base, ai: { ...base.ai, runs: { lumen: [run("light"), quiet] } } })).toEqual(["lumen dark: the run's record shows no model answering"]);
      expect(aiProblems({ ...seeded, ai: { ...seeded.ai, runs: { lumen: [run("light"), run("dark", ["api.groq.com"])] } } })).toEqual(["lumen dark: reached api.groq.com, not a provider in use"]);
      const brief = readFileSync(join(import.meta.dirname, "brief-wm.md"), "utf8");
      expect(briefFor(brief, "stub")).toContain("local stand-in");
    });

    it("a round.json holding a loaded key, of any shape, or anything shaped like one, fails, and the summary never repeats it", () => {
      const shaped = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV";
      expect(aiProblems(real({ note: shaped }))).toContain("round.json holds something shaped like an API key");
      expect(aiProblems({ designs: DESIGNS, note: "sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345" })).toEqual(["round.json holds something shaped like an API key"]);
      // a JEV key has no shape we know: it's caught as the loaded key it is
      const jev = "jev_FAKEjevKEYforTHEgateTEST0123";
      expect(aiProblems({ designs: DESIGNS, note: jev })).toEqual([]);
      expect(aiProblems({ designs: DESIGNS, note: jev }, [jev])).toEqual(["round.json holds something shaped like an API key"]);
      // Codex review: what the gate writes from round.json is redacted
      const leaked = real();
      leaked.ai.routing = { ...PRO_ROUTING, summary: shaped };
      expect(modelsLine(leaked)).not.toContain(shaped);
      leaked.ai.routing = { ...PRO_ROUTING, summary: jev };
      expect(modelsLine(leaked, [jev])).not.toContain(jev);
    });
  });
});
