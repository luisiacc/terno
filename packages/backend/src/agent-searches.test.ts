import { describe, expect, it } from "vitest";
import { AgentSearches } from "./agent-searches";

const later = () => {
  let done!: () => void;
  const promise = new Promise<void>((r) => (done = r));
  return { promise, done };
};

describe("plan 299: an agent's searches run side by side", () => {
  it("runs up to the cap at once, then each waiting one in order as one ends", async () => {
    const gate = new AgentSearches(2);
    const started: number[] = [];
    const ends = [later(), later(), later()];
    const runs = ends.map((e, i) => gate.run("a", async () => { started.push(i); await e.promise; return i; }));
    await new Promise((r) => setTimeout(r, 0));
    expect(started).toEqual([0, 1]);
    ends[1]!.done();
    await expect(runs[1]).resolves.toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(started).toEqual([0, 1, 2]);
    ends[0]!.done();
    ends[2]!.done();
    await expect(Promise.all(runs)).resolves.toEqual([0, 1, 2]);
  });

  it("hands a turn to the oldest waiting search with its slot: one asked meanwhile waits too; past the bound one is refused (Codex code review #10)", async () => {
    const gate = new AgentSearches(1, 2);
    let running = 0, most = 0;
    const work = (hold: Promise<void>) => async () => { running++; most = Math.max(most, running); await hold; running--; };
    const first = later();
    const a = gate.run("a", work(first.promise));
    const b = gate.run("a", work(Promise.resolve()));
    const c = gate.run("a", work(Promise.resolve()));
    await expect(gate.run("a", work(Promise.resolve()))).rejects.toMatchObject({ code: "UNAVAILABLE" });
    first.done();
    await a;
    // asked in the moment the slot changed hands
    const d = gate.run("a", work(Promise.resolve()));
    await Promise.all([b, c, d]);
    expect(most).toBe(1);
  });

  it("keeps each session's turns apart, and a session that ends drops what hadn't started", async () => {
    const gate = new AgentSearches(1);
    const hold = later();
    const first = gate.run("a", () => hold.promise.then(() => "first"));
    const queued = gate.run("a", async () => "never");
    await expect(gate.run("b", async () => "other session")).resolves.toBe("other session");
    gate.disconnected("a");
    await expect(queued).rejects.toMatchObject({ code: "CANCELLED" });
    hold.done();
    await expect(first).resolves.toBe("first");
  });
});
