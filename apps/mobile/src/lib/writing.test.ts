import type { RpcLike } from "@terno/client/rpc";
import { describe, expect, it, vi } from "vitest";

const background: ((s: string) => void)[] = [];
vi.mock("react-native", () => ({ AppState: { addEventListener: (_: string, l: (s: string) => void) => (background.push(l), { remove: () => background.splice(background.indexOf(l), 1) }) } }));
vi.mock("../ui/snack-store", () => ({ snack: { error: () => {} } }));

const { discardStuckWriting, putAwayWriting, stuckWriting, writingLists } = await import("./writing");

function fake(refuse = false) {
  const listeners = new Map<string, (v: unknown) => void>();
  const saves: unknown[] = [];
  const rpc = {
    call: vi.fn(async (m: string, p: { id: string; name: string }) => {
      if (m === "snippets.save" && refuse) throw new Error("Too long");
      if (m === "snippets.save") return (saves.push(p), { ...p, updatedAt: 2, createdAt: 1 });
      return [];
    }),
    on: (event: string, l: (v: unknown) => void) => (listeners.set(event, l), () => listeners.delete(event)),
  } as unknown as RpcLike;
  return { rpc, saves, emit: (e: string, v: unknown) => listeners.get(e)?.(v), listening: () => listeners.size };
}

describe("the phone's snippets and signatures (plan 382, Neon's review, 7)", () => {
  it("are one connection's; signatures follow their event; what waits saves on background and before a switch, then they're forgotten", async () => {
    const a = fake();
    const lists = writingLists(a.rpc);
    expect(writingLists(a.rpc)).toBe(lists);
    a.emit("signatures", [{ id: "g_1", name: "Work" }]);
    expect(lists.signatureCells.list.get()).toEqual([{ id: "g_1", name: "Work" }]);
    lists.snippets.beginEdit("s_1", null);
    lists.snippets.queueSave("s_1", { name: "Intro", bodyHtml: "", bodyText: "Hi", subject: "", to: "", cc: "", bcc: "" });
    for (const l of background) l("background");
    await new Promise((r) => setTimeout(r, 0));
    expect(a.saves).toHaveLength(1);
    lists.snippets.queueSave("s_1", { name: "Intro", bodyHtml: "", bodyText: "Hi there", subject: "", to: "", cc: "", bcc: "" });
    expect(await putAwayWriting()).toBe(true);
    expect(a.saves).toHaveLength(2);
    expect(a.listening()).toBe(0);
    expect(background).toHaveLength(0);
    // another connection: its own lists
    const b = fake();
    expect(writingLists(b.rpc)).not.toBe(lists);
    expect(writingLists(b.rpc).snippetCells.list.get()).toBeNull();
  });

  it("a new snippet whose first save is refused holds a switch until it's fixed or let go (Astra's review, 6)", async () => {
    const c = fake(true);
    const lists = writingLists(c.rpc);
    lists.snippets.beginEdit("s_2", null);
    lists.snippets.queueSave("s_2", { name: "Long", bodyHtml: "", bodyText: "x", subject: "", to: "", cc: "", bcc: "" });
    expect(await putAwayWriting()).toBe(false);
    expect(stuckWriting()).toBe("snippets");
    // what it wrote is kept, under its id, for its list to show
    expect(Object.keys(lists.snippetCells.unsaved.get())).toEqual(["s_2"]);
    discardStuckWriting();
    expect(stuckWriting()).toBeNull();
    expect(lists.snippetCells.unsaved.get()).toEqual({});
    expect(await putAwayWriting()).toBe(true);
  });
});
