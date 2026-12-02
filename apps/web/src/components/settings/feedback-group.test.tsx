// @vitest-environment jsdom
/**
 * Plan 332: About's feedback form, with the page's pipe stood in for (the e2e-web spec sends through the real one).
 * What a stand-in reaches best: what Send waits for, what each answer leaves on screen, where focus goes, and that the
 * draft is never lost.
 */
import type { FeedbackInput, FeedbackResult } from "@terno/core/diag";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));

const flags = vi.hoisted(() => ({ available: true }));
vi.mock("~/lib/diag", async (original) => ({
  ...(await original<typeof import("~/lib/diag")>()),
  get FEEDBACK_AVAILABLE() {
    return flags.available;
  },
}));

const { FeedbackGroup } = await import("./feedback-group");
const { useFeedback } = await import("~/state/feedback");
const { localDiag } = await import("~/lib/diag-local");
const { TERNO_LINKS } = await import("~/lib/terno-links");

const KEY = "terno:feedback:draft";
let host: HTMLDivElement;
let root: Root;
let sent: FeedbackInput[];
let answer: () => Promise<FeedbackResult>;
const q = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);

/** Types into a React-controlled field, as the browser does. */
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  act(() => void el.dispatchEvent(new Event("input", { bubbles: true })));
}
const render = () => act(() => root.render(<FeedbackGroup />));
/** Lets the send's promise and React's commit settle. */
const settle = () => act(async () => {});
const sendButton = () => q<HTMLButtonElement>("feedback-send")!;
const ready = () => sendButton().getAttribute("aria-disabled") !== "true" && !sendButton().disabled;

