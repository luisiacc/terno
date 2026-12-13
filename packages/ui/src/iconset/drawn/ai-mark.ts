/**
 * Plan 447: Terno's AI mark, "Quadrant" (Astra's, the owner's pick): two opposite quarters of a circle and a dot in the
 * open one. Hugeicons' node shape, so `icon()` draws it with the design's line; each shape names its part, so a later
 * animation reaches it without a new drawing, scoped to its own control (`[data-thinking] [data-part=dot]`, never every
 * mark on the page; Summarize's page wears one too). Shapes stay the svg's own children: the design's line reaches only
 * those (globals.css). To turn or scale a part on its own: `transform-box: fill-box; transform-origin: center`.
 */
export default [
  ["path", { d: "M4 12A8 8 0 0 1 12 4V12H4Z", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "data-part": "quarter-start", key: "0" }],
  ["path", { d: "M12 12H20A8 8 0 0 1 12 20V12Z", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "data-part": "quarter-end", key: "1" }],
  // filled, its stroke off (the svg's would draw round it): it keeps its size in every style
  ["circle", { cx: "17.5", cy: "6.5", r: "1.85", fill: "currentColor", stroke: "none", "data-part": "dot", key: "2" }],
] as const;
