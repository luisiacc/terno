import { onboardingSample } from "@terno/client/onboarding-sample";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// the row's surroundings as plain stand-ins: the test reads the elements a render returns, nothing is mounted
let fontScale = 1;
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Text: "Text", View: "View", useWindowDimensions: () => ({ fontScale }) }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push() {} }) }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
let boot: { settings: { phonePreviewLines: 0 | 1 | 2; phoneSenderLine?: "above" | "below"; phoneSwipeRight?: string; phoneSwipeLeft?: string } } | null = null;
vi.mock("../lib/boot", () => ({ useBoot: () => boot }));
vi.mock("../lib/use-day", () => ({ useDay: () => undefined }));
vi.mock("../theme", () => ({ usePalette: () => ({ swipe: { read: "fill:read", archive: "fill:archive", trash: "fill:trash", back: "fill:back", star: "fill:star", more: "fill:more" }, ink: "ink", inkRead: "inkRead", byline: "byline", snippet: "snippet", unread: "unread", mark: "mark" }), markOf: () => "", metrics: { gutter: 20, cardInset: 16, face: 40 } }));
vi.mock("./avatar", () => ({ Avatar: "Avatar", colorOf: () => 1 }));
vi.mock("./icon", () => ({ Icon: "Icon" }));
vi.mock("./context-row", () => ({ ContextRow: "ContextRow" }));
vi.mock("./menu-store", () => ({ useOwnedMenu: () => () => {} }));
vi.mock("./row-surface", () => ({ RowStill: "RowStill", RowCard: "RowCard" }));
vi.mock("./swipe-row", () => ({ SwipeRow: "SwipeRow" }));
// plan 477 §6: the dot drawn as a plain view with its style (its motion is unread-dot's)
vi.mock("./unread-dot", () => ({ UnreadDot: "View" }));
// each act told apart by its glyph (its name), and what a swipe runs is heard (plan 455, Codex's critique, 10)
const actOn = vi.fn();
vi.mock("./thread-menu", () => ({ ACT: new Proxy({}, { get: (_, a) => ({ icon: "archive", label: a === "notSpam" ? "actions.notSpam" : a === "trash" ? "actions.trash" : "actions.archive" }) }), actIcon: (_: unknown, a: string) => `icon:${a}`, actOn: (...a: unknown[]) => actOn(...a), threadMenu: () => [{ key: "markRead", label: "Read" }] }));
vi.mock("./row-text", async (actual) => {
  const m = await actual<typeof import("./row-text")>();
  return { ...m, threadRowText: vi.fn(m.threadRowText) };
});

const { ThreadRow, ThreadRowStill, ThreadRowView } = await import("./thread-row");
const { threadRowText } = await import("./row-text");
const { rowMatchOf } = await import("@terno/core");

/** the elements under `node`, depth first */
function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

describe("a conversation row (plan 386)", () => {
  it("works out its words once a render, for its name and its look alike (Astra's code review, 5)", () => {
    const thread = onboardingSample().inbox[0]!;
    vi.mocked(threadRowText).mockClear();
    const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
    const tree = render({ thread, tab: "mail", first: true });
    const view = [...elements(tree)].find((e) => e.type === ThreadRowView)!;
    // the look drawn as the list would: its own render must not ask again
    elements(ThreadRowView(view.props as Parameters<typeof ThreadRowView>[0])).next();
    expect(threadRowText).toHaveBeenCalledTimes(1);
    const row = [...elements(tree)].find((e) => e.type === "ContextRow")!;
    expect(row.props.label).toBe(threadRowText(thread).label);
  });
});

