/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Plan 15: sizes, families and radii come from the design (the shared scale,
 * the radius ladder, the type roles), so no surface silently ignores it. Raw
 * pixel radii above 4 px and font families are refused in app and UI code;
 * pixel text sizes only for the few fixed-purpose micro labels below.
 */
const ROOT = join(import.meta.dirname, "../../../..");
const SCANNED = ["packages/ui/src", "apps/web/src"];
const EXEMPT = [/\/designs\//, /\/themes\//, /\.test\.tsx?$/, /\.generated\.css$/];

/** file → pixel text sizes it may use, and why */
const TEXT_PX: Record<string, string[]> = {
  // plan 125: BoardUI's initials in the 20 px avatar
  "packages/ui/src/components/avatar.tsx": ["10px"],
  // the 7 px file type on an attachment's glyph, the 10 px "auto" mark and suggestion key
  "apps/web/src/components/reader.tsx": ["7px", "10px"],
  // the 10 px quote toggle
  "apps/web/src/components/inline-draft.tsx": ["10px"],
  // the Style cards' mini-mocks (a picture of a window, not text to read)
  "apps/web/src/components/settings/appearance-tab.tsx": ["10px"],
  // first run's Style specimens: one size in all of them, each design's own scale would make them uneven
  "apps/web/src/components/first-run.tsx": ["22px"],
  // the print preview draws the document at its own scale
  "apps/web/src/components/print-sheet.tsx": ["12.5px"],
  // the HTML mail blocked-content note matches the mail's own size
  "apps/web/src/components/mail-body.tsx": ["11.5px"],
  // the report preview is a monospace dump
  "apps/web/src/components/diag/report-preview.tsx": ["11px"],
};

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .map((f) => join(dir, f))
    .filter((f) => /\.(tsx?|css)$/.test(f) && !EXEMPT.some((re) => re.test(f)));
}

function scan(): string[] {
  const hits: string[] = [];
  for (const dir of SCANNED) {
    for (const file of files(dir)) {
      const rel = relative(ROOT, join(ROOT, file));
      readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
          for (const m of line.matchAll(/rounded(?:-[a-z]{1,2})?-\[(\d+(?:\.\d+)?)px\]/g)) if (Number(m[1]) > 4) hits.push(`${rel}:${i + 1} radius ${m[0]}: use the ladder (rounded-md…) or calc() on it`);
          for (const m of line.matchAll(/text-\[(\d+(?:\.\d+)?px)\]/g)) if (!TEXT_PX[rel]?.includes(m[1]!)) hits.push(`${rel}:${i + 1} text size ${m[0]}: use the scale (text-xs…) or a type role`);
          for (const m of line.matchAll(/font-\[(?:family-name:)?[^\]]*\]|font-family:/g)) hits.push(`${rel}:${i + 1} font family ${m[0]}: use font-sans, font-mono or a type role`);
        });
    }
  }
  return hits;
}

/**
 * Plan 54: focus-visible: is gated on Tab navigation, so it may only paint focus (a ring, an outline, a border, a
 * shadow, the stacking that keeps a ring unclipped). Anything that makes a control appear (opacity, visibility,
 * display, size) uses the ungated focus-reveal: so a focused control never vanishes when a shortcut clears the flag.
 */
/** file → why a gated focus-visible: style other than a ring is still only focus paint there */
const FOCUS_PAINT: Record<string, string> = {
  // the resize handle's bar is its focus ring
  "apps/web/src/components/pane-handle.tsx": "the bar is the handle's focus ring",
  // the ring goes on the hover shape, which is inset from the row's own box
  "apps/web/src/components/drafts-strip.tsx": "the hover shape carries the ring",
  // plan 443: the Accounts heading's fill sits taller than its line, and its ring goes on that shape
  "apps/web/src/components/accounts-heading.tsx": "the hover shape carries the ring",
  // the offer lines' ×: a 24 px target, the 16 px disc drawn inside it carries the ring (plan 433, rating round 2)
  "apps/web/src/components/composer/offer-line.tsx": "the drawn disc carries the ring",
  // a list moved through with the arrows: the focused option's fill is where the keyboard is, as a menu's is
  "apps/web/src/components/search-help.tsx": "the focused option's fill is the focus",
};

