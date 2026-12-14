// @vitest-environment jsdom
/** Plan 458: a link to an email on the clipboard, plain and titled; a conversation's is the one links.of names. */
import { parseMailLink } from "@terno/core/mail-link";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeEach, expect, it, vi } from "vitest";
import { copyMessageLink, copyThreadLink, linkClip, messageLink } from "./copy-mail-link";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
const h = vi.hoisted(() => ({ call: vi.fn(), snack: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("~/rpc/connection", () => ({ client: { call: h.call, on: vi.fn(), connectionVersion: 1 } }));
vi.mock("~/lib/snack", () => ({ snack: h.snack }));
const rows = vi.hoisted(() => new Map<number, { subject: string }>());
const loads = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("~/state/threads", async (actual) => ({ ...(await actual<object>()), loadThread: loads.load }));
vi.mock("~/state/list", async (actual) => ({ ...(await actual<object>()), listRow: (id: number) => rows.get(id) }));

class Item {
  constructor(readonly parts: Record<string, Promise<Blob>>) {}
}
// as a browser does: the write waits for every part, and fails if one is refused
// as a browser does: the write waits for every part, fails if one is refused, and only then replaces what's held
const board = { text: "" };
const reads = async ([item]: Item[]) => {
  const blobs = await Promise.all(Object.values(item!.parts));
  board.text = await blobs[0]!.text();
};
const write = vi.fn(reads);
const part = async (type: string) => (await (write.mock.calls[0]![0][0] as Item).parts[type]!).text();

beforeEach(() => {
  setLocale("en", en);
  vi.clearAllMocks();
  write.mockImplementation(reads);
  board.text = "before";
  rows.clear();
  rows.set(5, { subject: "Contract" });
  vi.stubGlobal("ClipboardItem", Item);
  vi.stubGlobal("navigator", { clipboard: { write } });
  Blob.prototype.text ??= function (this: Blob) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(this);
    });
  };
});

it("names a message by its Message-ID, never a draft's or one without", () => {
  expect(messageLink({ rfcMessageId: "<CAF3x+9@Mail.Gmail.com>", isDraft: false })).toBe("terno://message/caf3x%2B9%40mail.gmail.com");
  expect(messageLink({ rfcMessageId: "a@x.io", isDraft: true })).toBeNull();
  expect(messageLink({ rfcMessageId: null, isDraft: false })).toBeNull();
  expect(messageLink({ rfcMessageId: "  <>  " })).toBeNull();
});

it("pastes as the bare link in plain text, and as a link titled with the subject in rich text", () => {
  const clip = linkClip("terno://message/a%40x.io", `Q3 <plan> & "notes"`);
  expect(clip.text).toBe("terno://message/a%40x.io");
  expect(parseMailLink(clip.text)).toBe("a@x.io");
  expect(clip.html).toBe(`<a href="terno://message/a%40x.io">Q3 &lt;plan&gt; &amp; &quot;notes&quot;</a>`);
  expect(linkClip("terno://message/a%40x.io", "  ").html).toBe(`<a href="terno://message/a%40x.io">(no subject)</a>`);
});

it("copies a message's link at once and says so", async () => {
  copyMessageLink({ rfcMessageId: "<A@x.io>", isDraft: false, subject: "Invoice" });
  expect(write).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(h.snack).toHaveBeenCalledWith("Copied link", { duration: 2000 }));
  expect(await part("text/plain")).toBe("terno://message/a%40x.io");
  expect(await part("text/html")).toBe(`<a href="terno://message/a%40x.io">Invoice</a>`);
  expect(h.call).not.toHaveBeenCalled();
});

