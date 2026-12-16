// @vitest-environment jsdom
/**
 * addToCategory's optimistic unread count: kept when the add succeeds,
 * reverted and re-read from the backend when it fails. With the RPC
 * client mocked.
 */
import type { ThreadSummary } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  return { handlers: {} as Record<string, (params: unknown) => Promise<unknown>>, calls: [] as string[] };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => {
      fake.calls.push(method);
      const h = fake.handlers[method];
      return h ? h(params) : Promise.resolve({});
    },
  },
}));

const { addToCategory, answerReview, fileAlways, filterNameOf, removeSenderFromCategory, setShowInInbox, undoFiled, useReviewWork } = await import("./categorize");
const { getApp, setApp, EMPTY_COUNTS } = await import("~/state/app");
const { useList } = await import("~/state/list");
const { groupKey, publishReviewGroups, unfoldedGroups } = await import("~/state/review-groups");
const { listKey, listRow, patchRows, reloadList } = await import("~/state/list");
const { unfoldGroup } = await import("~/lib/review");
const { registerUndo, undoLast, undoNow, useSnack } = await import("~/lib/snack");

const CAT = 7;
const row = (id: number, unread: boolean): ThreadSummary => ({ id, unread, categoryIds: [] }) as unknown as ThreadSummary;
/** these rows as the list on screen, after the move to its mailbox (another mailbox's rows go the moment it's left) */
const shows = (items: ThreadSummary[]) => useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), itemsKey: listKey() });

beforeEach(() => {
  fake.calls.length = 0;
  // plan 85: a removal asks which filters file there; none unless a test says so
  fake.handlers = { "filters.autoFor": async () => ({ filters: [] }) };
  const items = [row(1, true), row(2, true), row(3, false)];
  useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
  setApp({ counts: { ...EMPTY_COUNTS, categoryUnread: { [CAT]: 4 } } });
});

describe("addToCategory: unread counts", () => {
  it("bumps the category's unread count in the same frame", async () => {
    fake.handlers["categories.addThreads"] = async () => ({ added: 2, addedIds: [1, 2], batchId: 1 });
    const done = addToCategory(CAT, [1, 2, 3]);
    expect(getApp().counts.categoryUnread[CAT]).toBe(6);
    await done;
    expect(getApp().counts.categoryUnread[CAT]).toBe(6);
  });

  it("plan 483: an archived unread conversation isn't counted (the category's count is its Inbox's)", async () => {
    const items = [row(1, true), { ...row(2, true), inInbox: false }, row(3, false)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
    fake.handlers["categories.addThreads"] = async () => ({ added: 3, addedIds: [1, 2, 3], batchId: 1 });
    await addToCategory(CAT, [1, 2, 3]);
    expect(getApp().counts.categoryUnread[CAT]).toBe(5);
  });

  it("a rejected add takes the bump back and re-reads the real counts", async () => {
    let release!: () => void;
    const countsAsked = new Promise<void>((r) => (release = r));
    fake.handlers["categories.addThreads"] = async () => {
      throw new Error("refused");
    };
    fake.handlers["counts.get"] = async () => {
      release();
      return { ...EMPTY_COUNTS, categoryUnread: { [CAT]: 4 } };
    };
    await addToCategory(CAT, [1, 2]);
    // reverted at once, before the backend answers
    expect(getApp().counts.categoryUnread[CAT]).toBe(4);
    await countsAsked;
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.calls).toContain("counts.get");
    expect(getApp().counts.categoryUnread[CAT]).toBe(4);
  });

  it("if the counts can't be re-read either, the reverted value stands", async () => {
    fake.handlers["categories.addThreads"] = async () => {
      throw new Error("refused");
    };
    fake.handlers["counts.get"] = async () => {
      throw new Error("offline");
    };
    await addToCategory(CAT, [1]);
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp().counts.categoryUnread[CAT]).toBe(4);
  });

  it("a rejected add says so in the active language, with the reason", async () => {
    fake.handlers["categories.addThreads"] = async () => {
      throw new Error("refused");
    };
    await addToCategory(CAT, [1]);
    expect(useSnack.getState().current?.message).toBe("Couldn’t add: refused");
    setLocale("es", es);
    try {
      await addToCategory(CAT, [2]);
      expect(useSnack.getState().current?.message).toBe("No se pudo añadir: refused");
    } finally {
      setLocale("en", en);
    }
  });
});

