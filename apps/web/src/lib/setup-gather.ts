import { boxIn, ghostOf, parts, px, scaleOf, type Kind } from "~/lib/setup-ghosts";

/**
 * Plan 543, the site's hero film (plan 403) on the live picture: the emails that need an answer lift out of the Inbox one
 * after another, the rest falls back, and each goes to its place in "What matters", turning into its line. "What matters" is
 * there from the start, under copies; its own lines take over from the cards where they land.
 */

/** ms from its start: the first lifts, then the next ones; they go, the feed's first line first; the title; the last line */
const LIFT = { at: 160, each: 230, for: 340 };
const GO = { at: 1100, each: 150, for: 640 };
const TITLE = { at: 1560, for: 260 };
const REST = { at: 2060, for: 240 };
const END = REST.at + REST.for;

/** the sidebar's rows make room for "What matters", which takes the selection */
const ROOM = { at: 1220, for: 320 };

/** a row's fill in its row (thread-row's ROW_SHAPE): the card is what's filled */
const INSET = { left: 6, right: 8, y: 1 };
const LIFTED = { x: 10, scale: 1.05 };
/** carried: it leaves as gently as it lands */
const CARRY = "cubic-bezier(0.55, 0, 0.15, 1)";
const SETTLE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** one thing's whole run, by the film's clock: `[ms, how it is then, how it goes on from there]` */
type Beat = [at: number, frame: Keyframe, easing?: string];
const track = (beats: Beat[]): Keyframe[] => {
  const [first, last] = [beats[0]!, beats.at(-1)!];
  return [...(first[0] > 0 ? [[0, first[1]] as Beat] : []), ...beats, ...(last[0] < END ? [[END, last[1]] as Beat] : [])].map(([at, frame, easing = "linear"]) => ({ ...frame, easing, offset: at / END }));
};
const CLOCK = { duration: END, easing: "linear" };
/** (a part of a copy keeps its end: it goes with the copy) */
const COPY = { ...CLOCK, fill: "both" as const };

const box = (className: string) => {
  const el = document.createElement("div");
  el.className = className;
  return el;
};
/** a still copy with nothing to be found by */
function still(el: HTMLElement, at: Parameters<typeof ghostOf>[1]) {
  const ghost = ghostOf(el, at);
  for (const x of [ghost, ...ghost.querySelectorAll("*")]) x.removeAttribute("data-testid");
  ghost.style.transform = "none";
  return ghost;
}

/** the sidebar's rows, by what they say */
const nav = (scope: HTMLElement) => new Map(parts(scope, "nav > :not(.contents), nav > .contents > *").map((el) => [el.textContent, el]));