describe("a conversation as a card (plan 454)", () => {
  const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
  const thread = { ...onboardingSample().inbox[0]!, unread: true };
  const place = { view: "inbox", query: "", folder: null, categoryId: null, reviewCategoryId: null };
  const dotStart = (view: ReactElement<Record<string, unknown>>) => {
    const dot = [...elements(ThreadRowView(view.props as Parameters<typeof ThreadRowView>[0]))].find((e) => e.type === "View" && Object.assign({}, ...[e.props.style].flat() as object[]).position === "absolute")!;
    return Object.assign({}, ...[dot.props.style].flat() as object[]).start as number;
  };

  it("with `card` the row, its swipe and all, is inside a card; its surface is told, and the dot sits in the card's margin", () => {
    const tree = render({ thread, tab: "mail", first: false, card: true, acts: { place, list: {} } }) as ReactElement<Record<string, unknown>>;
    expect(tree.type).toBe("RowCard");
    const all = [...elements(tree)];
    expect(all.find((e) => e.type === "ContextRow")!.props.card).toBe(true);
    // the Back gesture's edge is the screen's, not the card's (Codex's critique, 1)
    expect(all.find((e) => e.type === "SwipeRow")!.props.inset).toBe(20);
    const view = all.find((e) => e.type === ThreadRowView)!;
    expect(view.props.inset).toBe(16);
    expect(dotStart(view)).toBe(-(16 + 7) / 2);
  });

  it("without, a row as before: no card, the gutter's dot", () => {
    const tree = render({ thread, tab: "mail", first: false, acts: { place, list: {} } }) as ReactElement<Record<string, unknown>>;
    expect(tree.type).toBe("SwipeRow");
    const all = [...elements(tree)];
    expect(all.find((e) => e.type === "ContextRow")!.props.card).toBe(false);
    expect(tree.props.inset).toBe(0);
    expect(dotStart(all.find((e) => e.type === ThreadRowView)!)).toBe(-(20 + 7) / 2);
  });

  it("the picture (Settings') draws the same card, at the margin it's given", () => {
    const still = ThreadRowStill({ thread, first: false, card: true, cardMargin: 12 }) as ReactElement<Record<string, unknown>>;
    expect([still.type, still.props.margin]).toEqual(["RowCard", 12]);
    expect([...elements(still)].find((e) => e.type === "RowStill")!.props.card).toBe(true);
    expect((ThreadRowStill({ thread, first: false }) as ReactElement).type).toBe("RowStill");
  });
});

describe("a conversation row's swipe (plan 399)", () => {
  it("slides off only where its list takes it out, never on a page with no list (Astra's code review, 2)", () => {
    const thread = onboardingSample().inbox[0]!;
    const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
    const place = { view: "inbox", query: "", folder: null, categoryId: null, reviewCategoryId: null };
    const swipe = (list: object | null) => [...elements(render({ thread, tab: "mail", first: true, acts: { place, list } }))].find((e) => e.type === "SwipeRow")!.props as { leading: { leaves: boolean }; trailing: { leaves: boolean } };
    const listed = swipe({});
    expect([listed.leading.leaves, listed.trailing.leaves]).toContain(true);
    const unlisted = swipe(null);
    expect([unlisted.leading.leaves, unlisted.trailing.leaves]).toEqual([false, false]);
  });
});

describe("a conversation row's preview lines (plan 423)", () => {
  const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
  /** the row as the list draws it with the phone's setting at `lines` (null: no bootstrap yet) */
  const drawn = (lines: 0 | 1 | 2 | null) => {
    boot = lines === null ? null : { settings: { phonePreviewLines: lines } };
    const thread = { ...onboardingSample().inbox[0]!, snippet: "Can we move it to Thursday?" };
    const tree = render({ thread, tab: "mail", first: true });
    boot = null;
    const view = [...elements(tree)].find((e) => e.type === ThreadRowView)!;
    const texts = [...elements(ThreadRowView(view.props as Parameters<typeof ThreadRowView>[0]))].filter((e) => e.type === "Text");
    const snippet = texts.find((e) => e.props.children === thread.snippet);
    const label = [...elements(tree)].find((e) => e.type === "ContextRow")!.props.label as string;
    return { snippet, label, thread };
  };

  it("draws the snippet in as many lines as the setting says, and none at all at None", () => {
    expect(drawn(1).snippet?.props.numberOfLines).toBe(1);
    expect(drawn(2).snippet?.props.numberOfLines).toBe(2);
    expect(drawn(0).snippet).toBeUndefined();
  });

  it("starts at two lines before the bootstrap is read, as the rows always had", () => {
    expect(drawn(null).snippet?.props.numberOfLines).toBe(2);
  });

  it("says the preview to VoiceOver only when it shows (Codex's critique, 4)", () => {
    const none = drawn(0);
    expect(none.label).not.toContain(none.thread.snippet);
    expect(none.label).toContain(none.thread.subject);
    expect(drawn(1).label).toContain(none.thread.snippet);
  });
});