describe("removeSenderFromCategory (plan 77): undo", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const undoCalls = () => fake.calls.filter((m) => m === "categorize.undo").length;
  const answer = () => {
    let release!: (v: unknown) => void;
    fake.handlers["categories.removeSender"] = () => new Promise((r) => (release = r));
    return (v: unknown) => release(v);
  };
  beforeEach(() => {
    setApp({ categories: [{ id: CAT, name: "Facturas" }] as never });
    const items = [1, 2, 3].map((id) => ({ ...row(id, false), fromEmail: id < 3 ? "recibos@rappi.com" : "x@y.com", categoryIds: [CAT] }));
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
    fake.handlers["categorize.undo"] = async () => ({ removed: 0, restored: 2 });
    fake.handlers["threads.list"] = async () => ({ items: [], nextCursor: null });
  });

  it("z right after the click undoes the removal once the backend names its batch", async () => {
    const release = answer();
    const done = removeSenderFromCategory(CAT, "recibos@rappi.com");
    undoLast();
    await settle();
    expect(undoCalls()).toBe(0);
    release({ batchId: 5, removed: [1, 2] });
    await done;
    await settle();
    expect(undoCalls()).toBe(1);
    // nothing left to offer: the progress snack went, no Undo button stayed
    expect(useSnack.getState().current?.action).toBeUndefined();
  });

  it("an action taken while it runs keeps z: the later answer doesn't take it over", async () => {
    const release = answer();
    const done = removeSenderFromCategory(CAT, "recibos@rappi.com");
    const later = vi.fn();
    registerUndo(later);
    release({ batchId: 5, removed: [1, 2] });
    await done;
    undoLast();
    await settle();
    expect(later).toHaveBeenCalledTimes(1);
    expect(undoCalls()).toBe(0);
  });

  it("a failure partway still offers Undo for what was done", async () => {
    fake.handlers["categories.removeSender"] = async () => {
      throw Object.assign(new Error("boom"), { details: { batchId: 9 } });
    };
    await removeSenderFromCategory(CAT, "recibos@rappi.com");
    const snack = useSnack.getState().current!;
    expect(snack.message).toBe("Couldn’t remove: boom");
    undoNow(snack.action!.undo!);
    await settle();
    expect(undoCalls()).toBe(1);
  });
});

describe("plan 80: answering from the Review list", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const ids = () => useList.getState().items.map((t) => t.id);
  beforeEach(() => {
    setApp({ categories: [{ id: CAT, name: "Facturas" }] as never, reviewCategoryId: CAT, selectedId: 1, counts: { ...EMPTY_COUNTS, categoryUnread: { [CAT]: 4 }, categorySuggestions: { [CAT]: 3 } } });
    shows([row(1, true), row(2, true), row(3, false)]);
    fake.handlers["categorize.suggestions"] = async () => ({ items: [] });
  });

  it("✓ files it as an accepted suggestion; the row leaves at once, the selection moves on, both counts move", async () => {
    let release!: (v: unknown) => void;
    fake.handlers["categories.addThreads"] = () => new Promise((r) => (release = r));
    const done = answerReview(1, CAT, true);
    expect(ids()).toEqual([2, 3]);
    expect(getApp().selectedId).toBe(2);
    expect(getApp().counts.categorySuggestions[CAT]).toBe(2);
    // the unread row joined the category's unread count, read before it left
    expect(getApp().counts.categoryUnread[CAT]).toBe(5);
    release({ added: 1, addedIds: [1], batchId: 4 });
    await done;
    expect(fake.calls).not.toContain("counts.get");
  });

  it("a failed answer brings the real counts and the list back", async () => {
    fake.handlers["categorize.feedback"] = async () => {
      throw new Error("refused");
    };
    fake.handlers["counts.get"] = async () => ({ ...EMPTY_COUNTS, categorySuggestions: { [CAT]: 3 } });
    await answerReview(2, CAT, false);
    await settle();
    expect(fake.calls).toEqual(expect.arrayContaining(["categorize.feedback", "counts.get", "categorize.suggestions"]));
    expect(getApp().counts.categorySuggestions[CAT]).toBe(3);
    expect(useSnack.getState().current?.message).toBe("Couldn’t save: refused");
  });
});

