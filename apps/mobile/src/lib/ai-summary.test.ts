import type { RpcLike } from "@terno/client/rpc";
import type { AiSummary } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeEngine as engine, settle } from "../test/fake-engine";
import { SummaryCard } from "./ai-summary";

beforeAll(() => setLocale("en", en));

const summary = (text: string) => ({ threadId: 7, summary: text, items: [], provider: "fake", model: "demo", generatedAt: 1 }) as AiSummary;
let n = 0;
const card = (rpc: RpcLike, since?: number) => new SummaryCard(rpc, 7, { uuid: () => `r${++n}`, since: () => since });

describe("the reader's summary card (plan 380 §4)", () => {
  it("shows what's stored, and writes nothing more", async () => {
    const { rpc, calls } = engine({ "ai.summaries.get": () => ({ state: "ready", summary: summary("Signed by Friday") }) });
    const c = card(rpc);
    c.open("1:full:0");
    await settle();
    expect(c.state).toEqual({ kind: "ready", summary: summary("Signed by Friday") });
    expect(calls.map((x) => x.method)).toEqual(["ai.summaries.get"]);
  });

  it("with none, or an out-of-date one, writes it, from where the showing's unread mail began", async () => {
    let done!: (v: unknown) => void;
    const { rpc, calls } = engine({ "ai.summaries.get": () => ({ state: "stale" }), "ai.summarize": () => new Promise((r) => (done = r)) });
    const c = card(rpc, 3);
    c.open("1:full:0");
    await settle();
    expect(c.state).toEqual({ kind: "writing" });
    expect(calls.at(-1)).toMatchObject({ method: "ai.summarize", params: { threadId: 7, since: 3 } });
    done({ status: "ready", summary: summary("New") });
    await settle();
    expect(c.state).toEqual({ kind: "ready", summary: summary("New") });
  });

  it("says nothing while the text is downloading, and writes it once the body is here", async () => {
    let first = true;
    const { rpc, calls } = engine({ "ai.summaries.get": () => ({ state: "none" }), "ai.summarize": () => (first ? ((first = false), { status: "waitingBody" }) : { status: "ready", summary: summary("Now") }) });
    const c = card(rpc);
    c.open("1:pending:0");
    await settle();
    expect(c.state).toEqual({ kind: "nothing" });
    c.changed("1:full:0");
    await settle();
    expect(calls.filter((x) => x.method === "ai.summarize")).toHaveLength(2);
    expect(c.state).toEqual({ kind: "ready", summary: summary("Now") });
  });

  it("a failure says one line, with Try Again; the automatic one's failure is said without writing", async () => {
    let fail = true;
    const { rpc } = engine({ "ai.summaries.get": () => ({ state: "none" }), "ai.summarize": () => (fail ? Promise.reject(new Error("boom")) : { status: "ready", summary: summary("Fine") }) });
    const c = card(rpc);
    c.open("1:full:0");
    await settle();
    expect(c.state).toEqual({ kind: "failed", message: "Couldn’t summarize this conversation." });
    fail = false;
    c.retry();
    await settle();
    expect(c.state).toEqual({ kind: "ready", summary: summary("Fine") });

    const auto = engine({ "ai.summaries.get": () => ({ state: "failed" }) });
    const d = card(auto.rpc);
    d.open("1:full:0");
    await settle();
    expect(d.state.kind).toBe("failed");
    expect(auto.calls.map((x) => x.method)).toEqual(["ai.summaries.get"]);
  });

  it("a stop it didn't ask for, or no AI set up, says nothing", async () => {
    const { rpc } = engine({ "ai.summaries.get": () => ({ state: "none" }), "ai.summarize": () => Promise.reject(Object.assign(new Error("x"), { details: { aiErrorKind: "not_configured" } })) });
    const c = card(rpc);
    c.open("1:full:0");
    await settle();
    expect(c.state).toEqual({ kind: "nothing" });
  });

  it("follows aiSummary for its own conversation while open, and nothing after it's closed", async () => {
    let stored: unknown = { state: "none" };
    const { rpc, emit, listening, calls } = engine({ "ai.summaries.get": () => stored, "ai.summarize": () => ({ status: "waitingBody" }) });
    const c = card(rpc);
    c.open("1:full:0");
    await settle();
    stored = { state: "ready", summary: summary("Made elsewhere") };
    emit("aiSummary", { threadId: 8 });
    await settle();
    expect(c.state).toEqual({ kind: "nothing" });
    emit("aiSummary", { threadId: 7 });
    await settle();
    expect(c.state).toEqual({ kind: "ready", summary: summary("Made elsewhere") });
    c.close();
    expect(listening("aiSummary")).toBe(0);
    const before = calls.length;
    c.changed("2:full:0");
    c.retry();
    await settle();
    expect(calls.length).toBe(before);
  });

  it("an older read never replaces what a newer one showed", async () => {
    const reads: ((v: unknown) => void)[] = [];
    const { rpc } = engine({ "ai.summaries.get": () => new Promise((r) => reads.push(r)) });
    const c = card(rpc);
    c.open("1:full:0");
    c.changed("2:full:0");
    reads[1]!({ state: "ready", summary: summary("Newer") });
    await settle();
    reads[0]!({ state: "ready", summary: summary("Older") });
    await settle();
    expect(c.state).toEqual({ kind: "ready", summary: summary("Newer") });
  });

  it("a body that came while it was written is seen when it's done: it doesn't stay blank (Astra's review, 8)", async () => {
    let first: ((v: unknown) => void) | null = null;
    const { rpc, calls } = engine({ "ai.summaries.get": () => ({ state: "none" }), "ai.summarize": () => (first === null ? new Promise((r) => (first = r)) : { status: "ready", summary: summary("Now") }) });
    const c = card(rpc);
    c.open("1:pending:0");
    await settle();
    c.changed("1:full:0");
    first!({ status: "waitingBody" });
    await settle();
    await settle();
    expect(calls.filter((x) => x.method === "ai.summarize")).toHaveLength(2);
    expect(c.state).toEqual({ kind: "ready", summary: summary("Now") });
  });
});