describe("a conversation row at one size, the sender above or below (plan 427)", () => {
  const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
  const base = onboardingSample().inbox[0]!;
  /** the row as a list draws it with the phone's sender line at `sender` (undefined: not set yet) */
  const drawn = (over: Partial<typeof base>, sender?: "above" | "below", lines: 0 | 1 | 2 = 2, first = true) => {
    boot = { settings: { phonePreviewLines: lines, ...(sender ? { phoneSenderLine: sender } : {}) } };
    const thread = { ...base, snippet: "Can we move it to Thursday?", subject: "Thursday", fromName: "Maya Chen", ...over };
    const tree = render({ thread, tab: "mail", first, acts: undefined });
    boot = null;
    const view = [...elements(tree)].find((e) => e.type === ThreadRowView)!;
    const look = ThreadRowView(view.props as Parameters<typeof ThreadRowView>[0]) as ReactElement<{ children: ReactNode[] }>;
    // the row's blocks top to bottom: the sender line, the subject, the preview, in the order drawn
    const blocks = (look.props.children as ReactNode[]).filter(isValidElement) as ReactElement<Record<string, unknown>>[];
    const order = blocks.map((b) => {
      const texts = [...elements(b)].filter((e) => e.type === "Text").map((e) => e.props.children);
      return texts.includes(thread.fromName) ? "sender" : texts.flat().includes(thread.subject) ? "subject" : texts.includes(thread.snippet) ? "preview" : "?";
    });
    const all = [...elements(look)];
    const text = (s: string) => all.find((e) => e.type === "Text" && ([e.props.children].flat() as unknown[]).includes(s))!;
    return { order, all, text, tree, thread, blocks };
  };

  it("puts the sender line on top unless the setting says the bottom (on top before it's read)", () => {
    expect(drawn({}, "above").order).toEqual(["sender", "subject", "preview"]);
    expect(drawn({}, "below").order).toEqual(["subject", "preview", "sender"]);
    expect(drawn({}).order).toEqual(["sender", "subject", "preview"]);
    expect(drawn({}, "below", 0).order).toEqual(["subject", "sender"]);
  });

  it("draws no empty preview line for a message with no text (Neon's critique, 7)", () => {
    expect(drawn({ snippet: "  " }, "below").order).toEqual(["subject", "sender"]);
    expect(drawn({ snippet: "" }, "above").order).toEqual(["sender", "subject"]);
  });

  it("draws subject and sender at one size and in one ink (the owner, 2026-12-13), the preview a point smaller and lighter", () => {
    const { text, thread } = drawn({ unread: true }, "above");
    const style = (s: string) => Object.assign({}, ...([text(s).props.style].flat(3).filter(Boolean) as object[])) as { fontSize: number; color: string; fontWeight?: string };
    expect(style(thread.subject).fontSize).toBe(15);
    expect(style(thread.fromName).fontSize).toBe(15);
    expect(style(thread.snippet).fontSize).toBe(14);
    expect([style(thread.subject).color, style(thread.fromName).color, style(thread.snippet).color]).toEqual(["ink", "ink", "snippet"]);
    expect(style(thread.subject).fontWeight).toBe("600");
    const read = drawn({ unread: false }, "above");
    const readStyle = (s: string) => Object.assign({}, ...([read.text(s).props.style].flat(3).filter(Boolean) as object[])) as { color: string; fontWeight?: string };
    expect([readStyle(read.thread.subject).color, readStyle(read.thread.subject).fontWeight]).toEqual(["inkRead", undefined]);
    // a read row's name follows its subject's ink too, never the date's quieter one
    expect(readStyle(read.thread.fromName).color).toBe("inkRead");
  });

  it("shows the count as a bare number only past one message, the paperclip only with attachments", () => {
    const many = drawn({ messageCount: 6, hasAttachments: true });
    expect(many.all.some((e) => e.type === "Text" && e.props.children === "6")).toBe(true);
    expect(many.all.filter((e) => e.type === "Icon").map((e) => e.props.name)).toEqual(["attachment"]);
    const one = drawn({ messageCount: 1, hasAttachments: false });
    expect(one.all.some((e) => e.type === "Text" && e.props.children === "1")).toBe(false);
    expect(one.all.some((e) => e.type === "Icon")).toBe(false);
  });

  it("marks unread with one dot, on the first line whichever it is, and a faint hairline over every row but the first", () => {
    // a live row keeps its dot drawn while read (plan 477 §6, `unread` false): only an unread one shows
    const isDot = (e: ReactElement<Record<string, unknown>>) => e.type === "View" && e.props.unread !== false && ([e.props.style].flat() as { backgroundColor?: string }[]).some((s) => s?.backgroundColor === "unread");
    // dots per block, top to bottom: one, in the first block only (Astra's plan 427 code review, 3)
    const perBlock = (r: ReturnType<typeof drawn>) => r.blocks.map((b) => [...elements(b)].filter(isDot).length);
    expect(perBlock(drawn({ unread: true }, "above"))).toEqual([1, 0, 0]);
    expect(perBlock(drawn({ unread: true }, "below"))).toEqual([1, 0, 0]);
    expect(perBlock(drawn({ unread: true }, "below", 0))).toEqual([1, 0]);
    expect(perBlock(drawn({ unread: true }, "above", 0))).toEqual([1, 0]);
    expect(perBlock(drawn({ unread: false }, "below"))).toEqual([0, 0, 0]);
    // the row's surface draws the hairline unless it's first, a conversation's own (the owner, 2026-12-13)
    const surface = (first: boolean) => [...elements(drawn({}, "above", 2, first).tree)].find((e) => e.type === "ContextRow")!.props;
    expect([surface(true).first, surface(false).first, surface(false).hair]).toEqual([true, false, "text"]);
  });

  it("gives the paperclip and date a line of their own under the name and its count at the accessibility text sizes (Astra's plan 427 code review, 1)", () => {
    // the sender line's rows: [what's on its first row, what's on its second]
    const rows = (r: ReturnType<typeof drawn>) => {
      const line = r.blocks[r.order.indexOf("sender")]!;
      const inner = [...elements(line)].filter((e) => e !== line && e.type === "View" && [...elements(e)].some((x) => x.type === "Avatar" || x.type === "Icon"));
      const words = (e: ReactElement<Record<string, unknown>>) => [...elements(e)].filter((x) => x.type === "Text" || x.type === "Icon").map((x) => (x.type === "Icon" ? "clip" : x.props.children));
      return inner.length ? inner.map(words) : [words(line)];
    };
    const over = { messageCount: 12, hasAttachments: true, unread: true };
    const date = (r: ReturnType<typeof drawn>) => r.text(r.thread.fromName) && [...elements(r.blocks[r.order.indexOf("sender")]!)].filter((x) => x.type === "Text").at(-1)!.props.children;
    const one = drawn(over, "above");
    expect(rows(one)).toEqual([["Maya Chen", "12", "clip", date(one)]]);
    // beside the name it keeps one line and never gives way
    const beside = [...elements(one.blocks[one.order.indexOf("sender")]!)].filter((x) => x.type === "Text").at(-1)!;
    expect([beside.props.numberOfLines, Object.assign({}, ...([beside.props.style].flat(2).filter(Boolean) as object[])).flexShrink]).toEqual([1, 0]);
    fontScale = 1.65;
    try {
      for (const sender of ["above", "below"] as const) {
        const r = drawn(over, sender);
        expect(rows(r)).toEqual([["Maya Chen", "12"], ["clip", date(r)]]);
        // under the name, a long date wraps rather than be cut off at a card's narrower edge (Codex's code review of plan 454, 1)
        const when = [...elements(r.blocks[r.order.indexOf("sender")]!)].filter((x) => x.type === "Text").at(-1)!;
        expect(when.props.numberOfLines).toBe(2);
        expect(Object.assign({}, ...([when.props.style].flat(2).filter(Boolean) as object[]))).toMatchObject({ flexShrink: 1 });
        // the dot stays on the first line: the name's row when the sender leads
        if (sender === "above") expect([...elements(r.blocks[0]!)].filter((e) => e.type === "View" && ([e.props.style].flat() as { backgroundColor?: string }[]).some((s) => s?.backgroundColor === "unread"))).toHaveLength(1);
      }
    } finally {
      fontScale = 1;
    }
  });
});