describe("plan 323: a folded To sort row answers for every thread it stands for", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const ids = () => useList.getState().items.map((t) => t.id);
  beforeEach(async () => {
    setApp({ categories: [{ id: CAT, name: "Facturas" }] as never, reviewCategoryId: CAT, selectedId: 1, checked: new Set(), counts: { ...EMPTY_COUNTS, categoryUnread: { [CAT]: 4 }, categorySuggestions: { [CAT]: 5 } } });
    fake.handlers["categorize.suggestions"] = async () => ({ items: [] });
    // the list's own ask for Review lands first: then the rows on screen, row 1 folding 2 and 4
    await settle();
    const items = [row(1, false), row(3, false)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
    publishReviewGroups(new Map([[1, { key: "k", rows: [row(1, false), row(2, true), row(4, true)] }]]));
  });

  it("✓ files all of them in one request; the row leaves, the counts move by all of them (the unread members too)", async () => {
    let asked: unknown;
    fake.handlers["categories.addThreads"] = async (p) => ((asked = p), { added: 3, addedIds: [1, 2, 4], batchId: 4 });
    const done = answerReview(1, CAT, true);
    expect(ids()).toEqual([3]);
    expect(getApp().selectedId).toBe(3);
    expect(getApp().counts.categorySuggestions[CAT]).toBe(2);
    expect(getApp().counts.categoryUnread[CAT]).toBe(6);
    await done;
    expect(asked).toMatchObject({ categoryId: CAT, threadIds: [1, 2, 4], source: "suggestion" });
  });

  it("× says no for all of them in one request", async () => {
    let asked: unknown;
    fake.handlers["categorize.reject"] = async (p) => ((asked = p), { ok: true });
    await answerReview(1, CAT, false);
    expect(asked).toEqual({ categoryId: CAT, threadIds: [1, 2, 4] });
    expect(fake.calls).not.toContain("categorize.feedback");
    expect(getApp().counts.categorySuggestions[CAT]).toBe(2);
  });

  it("an edit of the rows reaches the folded threads: what's read of them next is what it did (Codex code review #3)", () => {
    expect(listRow(2)?.starred).toBeFalsy();
    patchRows([1, 2, 4], (t) => ({ ...t, starred: true }));
    expect([1, 2, 4].map((id) => listRow(id)?.starred)).toEqual([true, true, true]);
    // a drop or the picker reads every thread of the row (Codex code review #2, #7)
    expect(listRow(4)?.id).toBe(4);
  });

  it("its account out of the all-accounts Inbox meanwhile: it answers for the open thread alone, no count moves (Codex code review #4)", async () => {
    setApp({ accounts: [{ id: 1, unified: false }] as never });
    useList.setState({ items: [{ ...row(1, false), accountId: 1 }, row(3, false)] });
    let asked: unknown;
    fake.handlers["categorize.feedback"] = async (p) => ((asked = p), { ok: true });
    await answerReview(1, CAT, false);
    expect(asked).toEqual({ threadId: 1, categoryId: CAT, verdict: "reject" });
    expect(getApp().counts.categorySuggestions[CAT]).toBe(5);
    setApp({ accounts: [] });
  });

  it("“N more” checks a checked group's threads once they're rows, and only if it's still checked (Codex code review #1)", async () => {
    const page = [row(1, false), row(2, true), row(3, false), row(4, true)];
    const look = { subject: "Receipt #1", fromEmail: "a@b.c", accountId: 1 };
    fake.handlers["categorize.suggestions"] = async () => ({ items: page.map((t) => ({ ...t, ...look, prediction: {} })) });
    const key = groupKey({ id: 1, ...look })!;
    publishReviewGroups(new Map([[1, { key, rows: [row(1, false), row(2, true), row(4, true)] }]]));
    setApp({ checked: new Set([1]) });
    const done = unfoldGroup(1);
    // nothing no row shows is selected meanwhile
    expect([...getApp().checked]).toEqual([1]);
    await done;
    expect([...getApp().checked].sort()).toEqual([1, 2, 4]);

    unfoldedGroups.byCategory = new Map();
    await reloadList();
    publishReviewGroups(new Map([[1, { key, rows: [row(1, false), row(2, true)] }]]));
    setApp({ checked: new Set([1]) });
    const later = unfoldGroup(1);
    setApp({ checked: new Set() });
    await later;
    expect([...getApp().checked]).toEqual([]);
  });

  it("the reader's chip on a thread no row holds answers it alone and moves no count (Codex critique #7)", async () => {
    let asked: unknown;
    fake.handlers["categorize.feedback"] = async (p) => ((asked = p), { ok: true });
    await answerReview(9, CAT, false);
    expect(asked).toEqual({ threadId: 9, categoryId: CAT, verdict: "reject" });
    expect(getApp().counts.categorySuggestions[CAT]).toBe(5);
    expect(ids()).toEqual([1, 3]);
  });
});