beforeEach(() => {
  setLocale("en", en);
  localStorage.clear();
  flags.available = true;
  useFeedback.setState({ kind: "comment", message: "", email: "", status: "idle", emailError: false, sentTo: "" });
  sent = [];
  answer = async () => ({ status: "sent" });
  vi.spyOn(localDiag, "sendFeedback").mockImplementation(async (input) => {
    sent.push(input as FeedbackInput);
    return answer();
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("plan 332: About → Feedback", () => {
  it("a copy with nowhere to send says so and offers GitHub instead of a form", () => {
    flags.available = false;
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render();
    expect(q("feedback-form")).toBeNull();
    expect(q("feedback-unavailable")?.textContent).toContain("This copy of Terno can’t send feedback");
    // Settings' search and Help land on it
    expect(q("feedback-open-issue")!.getAttribute("data-setting")).toBe("about.feedback");
    act(() => q("feedback-open-issue")!.click());
    expect(open).toHaveBeenCalledWith(TERNO_LINKS.newIssue, "_blank", expect.anything());
  });

  it("Send waits for a message; the kind, the trimmed message and the reply address go; the thank-you takes focus", async () => {
    render();
    expect(ready()).toBe(false);
    act(() => q("feedback-kind-problem")!.click());
    expect(q<HTMLTextAreaElement>("feedback-message")!.placeholder).toBe("What happened, and what did you expect instead?");
    type(q("feedback-message")!, "  Search froze  ");
    type(q("feedback-email")!, " me@example.com ");
    expect(ready()).toBe(true);
    sendButton().focus();
    act(() => sendButton().click());
    await settle();
    expect(sent).toEqual([{ kind: "problem", message: "Search froze", email: "me@example.com" }]);
    expect(q("feedback-sent")?.textContent).toContain("We’ll write to me@example.com if we have questions.");
    expect(document.activeElement?.getAttribute("role")).toBe("status");
    // the message went; the kind and the address stay for next time
    expect(useFeedback.getState()).toMatchObject({ message: "", kind: "problem", email: "me@example.com" });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ kind: "problem", message: "", email: "me@example.com" });
    // Send More: the form again, its message field focused
    act(() => q("feedback-more")!.click());
    await settle();
    expect(document.activeElement).toBe(q("feedback-message"));
    expect(q<HTMLInputElement>("feedback-email")!.value).toBe("me@example.com");
  });

  it("⌘↩ sends from the message, through the same check; never while an input method is composing", async () => {
    render();
    type(q("feedback-message")!, "Love it");
    const key = (init: KeyboardEventInit) => act(() => void q("feedback-message")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })));
    key({ metaKey: true, isComposing: true });
    key({ metaKey: false });
    await settle();
    expect(sent).toHaveLength(0);
    key({ metaKey: true });
    await settle();
    expect(sent).toEqual([{ kind: "comment", message: "Love it" }]);
  });

  it("a plain Enter in the address sends nothing (review: the browser's implicit submit did)", async () => {
    render();
    type(q("feedback-message")!, "Half written");
    type(q("feedback-email")!, "me@example.com");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    act(() => void q("feedback-email")!.dispatchEvent(enter));
    await settle();
    expect(enter.defaultPrevented).toBe(true);
    expect(sent).toHaveLength(0);
  });

  it("a slow send leaves focus where the user took it meanwhile (review)", async () => {
    let release!: (r: FeedbackResult) => void;
    answer = () => new Promise((r) => (release = r));
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    render();
    type(q("feedback-message")!, "Slow");
    sendButton().focus();
    act(() => sendButton().click());
    await settle();
    elsewhere.focus();
    release({ status: "sent" });
    await settle();
    expect(q("feedback-sent")).not.toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("a second ⌘↩ while one is on its way sends nothing more and still hands focus to the thank-you (review)", async () => {
    let release!: (r: FeedbackResult) => void;
    answer = () => new Promise((r) => (release = r));
    render();
    type(q("feedback-message")!, "Twice");
    q("feedback-message")!.focus();
    const cmdEnter = () => act(() => void q("feedback-message")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true })));
    cmdEnter();
    await settle();
    cmdEnter();
    await settle();
    release({ status: "sent" });
    await settle();
    expect(sent).toHaveLength(1);
    expect(document.activeElement?.getAttribute("role")).toBe("status");
  });

  it("a failed send catches up with what another window wrote meanwhile, so the next edit can't write the old draft back (review)", async () => {
    let release!: (r: FeedbackResult) => void;
    answer = () => new Promise((r) => (release = r));
    render();
    type(q("feedback-message")!, "X");
    act(() => sendButton().click());
    await settle();
    localStorage.setItem(KEY, JSON.stringify({ kind: "feature", message: "Y", email: "" }));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: KEY })));
    release({ status: "failed" });
    await settle();
    expect(q<HTMLTextAreaElement>("feedback-message")!.value).toBe("Y");
    type(q("feedback-email")!, "a@b.co");
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ kind: "feature", message: "Y", email: "a@b.co" });
  });

  it("an address that isn't one stops Send with its own error and focus on the field; nothing goes", async () => {
    render();
    type(q("feedback-message")!, "Hi");
    type(q("feedback-email")!, "me@example");
    act(() => sendButton().click());
    await settle();
    expect(sent).toHaveLength(0);
    expect(q("feedback-email-error")?.textContent).toBe("Enter a full email address, or leave it empty.");
    expect(q("feedback-email")!.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(q("feedback-email"));
    type(q("feedback-email")!, "me@example.com");
    expect(q("feedback-email-error")).toBeNull();
  });

  it("a failed or limited send keeps every word and says what to do; editing clears the error", async () => {
    answer = async () => ({ status: "failed" });
    render();
    type(q("feedback-message")!, "Dark mode please");
    act(() => sendButton().click());
    await settle();
    expect(q("feedback-error")?.textContent).toBe("Couldn’t send your feedback. Check your connection and try again.");
    expect(q<HTMLTextAreaElement>("feedback-message")!.value).toBe("Dark mode please");
    answer = async () => ({ status: "rate" });
    act(() => sendButton().click());
    await settle();
    expect(q("feedback-error")?.textContent).toBe("Feedback can’t be sent right now. Try again in a few minutes.");
    // a pipe that throws is a failure too, and Send is free again
    answer = () => Promise.reject(new Error("gone"));
    act(() => sendButton().click());
    await settle();
    expect(q("feedback-error")?.textContent).toContain("Couldn’t send");
    expect(sendButton().getAttribute("aria-busy")).toBeNull();
    type(q("feedback-message")!, "Dark mode please!");
    expect(q("feedback-error")).toBeNull();
  });

  it("the draft survives About going away, and follows another window's typing", () => {
    render();
    type(q("feedback-message")!, "Half a thought");
    act(() => root.unmount());
    root = createRoot(host);
    render();
    expect(q<HTMLTextAreaElement>("feedback-message")!.value).toBe("Half a thought");
    expect(JSON.parse(localStorage.getItem(KEY)!).message).toBe("Half a thought");
    localStorage.setItem(KEY, JSON.stringify({ kind: "feature", message: "From the other window", email: "" }));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: KEY })));
    expect(q<HTMLTextAreaElement>("feedback-message")!.value).toBe("From the other window");
  });

  it("a send that lands after another window wrote keeps what that window wrote", async () => {
    let release!: (r: FeedbackResult) => void;
    answer = () => new Promise((r) => (release = r));
    render();
    type(q("feedback-message")!, "First");
    act(() => sendButton().click());
    await settle();
    // the other window writes the next message while this one waits
    localStorage.setItem(KEY, JSON.stringify({ kind: "comment", message: "Second", email: "" }));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: KEY })));
    release({ status: "sent" });
    await settle();
    expect(useFeedback.getState().message).toBe("Second");
    expect(JSON.parse(localStorage.getItem(KEY)!).message).toBe("Second");
  });

  it("near the limit a counter shows; over it nothing is cut, it says by how much, and Send waits", () => {
    render();
    expect(q("feedback-counter")).toBeNull();
    type(q("feedback-message")!, "a".repeat(3900));
    expect(q("feedback-counter")?.textContent).toBe("100 characters left");
    type(q("feedback-message")!, "a".repeat(4003));
    expect(q("feedback-counter")?.textContent).toBe("3 characters too many");
    expect(q<HTMLTextAreaElement>("feedback-message")!.value).toHaveLength(4003);
    expect(ready()).toBe(false);
  });
});
