// @vitest-environment jsdom
/**
 * Plan 468: a Finder copy pasted into a draft attaches the files the clipboard holds (read by the desktop app), never
 * the name Chromium offers as text when it can't hand the page the files. Other pastes are as before.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { newFields } from "~/lib/compose-fields";
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => new DOMRect();
URL.createObjectURL = () => "blob:placeholder";
URL.revokeObjectURL = () => {};

const system = vi.hoisted(() => ({ files: null as Promise<File[]> | null, asked: 0 }));
vi.mock("~/lib/clipboard-files", () => ({ clipboardFiles: () => (system.asked++, system.files) }));
/** what each staging was handed, at the moment it was asked for, and when it may finish */
const staging = vi.hoisted(() => ({ calls: [] as { files: Promise<{ files: readonly File[] }> | readonly File[] }[], done: Promise.resolve() }));
vi.mock("~/lib/attachments", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  attachFilesInTurn: (_key: string, files: Promise<{ files: readonly File[] }> | readonly File[]) => {
    staging.calls.push({ files });
    return Promise.resolve(files).then(() => staging.done).then(() => true);
  },
}));
const views = vi.hoisted(() => ({ last: null as import("prosemirror-view").EditorView | null }));
vi.mock("./editor", async (importOriginal) => {
  const real = await importOriginal<typeof import("./editor")>();
  return { ...real, createEditor: (...args: Parameters<typeof real.createEditor>) => { const e = real.createEditor(...args); views.last = e.view; return e; } };
});
vi.mock("./images", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  inlineFile: async (file: File) => ({ file, width: 10 }),
}));

const { RichBody } = await import("./rich");
const { controllerFor } = await import("./controller");
const { createDraft, forgetDraft, setDraftTransport } = await import("~/lib/drafts");

beforeAll(async () => { await import("./rich"); }, 120_000);
afterEach(() => { system.files = null; system.asked = 0; staging.calls = []; staging.done = Promise.resolve(); });

/** what Chromium hands the page for a Finder copy it can't read: the name as text, the icon as a file */
const finderCopy = (name: string) => ({
  files: [new File([new Uint8Array(8)], "image.png", { type: "image/png" })],
  types: ["text/plain", "Files"],
  getData: (type: string) => (type === "text/plain" ? name : ""),
});
const textCopy = (text: string) => ({ files: [], types: ["text/plain"], getData: (type: string) => (type === "text/plain" ? text : "") });

/** the text before an element, in the editor's order */
function textBefore(el: Element, root: Element): string {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let out = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) break;
    out += n.textContent;
  }
  return out;
}

async function draft(run: (o: { dom: HTMLElement; paste(data: unknown): void; type(text: string): void; reopen(closed?: () => Promise<void>): Promise<HTMLElement> }) => Promise<void>) {
  setDraftTransport(async () => null);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const key = createDraft({ ...newFields(1), bodyText: "Hi", bodyHtml: "<p>Hi</p>" });
  try {
    await act(async () => root.render(<RichBody draftKey={key} placeholder="Body" />));
    const dom = controllerFor(key)!.dom;
    const paste = (data: unknown) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      dom.dispatchEvent(event);
    };
    const type = (text: string) => { const view = views.last!; view.dispatch(view.state.tr.insertText(text)); };
    const reopen = async (closed?: () => Promise<void>) => {
      await act(async () => root.render(<></>));
      if (closed) await act(closed);
      await act(async () => root.render(<RichBody draftKey={key} placeholder="Body" />));
      return controllerFor(key)!.dom;
    };
    await run({ dom, paste, type, reopen });
  } finally {
    await act(async () => root.unmount());
    forgetDraft(key);
    host.remove();
  }
}