describe("plan 80: always add — one undo for the filter and the batch", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const scope = { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo" } as const;
  beforeEach(() => {
    setApp({ categories: [{ id: CAT, name: "Facturas" }] as never, reviewCategoryId: CAT, selectedId: 1 });
    fake.handlers["categorize.suggestions"] = async () => ({ items: [] });
  });

  it("files now, says future mail too; Undo takes back the filter first, then the batch", async () => {
    fake.handlers["categorize.apply"] = async (p) => {
      expect(p).toEqual({ categoryId: CAT, scope, always: true, filterName: "Uber · Tu recibo → Facturas" });
      return { added: 3, batchId: 8, filter: { id: 2, filterUndo: 5 }, filterFailed: false };
    };
    const order: string[] = [];
    fake.handlers["similar.undo"] = async (p) => (order.push(`filter ${(p as { filterUndo: number }).filterUndo}`), { restored: 0 });
    fake.handlers["categorize.undo"] = async (p) => (order.push(`batch ${(p as { batchId: number }).batchId}`), { removed: 3 });
    await fileAlways(CAT, scope, 1, "Uber · Tu recibo → Facturas");
    expect(useList.getState().items.map((t) => t.id)).not.toContain(1);
    const snack = useSnack.getState().current!;
    expect(snack.message).toBe("3 added to Facturas, future mail too");
    undoNow(snack.action!.undo!);
    await settle();
    expect(order).toEqual(["filter 5", "batch 8"]);
  });

  it("plan 81: a filter that was already on stays on, so its Undo only promises the filing; nothing new to file says what it did", async () => {
    fake.handlers["categorize.apply"] = async () => ({ added: 2, batchId: 8, filter: { id: 2, filterUndo: null }, filterFailed: false });
    fake.handlers["categorize.undo"] = async () => ({ removed: 2 });
    await fileAlways(CAT, { kind: "sender", email: "uber@uber.com" }, null, "x");
    const snack = useSnack.getState().current!;
    expect(snack.action!.name).toBe("Undo add to Facturas");
    undoNow(snack.action!.undo!);
    await settle();
    expect(fake.calls).not.toContain("similar.undo");

    fake.handlers["categorize.apply"] = async () => ({ added: 0, batchId: null, filter: { id: 3, filterUndo: 6 }, filterFailed: false });
    await fileAlways(CAT, { kind: "domain", domain: "acme.studio" }, null, "x");
    expect(useSnack.getState().current).toMatchObject({ message: "New mail like this will be added to Facturas", action: { name: "Undo, and stop adding future mail" } });
  });

  it("the filter's undo failing still undoes the batch; the retry redoes only the filter", async () => {
    fake.handlers["categorize.apply"] = async () => ({ added: 2, batchId: 8, filter: { id: 2, filterUndo: 5 }, filterFailed: false });
    let filterFails = true;
    const order: string[] = [];
    fake.handlers["similar.undo"] = async () => {
      order.push("filter");
      if (filterFails) throw new Error("disk full");
      return { restored: 0 };
    };
    fake.handlers["categorize.undo"] = async () => (order.push("batch"), { removed: 2 });
    await fileAlways(CAT, scope, 1, "x");
    const undo = useSnack.getState().current!.action!.undo!;
    undoNow(undo);
    await settle();
    expect(order).toEqual(["filter", "batch"]);
    expect(undo.state).toBe("ready");
    filterFails = false;
    undoNow(undo);
    await settle();
    expect(order).toEqual(["filter", "batch", "filter"]);
    expect(undo.state).toBe("done");
  });

  it("the filter failing keeps the mail filed and says so; a failure partway still offers Undo for its batch", async () => {
    fake.handlers["categorize.apply"] = async () => ({ added: 2, batchId: 8, filter: null, filterFailed: true });
    await fileAlways(CAT, scope, 1, "x");
    expect(useSnack.getState().current).toMatchObject({ message: "2 added to Facturas", description: "Couldn’t set up the rule for future mail. You can add it in Settings → Rules." });
    fake.handlers["categorize.apply"] = async () => {
      throw Object.assign(new Error("boom"), { details: { batchId: 9 } });
    };
    fake.handlers["categorize.undo"] = async () => ({ removed: 1 });
    await fileAlways(CAT, scope, 2, "x");
    const snack = useSnack.getState().current!;
    expect(snack.message).toBe("Couldn’t add: boom");
    undoNow(snack.action!.undo!);
    await settle();
    expect(fake.calls.filter((m) => m === "categorize.undo")).toHaveLength(1);
    expect(fake.calls).not.toContain("similar.undo");
  });
});

