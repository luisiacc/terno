/**
 * Plan 447: Summarize's own glyph (plan 162), Hugeicons' AiContentGenerator01 page and lines, its corner given to the AI
 * mark (drawn/ai-mark.ts) where its sparkle was: the page's edges and the last two lines stop short to make room, so the
 * mark is large enough to read at 16 px. The mark's parts keep their names.
 */
export default [
  ["path", { d: "M11 21C7.22876 21 5.34315 21 4.17157 19.8284C3 18.6569 3 16.7712 3 13V10C3 6.22876 3 4.34315 4.17157 3.17157C5.34315 2 7.22876 2 11 2H12C15.7712 2 17.6569 2 18.8284 3.17157C20 4.34315 20 6.22876 20 10V11.5", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "data-part": "page", key: "0" }],
  ["path", { d: "M7.5 7H15.5M7.5 11.5H13M7.5 16H10", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "data-part": "lines", key: "1" }],
  ["path", { d: "M12.5 17.25A4.75 4.75 0 0 1 17.25 12.5V17.25H12.5Z", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "data-part": "quarter-start", key: "2" }],
  ["path", { d: "M17.25 17.25H22A4.75 4.75 0 0 1 17.25 22V17.25Z", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "data-part": "quarter-end", key: "3" }],
  // filled, its stroke off (the svg's would draw round it and swell it)
  ["circle", { cx: "20.4", cy: "14.1", r: "1.2", fill: "currentColor", stroke: "none", "data-part": "dot", key: "4" }],
] as const;