describe("a search result's marks (plan 428)", () => {
  const thread = { ...onboardingSample().inbox[0]!, fromName: "Ana Ruiz", subject: "Invoice for March", snippet: "The invoice is attached, Ana" };
  /** the marked words the view draws, in order */
  const marks = (query: string | null, over: Partial<typeof thread> = {}) => {
    const t = { ...thread, ...over };
    const match = query ? rowMatchOf(query) : null;
    const view = ThreadRowView({ thread: t, text: threadRowText(t, 2, match ? { match } : null), match });
    return [...elements(view)].filter((e) => e.type === "Text" && (e.props.style as { backgroundColor?: string } | undefined)?.backgroundColor === "mark").map((e) => e.props.children);
  };

  it("marks the query's words where the row shows them: the sender's name, the subject, the line under it", () => {
    expect(marks("invoice")).toEqual(["Invoice", "invoice"]);
    expect(marks("ana")).toEqual(["Ana", "Ana"]);
    expect(marks("from:ana")).toEqual(["Ana"]);
  });

  it("a pasted address marks the whole sender, the one being typed too, and not a row it's only a recipient of", () => {
    expect(marks("Ana@Example.com ", { fromEmail: "ana@example.com" })).toEqual(["Ana Ruiz"]);
    expect(marks("ana@exa", { fromEmail: "ana@example.com" })).toEqual(["Ana Ruiz"]);
    expect(marks("ana@example.com ", { fromEmail: "bob@example.com" })).toEqual([]);
    // no name: the address it shows is marked
    expect(marks("from:ana@example.com", { fromName: "", fromEmail: "ana@example.com" })).toEqual(["ana@example.com"]);
  });

  it("the live row: its question's marks reach the view, its excerpt the line and VoiceOver alike (Codex code review, 8)", () => {
    const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
    const match = rowMatchOf("budget")!;
    const tree = render({ thread, tab: "mail", match, excerpt: "We went over the budget." });
    const view = [...elements(tree)].find((e) => e.type === ThreadRowView)!;
    expect(view.props.match).toBe(match);
    expect((view.props.text as { preview: { text: string } }).preview.text).toBe("We went over the budget.");
    const label = [...elements(tree)].find((e) => e.type === "ContextRow")!.props.label as string;
    expect(label).toContain("We went over the budget.");
  });

  it("a long subject starts near its match, so the match isn't cut off (Codex code review, 1); VoiceOver reads it whole", () => {
    const long = { ...thread, subject: "Quarterly planning notes for the whole team, with the budget" };
    const text = threadRowText(long, 2, { match: rowMatchOf("budget")! });
    expect(text.subject.startsWith("…")).toBe(true);
    expect(text.subject.indexOf("budget")).toBeLessThanOrEqual(21);
    expect(text.label).toContain(long.subject);
  });

  it("never marks the row's own No subject, and draws plain text with no search", () => {
    expect(marks("no", { subject: "", snippet: "" })).toEqual([]);
    const view = ThreadRowView({ thread, text: threadRowText(thread), match: null });
    expect([...elements(view)].some((e) => e.type === "Text" && e.props.children === thread.snippet)).toBe(true);
  });
});