describe("plan 80: the filter's name", () => {
  it("fits the filter name cap: a long subject shortens, the category stays at the end", () => {
    const scope = { kind: "subject", email: "a@b.com", subject: "x".repeat(400) } as const;
    const name = filterNameOf(scope, "Rappi", "Facturas");
    expect([...name].length).toBeLessThanOrEqual(120);
    expect(name).toMatch(/^Rappi · x+… → Facturas$/);
    expect(filterNameOf({ kind: "sender", email: "a@b.com" }, null, "Facturas")).toBe("a@b.com → Facturas");
    // plan 81: the snackbar's domain and list lines name their filter by what they match, not the sender
    expect(filterNameOf({ kind: "domain", domain: "acme.studio" }, "Javier Ortiz", "Clientes")).toBe("@acme.studio → Clientes");
    expect(filterNameOf({ kind: "list", listId: "boletin.xataka.com" }, "Xataka", "Lecturas")).toBe("boletin.xataka.com → Lecturas");
    expect([...filterNameOf({ kind: "sender", email: "a@b.com" }, "y".repeat(300), "z".repeat(300))].length).toBeLessThanOrEqual(120);
  });

  it("a failure partway that already made the filter offers the one Undo for both", async () => {
    setApp({ categories: [{ id: CAT, name: "Facturas" }] as never, reviewCategoryId: CAT, selectedId: 1 });
    fake.handlers["categorize.suggestions"] = async () => ({ items: [] });
    fake.handlers["categorize.apply"] = async () => {
      throw Object.assign(new Error("boom"), { details: { batchId: null, filterUndo: 4 } });
    };
    await fileAlways(CAT, { kind: "sender", email: "a@b.com" }, 1, "x");
    const snack = useSnack.getState().current!;
    undoNow(snack.action!.undo!);
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.calls).toContain("similar.undo");
    expect(fake.calls).not.toContain("categorize.undo");
  });
});

