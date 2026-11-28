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