function gatedReveals(): string[] {
  const hits: string[] = [];
  for (const dir of SCANNED) {
    for (const file of files(dir).filter((f) => /\.tsx?$/.test(f))) {
      const rel = relative(ROOT, join(ROOT, file));
      readFileSync(join(ROOT, file), "utf8").split("\n").forEach((line, i) => {
        for (const m of line.matchAll(/(?<![\w-])(?:(?:group|peer)-)?focus-visible(?:\/[\w-]+)?:([\w[\]/.%-]+)/g)) {
          if (!/^(ring|outline|border|shadow|z-|underline$)/.test(m[1]!) && !FOCUS_PAINT[rel]) hits.push(`${rel}:${i + 1} ${m[0]}: focus-visible: only paints focus; reveal with focus-reveal:`);
        }
      });
    }
  }
  return hits;
}

describe("focus styles (plan 54)", () => {
  it("gated focus-visible: utilities only paint focus; reveals use focus-reveal:", () => {
    expect(gatedReveals()).toEqual([]);
  });
});

describe("placeholders", () => {
  it("a field's placeholder takes the placeholder ink (or plan 465's on the sidebar), never the secondary text's", () => {
    const hits = SCANNED.flatMap((dir) =>
      files(dir).flatMap((file) =>
        readFileSync(join(ROOT, file), "utf8").split("\n").flatMap((line, i) => (/placeholder:text-(?!(?:sidebar-)?placeholder\b)/.test(line) ? [`${file}:${i + 1}`] : [])),
      ),
    );
    expect(hits).toEqual([]);
  });
});

describe("designs reach every surface (plan 15)", () => {
  it("no raw pixel radii above 4 px, font families or unlisted pixel text sizes outside designs", () => {
    expect(scan()).toEqual([]);
  });
});

/**
 * Plan 460 (Codex review #6): Tailwind 4's scale-*, rotate-* and translate-* set the separate `scale`, `rotate` and
 * `translate` properties, so a transition that lists `transform` doesn't animate them: the press, the turn or the slide
 * snaps. A transition list naming `transform` beside one of those utilities (within a few lines: one cn() call) has to
 * name the property itself.
 */
function transformOnly(): string[] {
  const hits: string[] = [];
  for (const dir of SCANNED) {
    for (const file of files(dir)) {
      const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/transition-\[([^\]]*)\]/g)) {
          const listed = m[1]!.split(",");
          if (!listed.includes("transform")) continue;
          const near = lines.slice(Math.max(0, i - 3), i + 4).join("\n");
          for (const prop of ["scale", "rotate", "translate"]) {
            if (!listed.includes(prop) && new RegExp(`(?:^|[\\s":])-?${prop}-(?:[xy]-)?[\\w[.(/-]`).test(near)) hits.push(`${file}:${i + 1} ${m[0]} moves ${prop}-*: list ${prop}`);
          }
        }
      });
    }
  }
  return hits;
}

describe("transitions name what moves (plan 460)", () => {
  it("a scale-, rotate- or translate- utility is never transitioned through `transform` alone", () => {
    expect(transformOnly()).toEqual([]);
  });
});

/**
 * Plan 460 (Codex review #8): `transition-all` faded a control dimming as it became unavailable; a list naming its
 * properties has to name opacity where the control dims (disabled:, data-disabled: opacity-*), or the dim snaps.
 */
function dimsUnfaded(): string[] {
  const hits: string[] = [];
  for (const dir of SCANNED) {
    for (const file of files(dir)) {
      readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!/(?:^|[\s"])(?:data-)?disabled:opacity-/.test(line)) return;
          for (const m of line.matchAll(/transition-\[([^\]]*)\]/g)) if (!m[1]!.split(",").includes("opacity")) hits.push(`${file}:${i + 1} ${m[0]} dims when disabled: list opacity`);
        });
    }
  }
  return hits;
}

describe("an unavailable control dims smoothly (plan 460)", () => {
  it("a transition list beside disabled:opacity-* names opacity", () => {
    expect(dimsUnfaded()).toEqual([]);
  });
});