describe("plan 83: a category hidden from the Inbox", () => {
  const LINKEDIN = 9;
  const cat = (showInInbox: boolean) => ({ id: LINKEDIN, name: "LinkedIn", color: "cyan" as const, position: 0, autoApply: true, showInInbox });
  const inbox = { view: "inbox" as const, categoryId: null, reviewCategoryId: null, folder: null, query: "", selectedId: null, scope: null, checked: new Set<number>() };
  const ids = () => useList.getState().items.map((t) => t.id);
  const rows = () => [row(1, true), { ...row(2, true), categoryIds: [LINKEDIN] }, row(3, false)];
  beforeEach(() => {
    setApp({ ...inbox, categories: [cat(true)] });
    shows(rows());
    fake.handlers["categories.update"] = async (p) => cat((p as { showInInbox: boolean }).showInInbox);
  });

  it("hiding it takes its loaded rows out of the Inbox once the backend has it; Undo shows it again", async () => {
    let answer!: () => void;
    const gate = new Promise<void>((r) => (answer = r));
    fake.handlers["categories.update"] = async (p) => (await gate, cat((p as { showInInbox: boolean }).showInInbox));
    const done = setShowInInbox(LINKEDIN, false);
    // nothing leaves before the backend says so (a refresh meanwhile would bring it back)
    expect(ids()).toEqual([1, 2, 3]);
    answer();
    expect(await done).toBe(true);
    expect(ids()).toEqual([1, 3]);
    expect(getApp().categories[0]!.showInInbox).toBe(false);
    expect(useSnack.getState().current?.message).toBe("LinkedIn is hidden from the Inbox");
    undoLast();
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp().categories[0]!.showInInbox).toBe(true);
  });

  it("anywhere but the plain Inbox (a category, a search) the rows stay", async () => {
    setApp({ query: "linkedin" });
    await setShowInInbox(LINKEDIN, false);
    expect(ids()).toEqual([1, 2, 3]);
    setApp({ ...inbox, categoryId: LINKEDIN, categories: [cat(true)] });
    shows(rows());
    await setShowInInbox(LINKEDIN, false);
    expect(ids()).toEqual([1, 2, 3]);
  });

  it("a refusal changes nothing and says why", async () => {
    fake.handlers["categories.update"] = async () => {
      throw new Error("gone");
    };
    expect(await setShowInInbox(LINKEDIN, false)).toBe(false);
    expect(ids()).toEqual([1, 2, 3]);
    expect(getApp().categories[0]!.showInInbox).toBe(true);
    expect(useSnack.getState().current?.message).toBe("Couldn’t change what the Inbox shows: gone");
  });

  it("a change of what the Inbox shows ends a select-all of it (its count was of other threads)", async () => {
    setApp({ scope: { scope: { kind: "view", view: "inbox" }, count: 3 } as never, checked: new Set([1]) });
    await setShowInInbox(LINKEDIN, false);
    expect(getApp().scope).toBeNull();
    expect(getApp().checked.size).toBe(0);
  });

  it("filing into a hidden category from the Inbox takes the rows out", async () => {
    setApp({ categories: [cat(false)] });
    fake.handlers["categories.addThreads"] = async () => ({ added: 1, addedIds: [1], batchId: 1 });
    await addToCategory(LINKEDIN, [1]);
    expect(ids()).toEqual([2, 3]);
  });
});