it("starts a conversation's write inside the click, then fills it with the link links.of names", async () => {
  let answer!: (v: unknown) => void;
  h.call.mockReturnValue(new Promise((r) => (answer = r)));
  copyThreadLink(5);
  expect(write).toHaveBeenCalledTimes(1);
  expect(h.call).toHaveBeenCalledWith("links.of", { threadIds: [5] });
  answer({ threads: { 5: "newest@x.io" }, messages: {} });
  await vi.waitFor(() => expect(h.snack).toHaveBeenCalledWith("Copied link", { duration: 2000 }));
  expect(await part("text/plain")).toBe("terno://message/newest%40x.io");
  expect(await part("text/html")).toContain(">Contract</a>");
});

it("leaves the clipboard alone and says why when a conversation has no link", async () => {
  h.call.mockResolvedValue({ threads: {}, messages: {} });
  copyThreadLink(5);
  await vi.waitFor(() => expect(h.snack.error).toHaveBeenCalledWith("This conversation has no link", { description: "None of its messages can be linked to." }));
  expect(h.snack).not.toHaveBeenCalled();
  expect(board.text).toBe("before");
});

it("says it couldn't copy when the lookup fails", async () => {
  h.call.mockRejectedValue(new Error("backend restarting"));
  copyThreadLink(5);
  await vi.waitFor(() => expect(h.snack.error).toHaveBeenCalledWith("Couldn’t copy"));
  expect(h.snack).not.toHaveBeenCalled();
  expect(board.text).toBe("before");
});

it("says at once that it couldn't copy when the write is refused, whatever the lookup is still doing", async () => {
  h.call.mockReturnValue(new Promise(() => {}));
  // refused before it reads its parts (no permission)
  write.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
  copyThreadLink(5);
  await vi.waitFor(() => expect(h.snack.error).toHaveBeenCalledWith("Couldn’t copy"));
});

it("leaves no unhandled rejection when a refused write never reads parts whose lookup then fails", async () => {
  let fail!: (e: Error) => void;
  h.call.mockReturnValue(new Promise((_, r) => (fail = r)));
  write.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
  copyThreadLink(5);
  await vi.waitFor(() => expect(h.snack.error).toHaveBeenCalledWith("Couldn’t copy"));
  fail(new Error("backend restarting"));
  // vitest fails the run on an unhandled rejection; give it the turns to surface
  await new Promise((r) => setTimeout(r, 10));
});

it("titles a conversation's link with what the reader holds when the list hasn't the row", async () => {
  rows.clear();
  const { useThreads } = await import("~/state/threads");
  useThreads.setState({ details: new Map([[5, { thread: { subject: "From the reader" } } as never]]) });
  h.call.mockResolvedValue({ threads: { 5: "a@x.io" }, messages: {} });
  copyThreadLink(5);
  await vi.waitFor(() => expect(h.snack).toHaveBeenCalled());
  expect(await part("text/html")).toContain(">From the reader</a>");
});

it("never lands a slow copy over a newer one, nor says it copied", async () => {
  let answer!: (v: unknown) => void;
  h.call.mockReturnValue(new Promise((r) => (answer = r)));
  copyThreadLink(5);
  copyMessageLink({ rfcMessageId: "<newer@x.io>", isDraft: false, subject: "Newer" });
  await vi.waitFor(() => expect(h.snack).toHaveBeenCalledTimes(1));
  expect(board.text).toBe("terno://message/newer%40x.io");
  answer({ threads: { 5: "older@x.io" }, messages: {} });
  await new Promise((r) => setTimeout(r, 10));
  expect(board.text).toBe("terno://message/newer%40x.io");
  expect(h.snack).toHaveBeenCalledTimes(1);
  expect(h.snack.error).not.toHaveBeenCalled();
});

it("titles a conversation still loading with its subject once the load brings it", async () => {
  rows.clear();
  const { useThreads } = await import("~/state/threads");
  useThreads.setState({ details: new Map() });
  loads.load.mockResolvedValue({ thread: { subject: "Opened from a link" } });
  h.call.mockResolvedValue({ threads: { 5: "a@x.io" }, messages: {} });
  copyThreadLink(5);
  expect(write).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(h.snack).toHaveBeenCalled());
  expect(await part("text/html")).toContain(">Opened from a link</a>");
});
