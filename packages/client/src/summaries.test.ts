import { describe, expect, it } from "vitest";
import { nextShownUnread, summarizable, summarySources, type ShownUnread } from "./summaries";

const m = (id: number, isRead: boolean, o: { isSent?: boolean; isTrash?: boolean } = {}) => ({ id, isRead, isSent: o.isSent ?? false, isTrash: o.isTrash ?? false, isSpam: false, isDraft: false });

describe("plan 279's start of what a showing drew unread (moved for every host, plan 380)", () => {
  it("is the run after the last message that's yours or read; an earlier copy drawn unread wins within a showing", () => {
    let kept: ShownUnread | undefined = nextShownUnread(undefined, [m(1, true), m(2, true), m(3, false)], true);
    expect(kept).toEqual({ id: 3, count: 3 });
    kept = nextShownUnread(kept, [m(1, true), m(2, false), m(3, false)], false);
    expect(kept).toEqual({ id: 2, count: 3 });
    // read by the opening: it holds
    expect(nextShownUnread(kept, [m(1, true), m(2, true), m(3, true)], false)).toBe(kept);
  });

  it("your own unread message is never it, nor trash; a new showing with nothing unread keeps nothing once mail arrived", () => {
    expect(nextShownUnread(undefined, [m(1, true), m(2, false, { isSent: true })], true)).toBeUndefined();
    expect(nextShownUnread(undefined, [m(1, false, { isTrash: true }), m(2, true)], true)).toBeUndefined();
    const kept = { id: 2, count: 2 };
    expect(nextShownUnread(kept, [m(1, true), m(2, true)], true)).toBe(kept);
    expect(nextShownUnread(kept, [m(1, true), m(2, true), m(3, true)], true)).toBeUndefined();
    // mail that arrived during the showing, after what was read in it, starts afresh
    expect(nextShownUnread(kept, [m(1, true), m(2, true), m(3, false)], false)).toEqual({ id: 3, count: 3 });
  });

  it("offers a summary only outside spam and trash; its sources change with a body or the trash", () => {
    expect(summarizable({ inSpam: false, inTrash: false, hasSpam: false })).toBe(true);
    expect([summarizable({ inSpam: true, inTrash: false, hasSpam: false }), summarizable({ inSpam: false, inTrash: true, hasSpam: false }), summarizable({ inSpam: false, inTrash: false, hasSpam: true }), summarizable(undefined)]).toEqual([false, false, false, false]);
    const a = summarySources([{ id: 1, bodyState: "pending", isTrash: false }] as never);
    expect(summarySources([{ id: 1, bodyState: "full", isTrash: false }] as never)).not.toBe(a);
  });
});