describe("plan 83 (Codex review): a refused filing into a hidden category keeps your place", () => {
  it("the rows and the open thread stay when the backend refuses", async () => {
    const items = [row(1, true), row(2, true), row(3, false)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
    setApp({ view: "inbox", categoryId: null, reviewCategoryId: null, folder: null, query: "", selectedId: 1, categories: [{ id: 9, name: "LinkedIn", color: "cyan", position: 0, autoApply: true, showInInbox: false }] });
    let refuse!: () => void;
    fake.handlers["categories.addThreads"] = () => new Promise((_, reject) => (refuse = () => reject(new Error("gone"))));
    fake.handlers["threads.list"] = async () => ({ items, nextCursor: null });
    const done = addToCategory(9, [1]);
    // nothing leaves before the backend has it
    expect(useList.getState().items.map((t) => t.id)).toEqual([1, 2, 3]);
    refuse();
    await done;
    expect(useList.getState().items.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(getApp().selectedId).toBe(1);
  });
});

describe("plan 192: Review's work on its way holds an emptied Review's countdown, till its rows are back", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  /** The list's reload, held till released. */
  const heldReload = () => {
    const waiting: (() => void)[] = [];
    let open = false;
    fake.handlers["categorize.suggestions"] = () => (open ? Promise.resolve({ items: [] }) : new Promise((r) => waiting.push(() => r({ items: [] }))));
    return () => {
      open = true;
      for (const r of waiting.splice(0)) r();
    };
  };
  beforeEach(() => {
    setApp({ categories: [{ id: CAT, name: "Facturas" }] as never, reviewCategoryId: CAT, selectedId: 1, counts: { ...EMPTY_COUNTS, categorySuggestions: { [CAT]: 3 } } });
    useReviewWork.setState({ pending: 0 });
  });

  it("a failed answer is Review's work until its row is back", async () => {
    fake.handlers["categorize.feedback"] = async () => {
      throw new Error("refused");
    };
    const release = heldReload();
    const done = answerReview(2, CAT, false);
    expect(useReviewWork.getState().pending).toBe(1);
    await settle();
    expect(useReviewWork.getState().pending).toBe(1);
    release();
    await done;
    expect(useReviewWork.getState().pending).toBe(0);
  });

  it("Add similar from Review is Review's work until it's filed and the list reloaded", async () => {
    let answer!: (v: unknown) => void;
    fake.handlers["categorize.apply"] = () => new Promise((r) => (answer = r));
    const release = heldReload();
    const done = fileAlways(CAT, { kind: "sender", email: "a@b.com" }, 1, "x");
    expect(useList.getState().items.map((t) => t.id)).not.toContain(1);
    expect(useReviewWork.getState().pending).toBe(1);
    answer({ added: 1, batchId: 3, filter: null, filterFailed: false });
    await settle();
    expect(useReviewWork.getState().pending).toBe(1);
    release();
    await done;
    expect(useReviewWork.getState().pending).toBe(0);
    // from anywhere else (no Review row left), it's not Review's
    fake.handlers["categorize.suggestions"] = async () => ({ items: [] });
    fake.handlers["categorize.apply"] = async () => ({ added: 0, batchId: null, filter: null, filterFailed: false });
    const elsewhere = fileAlways(CAT, { kind: "sender", email: "a@b.com" }, null, "x");
    expect(useReviewWork.getState().pending).toBe(0);
    await elsewhere;
  });

  it("an undo of a filing is done once the list has its rows back", async () => {
    fake.handlers["categorize.undo"] = async () => ({ removed: 1 });
    const release = heldReload();
    let finished = false;
    const done = undoFiled({ categoryId: CAT, addedIds: [], batchId: 4 }).then(() => (finished = true));
    await settle();
    expect(finished).toBe(false);
    release();
    await done;
    expect(finished).toBe(true);
  });
});
