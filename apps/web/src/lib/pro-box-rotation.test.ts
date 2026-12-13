// @vitest-environment jsdom
/** Plan 334: the Pro box's rotation, its stored state and the hour of being seen. */
import { describe, expect, it, vi } from "vitest";

// the module reads motion settings (appearance), which look at the system's preferences as they load
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {}, connectionVersion: 1 } }));
const { bank, due, nextShown, parseRotation, PRO_BOX_MESSAGES, rotate, ROTATE_AFTER_MS, shownMessage } = await import("./pro-box-rotation");

const HOUR = ROTATE_AFTER_MS;

describe("the Pro box's rotation (plan 334)", () => {
  it("starts on the user's unread count, then the owner's lead, “What matters”, goes in order and wraps", () => {
    expect(PRO_BOX_MESSAGES.slice(0, 2)).toEqual(["unread", "whatMatters"]);
    let r = parseRotation(null);
    expect(r).toEqual({ id: "unread", seen: 0 });
    const seen: string[] = [];
    for (let i = 0; i < PRO_BOX_MESSAGES.length; i++) seen.push((r = rotate({ ...r, seen: HOUR })).id);
    expect(seen).toEqual([...PRO_BOX_MESSAGES.slice(1), "unread"]);
    expect(r.seen).toBe(0);
  });

  it("is due after an hour seen, adding stretches up to the hour and never less than nothing", () => {
    let r = parseRotation(null);
    r = bank(r, 40 * 60_000);
    expect(due(r)).toBe(false);
    r = bank(r, -5_000);
    expect(r.seen).toBe(40 * 60_000);
    r = bank(r, 19 * 60_000);
    expect(due(r)).toBe(false);
    // a sleep while focused finishes the hour at most
    r = bank(r, 10 * HOUR);
    expect(r).toEqual({ id: "unread", seen: HOUR });
    expect(due(r)).toBe(true);
  });

  it("reads anything malformed, unknown or out of range as the first message with nothing banked", () => {
    // plan 432: "ask" was a message until Ask got its own row in the footer: stored, it starts over
    for (const raw of ["", "{", "null", "[]", '{"id":"gone","seen":5}', '{"id":"ask","seen":5}', '{"i":2,"seen":5}', '{"id":"replies","seen":-1}', '{"id":"replies","seen":"9"}', '{"id":"replies"}']) {
      expect(parseRotation(raw), raw).toEqual({ id: "unread", seen: 0 });
    }
    // a stored id survives a reorder; too much banked is the hour
    expect(parseRotation('{"id":"replies","seen":120}')).toEqual({ id: "replies", seen: 120 });
    expect(parseRotation(`{"id":"replies","seen":${10 * HOUR}}`)).toEqual({ id: "replies", seen: HOUR });
    expect(parseRotation('{"id":"replies","seen":1e999}')).toEqual({ id: "unread", seen: 0 });
  });

  it("skips a message that can't show now: the unread count without enough unread mail", () => {
    const fewUnread = (id: string) => id !== "unread";
    expect(shownMessage("unread", fewUnread)).toBe("whatMatters");
    expect(shownMessage("replies", fewUnread)).toBe("replies");
    expect(nextShown("digest", fewUnread)).toBe("whatMatters");
    expect(nextShown("digest")).toBe("unread");
    expect(rotate({ id: "digest", seen: HOUR }, fewUnread)).toEqual({ id: "whatMatters", seen: 0 });
  });
});