export const gather: Kind = (scope) => {
  const scale = scaleOf(scope);
  const places = new Map([...nav(scope)].map(([said, el]) => [said, el.getBoundingClientRect().top / scale]));
  const panes = parts(scope, ":scope > *").map((el) => ({ side: el.tagName === "ASIDE", ghost: still(el, boxIn(scope, el, scale)) }));
  const rows = new Map(
    parts(scope, "[role=option][data-thread-id]").map((row) => {
      const face = row.querySelector<HTMLElement>("[data-row-avatar]");
      const at = boxIn(scope, row, scale);
      return [row.dataset.threadId!, { at, copy: still(row, { ...at, left: -INSET.left, top: -INSET.y }), face: face && { at: boxIn(row, face, scale), copy: still(face, { left: 0, top: 0, width: face.offsetWidth, height: face.offsetHeight }) } }];
    }),
  );
  return (play, add) => {
    // all that's measured, before anything is added: one layout
    const real = parts(scope, "[data-row-id][data-thread-id]");
    const lines = real.flatMap((line) => {
      const row = rows.get(line.dataset.threadId!);
      const tile = line.querySelector<HTMLElement>("[data-testid=wm-tile] > *");
      return row ? [{ id: line.dataset.threadId!, line, row, to: boxIn(scope, line, scale), tile: tile && boxIn(line, tile, scale) }] : [];
    });
    // (one that matters isn't in the Inbox in view: nothing to tell)
    if (!lines.length || lines.length < real.length) return;
    const sidebar = [...nav(scope)].map(([said, el]) => {
      const was = places.get(said);
      return { el, moved: was === undefined ? null : px(was - el.getBoundingClientRect().top / scale) };
    });

    for (const { side, ghost } of panes) {
      add(ghost, scope);
      for (const { id } of lines) for (const x of ghost.querySelectorAll<HTMLElement>(`[role=option][data-thread-id="${id}"]`)) x.style.visibility = "hidden";
      play(ghost, track(side ? [[ROOM.at - 1, { opacity: 1 }], [ROOM.at, { opacity: 0 }]] : [[LIFT.at + 200, { opacity: 1 }], [GO.at - 200, { opacity: 0.45 }], [GO.at, { opacity: 0.45 }], [GO.at + 320, { opacity: 0 }]]), CLOCK);
    }

    // (the sidebar has no ground of its own, so only one of the two is ever seen; its rows start where the old ones were)
    for (const side of parts(scope, ":scope > aside")) play(side, track([[ROOM.at - 1, { opacity: 0 }], [ROOM.at, { opacity: 1 }]]), CLOCK);
    for (const { el, moved } of sidebar) {
      if (moved === null) play(el, track([[ROOM.at + ROOM.for * 0.4, { opacity: 0 }], [ROOM.at + ROOM.for, { opacity: 1 }]]), CLOCK);
      else if (moved) play(el, track([[ROOM.at, { translate: `0 ${moved}px` }, SETTLE], [ROOM.at + ROOM.for, { translate: "0 0" }]]), CLOCK);
    }

    const down = [...lines].sort((a, b) => a.row.at.top - b.row.at.top);
    // the first to go is over the others: it may pass them
    [...lines].reverse().forEach(({ id, line, row, to, tile }) => {
      const lift = LIFT.at + down.findIndex((x) => x.id === id) * LIFT.each;
      const lifted = lift + LIFT.for;
      const go = GO.at + lines.findIndex((x) => x.id === id) * GO.each;
      const there = go + GO.for;
      const from = { left: row.at.left + INSET.left, top: row.at.top + INSET.y, width: row.at.width - INSET.left - INSET.right, height: row.at.height - 2 * INSET.y };

      const card = box("rounded-(--row-radius)");
      card.dataset.setupGhost = card.dataset.setupGather = id;
      card.setAttribute("aria-hidden", "true");
      card.inert = true;
      // (its size is its own business: nothing outside it is laid out again as it widens)
      Object.assign(card.style, { contain: "layout size", position: "absolute", left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
      const shadow = box("absolute inset-0 rounded-[inherit] shadow-popover");
      const paper = box("absolute inset-0 overflow-hidden rounded-[inherit] bg-pane");
      const wash = box("absolute inset-0 bg-row-selected");
      const words = still(line, { left: 0, top: 0, width: to.width, height: to.height });
      paper.append(wash, row.copy, words);
      card.append(shadow, paper);
      add(card, scope);

      const at = (x: number, y: number, size: { width: number; height: number }): Keyframe => ({ translate: `${px(x)}px ${px(y)}px`, width: `${size.width}px`, height: `${size.height}px` });
      play(card, track([[lift, at(0, 0, from), SETTLE], [lifted, at(LIFTED.x, 0, from)], [go, at(LIFTED.x, 0, from), CARRY], [there, at(to.left - from.left, to.top - from.top, to)]]), CLOCK);
      play(card, track([[lift, { scale: 1 }, SETTLE], [lifted, { scale: LIFTED.scale }], [go, { scale: LIFTED.scale }, CARRY], [there, { scale: 1 }]]), CLOCK);
      play(shadow, track([[lift, { opacity: 0 }], [lifted, { opacity: 1 }], [go + GO.for * 0.5, { opacity: 1 }], [there, { opacity: 0 }]]), COPY);
      play(wash, track([[lift, { clipPath: "inset(0 100% 0 0)", opacity: 1 }, SETTLE], [lifted, { clipPath: "inset(0)", opacity: 1 }], [go + GO.for * 0.35, { clipPath: "inset(0)", opacity: 1 }], [there, { clipPath: "inset(0)", opacity: 0 }]]), COPY);
      play(row.copy, track([[go + GO.for * 0.05, { opacity: 1 }], [go + GO.for * 0.4, { opacity: 0 }]]), COPY);
      play(words, track([[go + GO.for * 0.34, { opacity: 0 }], [go + GO.for * 0.7, { opacity: 1 }]]), COPY);
      // the face stays, whoever's words are beside it
      if (row.face && tile) {
        const [a, b] = [row.face.at, tile];
        for (const x of [...row.copy.querySelectorAll<HTMLElement>("[data-row-avatar]"), ...words.querySelectorAll<HTMLElement>("[aria-hidden]")]) x.style.visibility = "hidden";
        const face = row.face.copy;
        face.style.transformOrigin = "0 0";
        paper.append(face);
        play(face, track([[go, { transform: `translate(${px(a.left - INSET.left)}px, ${px(a.top - INSET.y)}px) scale(1)` }, CARRY], [there, { transform: `translate(${b.left}px, ${b.top}px) scale(${b.width / a.width})` }]]), COPY);
      }
      // its own line is there when the card is
      play(line, track([[there - 1, { opacity: 0 }], [there, { opacity: 1 }]]), CLOCK);
    });

    for (const title of parts(scope, "[data-setup-gathers=title]")) play(title, track([[TITLE.at, { opacity: 0 }], [TITLE.at + TITLE.for, { opacity: 1 }]]), CLOCK);
    for (const rest of parts(scope, "[data-setup-gathers=rest]")) play(rest, track([[REST.at, { opacity: 0 }], [END, { opacity: 1 }]]), CLOCK);
  };
};