describe("a conversation row's website icon (plan 445)", () => {
  const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
  /** what the row's avatar is told: may it ask for the sender's icon */
  const icon = (props: object, over: object = {}) => {
    const thread = { ...onboardingSample().inbox[0]!, person: false, ...over };
    const view = [...elements(render({ thread, tab: "mail", first: true, ...props }))].find((e) => e.type === ThreadRowView)!;
    return [...elements(ThreadRowView(view.props as Parameters<typeof ThreadRowView>[0]))].find((e) => e.type === "Avatar")!.props.icon;
  };

  it("asks only where its list opts in: Mail's lists do, a person's page doesn't (Codex's review, 9)", () => {
    expect(icon({ icons: true })).toBe(true);
    expect(icon({})).toBe(false);
  });

  it("never for spam, nor for someone writing as a person", () => {
    for (const over of [{ inSpam: true }, { hasSpam: true }, { spamHeld: true }, { person: true }]) expect(icon({ icons: true }, over), JSON.stringify(over)).toBe(false);
  });
});

describe("each way swipes what Settings → Swipes set (plan 455)", () => {
  const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
  const inbox = { view: "inbox", query: "", folder: null, categoryId: null, reviewCategoryId: null };
  const sample = { ...onboardingSample().inbox[0]!, unread: true, starred: false, inInbox: true, inTrash: false, inSpam: false };
  type Act = { color: string; icon: string; label: string; leaves: boolean; destructive: boolean; run: () => void } | null;
  const swipe = (o: { right?: string; left?: string; thread?: object; place?: object; list?: object | null } = {}) => {
    boot = { settings: { phonePreviewLines: 2, phoneSwipeRight: o.right, phoneSwipeLeft: o.left } as never };
    const tree = render({ thread: { ...sample, ...o.thread }, tab: "mail", first: true, acts: { place: { ...inbox, ...o.place }, list: o.list === undefined ? {} : o.list } }) as ReactElement<Record<string, unknown>>;
    boot = null;
    const all = [...elements(tree)];
    const row = all.find((e) => e.type === "SwipeRow")!.props as { id: string; leading: Act; trailing: Act; more: unknown };
    return { ...row, context: all.find((e) => e.type === "ContextRow")!.props };
  };

  it("by default, as before: Read leading, Archive trailing that takes the row out", () => {
    const { leading, trailing } = swipe();
    expect([leading!.icon, leading!.color, leading!.label, leading!.leaves]).toEqual(["icon:markRead", "fill:read", "Read", false]);
    expect([trailing!.icon, trailing!.color, trailing!.leaves]).toEqual(["icon:archive", "fill:archive", true]);
  });

  it("by default in Trash and Spam, as before: Restore and Not spam trailing, on the way back's fill (Codex's code review, 6)", () => {
    const trash = swipe({ thread: { inTrash: true, inInbox: false }, place: { view: "trash" } });
    expect([trash.trailing!.icon, trash.trailing!.label, trash.trailing!.color, trash.leading!.label]).toEqual(["icon:moveToInbox", "Restore", "fill:back", "Read"]);
    const spam = swipe({ thread: { inSpam: true, inInbox: false }, place: { view: "spam" } });
    expect([spam.trailing!.icon, spam.trailing!.label, spam.trailing!.color]).toEqual(["icon:notSpam", "Not spam", "fill:back"]);
    // archived: Delete, red
    const archived = swipe({ thread: { inInbox: false }, place: { view: "archive" } });
    expect([archived.trailing!.label, archived.trailing!.color, archived.trailing!.destructive]).toEqual(["Delete", "fill:trash", true]);
    // swapped, Restore leads (plan revision 5)
    expect(swipe({ right: "archive", thread: { inTrash: true, inInbox: false }, place: { view: "trash" } }).leading!.label).toBe("Restore");
  });

  it("swapped, each side does the other's act, and runs it on this conversation", () => {
    actOn.mockClear();
    const { leading, trailing } = swipe({ right: "archive", left: "read" });
    expect([leading!.icon, leading!.leaves, trailing!.icon, trailing!.leaves]).toEqual(["icon:archive", true, "icon:markRead", false]);
    leading!.run();
    trailing!.run();
    expect(actOn.mock.calls.map((c) => [(c[0] as { id: number }).id, c[1]])).toEqual([[sample.id, "archive"], [sample.id, "markRead"]]);
  });

  it("Delete is red and firm; Star is its own fill and word, Unstar once starred", () => {
    const { leading, trailing } = swipe({ right: "star", left: "trash" });
    expect([leading!.color, leading!.label, leading!.destructive]).toEqual(["fill:star", "Star", false]);
    expect([trailing!.color, trailing!.destructive, trailing!.leaves]).toEqual(["fill:trash", true, true]);
    expect(swipe({ right: "star", thread: { starred: true } }).leading!.label).toBe("Unstar");
  });

  it("Star leaves the lists it takes a row out of, and nothing leaves a search or a page with no list (Codex's critique, 6)", () => {
    expect(swipe({ right: "star", thread: { starred: true }, place: { view: "starred" } }).leading!.leaves).toBe(true);
    expect(swipe({ right: "star", place: { inboxPart: "newsletters" } }).leading!.leaves).toBe(true);
    expect(swipe({ right: "star" }).leading!.leaves).toBe(false);
    expect(swipe({ left: "archive", place: { query: "invoice" } }).trailing!.leaves).toBe(false);
    expect(swipe({ left: "archive", list: null }).trailing!.leaves).toBe(false);
  });

  it("None takes that way's swipe away; the menu and VoiceOver's acts stay", () => {
    const { leading, trailing, context } = swipe({ right: "none", left: "none" });
    expect([leading, trailing]).toEqual([null, null]);
    expect(context.menu).toEqual([{ key: "markRead", label: "Read" }]);
    expect(context.actions).toEqual([{ name: "markRead", label: "Read" }]);
  });

  it("a change of the settings is a new swipe (an open row never keeps a side that's gone: Codex's critique, 3); a value it doesn't know is the default", () => {
    expect(swipe().id).toBe(`${sample.id}:read:archive`);
    expect(swipe({ left: "none" }).id).toBe(`${sample.id}:read:none`);
    expect(swipe({ right: "snooze" }).id).toBe(`${sample.id}:read:archive`);
  });
});