describe("a file copied in Finder, pasted into a draft (plan 468)", () => {
  it("attaches every file the clipboard holds, by its own name, and types nothing", async () => {
    await draft(async ({ dom, paste }) => {
      let deliver!: (files: File[]) => void;
      system.files = new Promise((resolve) => { deliver = resolve; });
      await act(async () => paste(finderCopy("report.pdf")));
      // the draft is adding files from the paste on: Send and a quit wait for the read
      expect(staging.calls).toHaveLength(1);
      expect(dom.textContent).toBe("Hi");
      const files = [new File(["%PDF"], "report.pdf", { type: "application/pdf" }), new File([new Uint8Array(4)], "image.png", { type: "image/png" })];
      await act(async () => deliver(files));
      const staged = await (staging.calls[0]!.files as Promise<{ files: readonly File[] }>);
      // a Finder file named image.png keeps its name (only a screenshot's is numbered)
      expect(staged.files.map((f) => f.name)).toEqual(["report.pdf", "image.png"]);
      expect(dom.textContent).toBe("Hi");
    });
  });

  it("holds the caret's spot for its images while they are read, before what is typed meanwhile", async () => {
    await draft(async ({ dom, paste, type }) => {
      let deliver!: (files: File[]) => void;
      system.files = new Promise((resolve) => { deliver = resolve; });
      let finish!: () => void;
      staging.done = new Promise((resolve) => { finish = resolve; });
      await act(async () => paste(finderCopy("photo.png")));
      // typed after the paste, before the file is read
      await act(async () => type(" there"));
      await act(async () => deliver([new File([new Uint8Array(4)], "photo.png", { type: "image/png" })]));
      const adding = dom.querySelector("[data-testid=compose-image-adding]");
      expect(adding).not.toBeNull();
      expect(dom.textContent).toBe("Hi there");
      // at the end of "Hi", where the paste was, not after " there"
      expect(textBefore(adding!, dom)).toBe("Hi");
      await act(async () => finish());
      expect(dom.querySelector("[data-testid=compose-image-adding]")).toBeNull();
    });
  });

  it("a draft closed and opened again while its picture is staged keeps no stale placeholder (Codex review)", async () => {
    await draft(async ({ dom, paste, reopen }) => {
      system.files = Promise.resolve([new File([new Uint8Array(4)], "photo.png", { type: "image/png" })]);
      let finish!: () => void;
      staging.done = new Promise((resolve) => { finish = resolve; });
      await act(async () => paste(finderCopy("photo.png")));
      await act(async () => { await system.files; });
      expect(dom.querySelector("[data-testid=compose-image-adding]")).not.toBeNull();
      const again = await reopen();
      await act(async () => finish());
      expect(again.querySelector("[data-testid=compose-image-adding]")).toBeNull();
    });
  });

  it("a draft opened again while its paste is read puts the pictures at the paste's spot, not the end (Codex review)", async () => {
    await draft(async ({ paste, type, reopen }) => {
      let deliver!: (files: File[]) => void;
      system.files = new Promise((resolve) => { deliver = resolve; });
      staging.done = new Promise(() => {});
      await act(async () => paste(finderCopy("photo.png")));
      await act(async () => type(" there"));
      const again = await reopen();
      await act(async () => deliver([new File([new Uint8Array(4)], "photo.png", { type: "image/png" })]));
      const adding = again.querySelector("[data-testid=compose-image-adding]");
      expect(adding).not.toBeNull();
      expect(textBefore(adding!, again)).toBe("Hi");
    });
  });

  it("a picture whose staging ends while its draft is closed leaves no placeholder for the next opening (Codex review)", async () => {
    await draft(async ({ dom, paste, reopen }) => {
      system.files = Promise.resolve([new File([new Uint8Array(4)], "photo.png", { type: "image/png" })]);
      let finish!: () => void;
      staging.done = new Promise((resolve) => { finish = resolve; });
      await act(async () => paste(finderCopy("photo.png")));
      await act(async () => { await system.files; });
      expect(dom.querySelector("[data-testid=compose-image-adding]")).not.toBeNull();
      const again = await reopen(async () => finish());
      expect(again.querySelector("[data-testid=compose-image-adding]")).toBeNull();
    });
  });

  it("without files on the clipboard, a paste of text beside an image is the text's, as before", async () => {
    await draft(async ({ dom, paste }) => {
      await act(async () => paste(finderCopy(" and more")));
      expect(system.asked).toBe(1);
      expect(staging.calls).toEqual([]);
      expect(dom.textContent).toContain("and more");
    });
  });

  it("never asks main for a text paste", async () => {
    await draft(async ({ paste }) => {
      await act(async () => paste(textCopy(" hello")));
      expect(system.asked).toBe(0);
    });
  });
});
