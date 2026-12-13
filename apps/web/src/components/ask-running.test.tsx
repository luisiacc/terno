// @vitest-environment jsdom
/** Plan 446 (ask446-r02): a task's progress keeps one Stop, so a Stop with the keys keeps them as its steps come. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const rpc = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("~/rpc/connection", () => ({ client: { call: (method: string) => (rpc.calls.push(method), Promise.resolve({})), on: () => () => {} } }));
const { Running, choiceRows } = await import("./ask-page");
const { useAsk } = await import("~/lib/ask");

it("a focused Stop stays the one with the keys when the task's first step arrives, and its steps done stay as a trail", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const base = { requestId: "r1", question: "write to Caleb Reed saying the invoice is paid", text: "", chunks: [], older: null, searchingOlder: false };
  await act(async () => useAsk.setState({ running: base }));
  await act(async () => root.render(<Running />));
  const stop = host.querySelector<HTMLButtonElement>("[data-testid=ask-stop]")!;
  stop.focus();
  await act(async () => useAsk.setState({ running: { ...base, step: { phase: "understanding", words: null } } }));
  await act(async () => useAsk.setState({ running: { ...base, step: { phase: "writing", words: null }, done: [{ picked: "To Caleb Reed · caleb@reed.example" }, { phase: "understanding", words: null }] } }));
  // the same button, still focused: Return on it stops (it was swapped, and Return reached nothing)
  expect(host.querySelectorAll("[data-testid=ask-stop]")).toHaveLength(1);
  expect(host.querySelector("[data-testid=ask-stop]")).toBe(stop);
  expect(document.activeElement).toBe(stop);
  expect([...host.querySelectorAll("[data-testid=ask-step-done]")].map((p) => p.textContent?.trim())).toEqual(["Understanding your request"]);
  expect(host.querySelector("[data-testid=ask-looking]")!.textContent).toContain("Writing your draft…");
  // ask446-r03: what was chosen on the way stays above the steps
  expect([...host.querySelectorAll("[data-testid=ask-picked]")].map((p) => p.textContent?.trim())).toEqual(["To Caleb Reed · caleb@reed.example"]);
  await act(async () => stop.click());
  expect(rpc.calls).toContain("ai.cancel");
  await act(async () => root.unmount());
  host.remove();
});

it("a choice's box narrows its rows by any word of a row, and a full address is a row of its own where one may be typed (ask446-r03)", () => {
  const options = [
    { id: "o1", title: "Ricardo Flores", detail: "ricardo@flores.example" },
    { id: "o2", title: "Ricardo Flores", detail: "rflores@work.example" },
  ];
  const person = { kind: "person" as const, label: "ricardo", suggested: false, allowEmail: true, options, token: "t" };
  expect(choiceRows(person, "").options).toHaveLength(2);
  expect(choiceRows(person, "work").options.map((o) => o.id)).toEqual(["o2"]);
  expect(choiceRows(person, "ricardo FLORES").options).toHaveLength(2);
  // a name that fits none: no rows, and nothing sent in their place
  // words that fit none ask something else, as a row of its own, never silently in the choice's place
  expect(choiceRows(person, "isla ")).toEqual({ options: [], address: null, ask: "isla" });
  expect(choiceRows(person, " new@person.example ")).toEqual({ options: [], address: "new@person.example", ask: null });
  expect(choiceRows(person, "work").ask).toBeNull();
  // a whole address a row has is that row alone, never also one that contains it (Codex review)
  const au = { ...person, options: [{ id: "o1", title: "Sam", detail: "sam@work.com.au" }, { id: "o2", title: "Sam", detail: "sam@work.com" }] };
  expect(choiceRows(au, "SAM@work.com ")).toEqual({ options: [au.options[1]], address: null, ask: null });
  // which account or email: never an address
  expect(choiceRows({ ...person, kind: "from", allowEmail: false }, "new@person.example").address).toBeNull();
  const emails = [{ id: "o1", title: "Sprint 6 retro notes", detail: "Isla Shah", at: 1, snippet: "Could you take a look" }, { id: "o2", title: "Sprint 2 planning", detail: "Isla Shah", at: 2, snippet: "The call is at 10am" }];
  expect(choiceRows({ ...person, kind: "source", allowEmail: false, options: emails }, "planning").options.map((o) => o.id)).toEqual(["o2"]);
  expect(choiceRows({ ...person, kind: "source", allowEmail: false, options: emails }, "10am").options.map((o) => o.id)).toEqual(["o2"]);
});

it("a task declined: its request back in the box, selected, to change and send; the decline says so (ask446-r05)", async () => {
  const { Command } = await import("cmdk");
  const { Conversation } = await import("./ask-page");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => useAsk.setState({ running: null, choice: null, turns: [], conversationId: null, notice: { question: "write to Henry and Isla saying hi", text: "I can write to one person at a time for now.", task: true, edit: true } }));
  await act(async () => root.render(<Command><Conversation onBack={() => {}} onClose={() => {}} onNew={() => {}} /></Command>));
  const box = host.querySelector<HTMLInputElement>("[data-testid=ask-follow-up]")!;
  expect(document.activeElement).toBe(box);
  expect(box.value).toBe("write to Henry and Isla saying hi");
  expect([box.selectionStart, box.selectionEnd]).toEqual([0, box.value.length]);
  expect(host.querySelector("[data-testid=ask-declined-edit]")!.textContent).toContain("change it and press Return");
  await act(async () => root.unmount());
  host.remove();
});
