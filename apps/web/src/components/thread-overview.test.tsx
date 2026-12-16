// @vitest-environment jsdom
import type { AttachmentInfo, MessageDetail, ThreadDetail } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ retry: vi.fn(async (_args: unknown) => {}), download: vi.fn(async (_accountId: number, _ref: unknown) => {}), open: vi.fn(async (_accountId: number, _ref: unknown) => "opened" as const), importFile: vi.fn(async (_args: unknown) => ({ added: 1, skipped: 0, calendar: "Mine" })) }));
vi.mock("~/rpc/connection", () => ({ client: { call: (method: string, args: unknown) => (method === "attachments.retry" ? calls.retry(args) : method === "calendar.importFile" ? calls.importFile(args) : Promise.reject(new Error(method))) } }));
vi.mock("~/lib/attachments", async (original) => ({ ...(await original<typeof import("~/lib/attachments")>()), downloadAttachment: calls.download, openAttachment: calls.open }));
vi.mock("~/lib/snack", () => ({ snack: Object.assign(vi.fn(), { error: vi.fn() }) }));
// what each avatar is asked for (icons, a person's), not the icon machinery: that's sender-avatar's own
vi.mock("./sender-avatar", () => ({ SenderAvatar: ({ icon, person }: { icon: boolean; person: boolean }) => <span aria-hidden data-testid="avatar" data-icon={String(icon)} data-person={String(person)} /> }));

// (the person menu reaches the composer, whose modules read the motion preference as they load)
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const { ReaderAttachments, ThreadAttachments } = await import("./attachments");
const { ThreadPeople } = await import("./thread-people");

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let cleanup: (() => void) | null = null;
afterEach(() => { cleanup?.(); cleanup = null; calls.retry.mockClear(); calls.download.mockClear(); calls.open.mockClear(); });

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return host;
}

let n = 1;
const me = { name: "Luis", email: "luis@acme.studio" };
const person = (i: number) => ({ name: `Person${i} Last`, email: `p${i}@acme.studio` });
const msg = (o: Partial<MessageDetail> = {}): MessageDetail => ({ id: n++, accountId: 4, from: person(0), to: [me], cc: [], isSent: false, listId: null, attachments: [], ...o }) as MessageDetail;
const file = (id: number, assetId?: string, filename = `file-${id}.pdf`): AttachmentInfo => ({ id, filename, size: 2048, mime: "application/pdf", ...(assetId ? { assetId } : {}) });
const peopleOf = (messages: MessageDetail[]) => <ThreadPeople detail={{ messages } as ThreadDetail} myEmails={[me.email]} icons={false} personOf={() => true} />;

describe("ThreadPeople (plan 177)", () => {
  it("on a single message, there when two or more others are on it (plan 281: a group email's way to each card); one other, none", async () => {
    const host = await render(peopleOf([msg({ to: [me, person(1)] })]));
    expect(host.querySelectorAll("[data-testid=thread-person]")).toHaveLength(2);
    cleanup!();
    const alone = await render(peopleOf([msg({ to: [me] })]));
    expect(alone.querySelector("[data-testid=thread-people]")).toBeNull();
  });

  it("isn't there for a one-to-one conversation: its headers say who (plan 194)", async () => {
    const host = await render(peopleOf([msg({ from: person(1) }), msg({ from: me, to: [person(1)], isSent: true }), msg({ from: person(1) })]));
    expect(host.querySelector("[data-testid=thread-people]")).toBeNull();
  });

  it("a named list of chips, each a menu button named by the full name and address; past six, a +N button shows the rest", async () => {
    const host = await render(peopleOf([msg({ to: [me, ...Array.from({ length: 8 }, (_, i) => person(i + 1))] }), msg({ from: person(1) })]));
    const list = host.querySelector("ul[data-testid=thread-people]")!;
    expect(list.getAttribute("aria-label")).toBe("People in this conversation");
    const chips = () => [...host.querySelectorAll("[data-testid=thread-person]")];
    expect(chips()).toHaveLength(6);
    // the avatar and the first name are hidden from screen readers; they hear the full name and address once
    expect(chips()[0]!.querySelector("[data-slot=chip-label] > [aria-hidden]")!.textContent).toBe("Person0");
    expect(chips()[0]!.querySelector(".sr-only")!.textContent).toBe("Person0 Last <p0@acme.studio>");
    // plan 180: each chip opens that person's menu
    expect(chips().every((c) => c.tagName === "BUTTON" && c.getAttribute("aria-haspopup") === "menu")).toBe(true);
    const more = host.querySelector<HTMLButtonElement>("[data-testid=thread-people-more]")!;
    expect(more.textContent).toBe("+3");
    expect(more.getAttribute("aria-label")).toBe("Show 3 more people");
    more.focus();
    await act(async () => more.click());
    expect(chips()).toHaveLength(9);
    // the same button, still focused, now folds them back
    expect(document.activeElement).toBe(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.textContent).toBe("Show fewer");
    await act(async () => more.click());
    expect(chips()).toHaveLength(6);
    expect(document.activeElement).toBe(more);
  });

  it("follows the reader's avatar rules as they change, with the same messages: a thread turning spam asks for no icon (plan 22)", async () => {
    const messages = [msg({ to: [me, person(1)] }), msg({ from: person(1), listId: "list.acme.studio" })];
    const detail = { messages } as ThreadDetail;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    cleanup = () => { act(() => root.unmount()); host.remove(); };
    const draw = (icons: boolean, people: boolean) => act(async () => root.render(<ThreadPeople detail={detail} myEmails={[me.email]} icons={icons} personOf={(m) => people && m.listId === null} />));
    const avatars = () => [...host.querySelectorAll("[data-testid=avatar]")].map((a) => `${a.getAttribute("data-icon")}/${a.getAttribute("data-person")}`);
    await draw(true, true);
    // person0 wrote outside the list; person1's newest is the list's
    expect(avatars()).toEqual(["true/true", "true/false"]);
    await draw(false, true);
    expect(avatars()).toEqual(["false/true", "false/false"]);
    await draw(false, false);
    expect(avatars()).toEqual(["false/false", "false/false"]);
  });
});

describe("ThreadAttachments (plan 177)", () => {
  it("isn't there for a single message, nor for a conversation without files", async () => {
    let host = await render(<ThreadAttachments messages={[msg({ attachments: [file(1, "a")] })]} />);
    expect(host.querySelector("[data-testid=thread-attachments]")).toBeNull();
    cleanup!();
    host = await render(<ThreadAttachments messages={[msg(), msg()]} />);
    expect(host.querySelector("[data-testid=thread-attachments]")).toBeNull();
  });

  it("gathers every message's files under a disclosure that folds them away", async () => {
    const host = await render(<ThreadAttachments messages={[msg({ attachments: [file(1, "a")] }), msg(), msg({ attachments: [file(2)] })]} />);
    const trigger = host.querySelector<HTMLButtonElement>("[data-slot=collapsible-trigger]")!;
    expect(trigger.textContent).toBe("Attachments2");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const files = [...host.querySelectorAll("[data-testid=thread-attachment] > button")];
    // plan 212: what a click does is the name: the web build opens a PDF in a tab
    expect(files.map((b) => b.getAttribute("aria-label"))).toEqual(["Open file-1.pdf 2 KB", "Open file-2.pdf 2 KB · Unavailable offline"]);
    await act(async () => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("a file does what its message's tile does: opens what opens here, downloads the rest, asks its own message for what isn't cached", async () => {
    const a = msg({ attachments: [file(1, "asset-1"), file(3, "asset-3", "mockups.fig")] });
    const b = msg({ attachments: [file(2)] });
    const host = await render(<ThreadAttachments messages={[a, b]} />);
    const [opens, downloads, missing] = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=thread-attachment] > button")];
    expect(downloads!.getAttribute("aria-label")).toBe("Download mockups.fig 2 KB");
    // a file that opens has a Download button of its own, revealed on hover; one whose click downloads has none
    const extra = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=attachment-download]")];
    expect(extra.map((b) => b.getAttribute("aria-label"))).toEqual(["Download file-1.pdf", "Download file-2.pdf"]);
    await act(async () => extra[0]!.click());
    expect(calls.download).toHaveBeenCalledWith(4, expect.objectContaining({ id: 1, assetId: "asset-1" }));
    expect(calls.open).not.toHaveBeenCalled();
    calls.download.mockClear();
    await act(async () => opens!.click());
    expect(calls.open).toHaveBeenCalledWith(4, expect.objectContaining({ id: 1, assetId: "asset-1" }));
    expect(calls.download).not.toHaveBeenCalled();
    await act(async () => downloads!.click());
    expect(calls.download).toHaveBeenCalledWith(4, expect.objectContaining({ id: 3, assetId: "asset-3" }));
    await act(async () => missing!.click());
    expect(calls.retry).toHaveBeenCalledWith({ accountId: 4, messageId: b.id });
  });

  it("says which file is busy while its retry runs, and takes no second click meanwhile", async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      calls.retry.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
      const host = await render(<ThreadAttachments messages={[msg({ attachments: [file(1)] }), msg({ attachments: [file(2)] })]} />);
      const [first, second] = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=thread-attachment] > button")];
      await act(async () => first!.click());
      expect(first!.getAttribute("aria-busy")).toBe("true");
      expect(second!.getAttribute("aria-busy")).toBe("false");
      await act(async () => second!.click());
      expect(calls.retry).toHaveBeenCalledTimes(1);
      // plan 212: once it runs on, the rest are unavailable, but still focusable (a menu's focus never lands on a disabled button)
      await act(async () => vi.advanceTimersByTime(400));
      expect(second!.disabled).toBe(false);
      expect(second!.getAttribute("aria-disabled")).toBe("true");
      await act(async () => finish());
      expect(second!.getAttribute("aria-disabled")).toBeNull();
      expect(first!.getAttribute("aria-busy")).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a quick download changes nothing anyone sees: no tile dims and no hidden Download shows (the reader's tiles)", async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      calls.download.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
      const host = await render(<ReaderAttachments accountId={4} messageId={9} attachments={[file(1, "asset-1"), file(2, "asset-2")]} />);
      // what the list looks like, but for aria-busy (which only a screen reader hears)
      const look = () => host.innerHTML.replace(/ aria-busy="(true|false)"/g, "");
      const before = look();
      await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=attachment-download]")!.click());
      expect(calls.download).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTime(399));
      expect(look()).toBe(before);
      await act(async () => finish());
      await act(async () => vi.advanceTimersByTime(1000));
      expect(look()).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("work that runs 400 ms dims only its own tile, even where another message carries the same file", async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      const host = await render(<ThreadAttachments messages={[msg({ attachments: [file(1, "same", "a.fig")] }), msg({ attachments: [file(2, "same", "a.fig")] })]} />);
      const [first, second] = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=thread-attachment] > button")];
      const working = () => [...host.querySelectorAll("[data-working]")];
      calls.download.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
      await act(async () => second!.click());
      await act(async () => vi.advanceTimersByTime(399));
      expect(working()).toHaveLength(0);
      expect(first!.getAttribute("aria-busy")).toBe("false");
      await act(async () => vi.advanceTimersByTime(1));
      expect(working()).toEqual([second]);
      await act(async () => finish());
      expect(working()).toHaveLength(0);
      // a timer from finished work never marks the next one early
      calls.download.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
      await act(async () => first!.click());
      await act(async () => vi.advanceTimersByTime(399));
      expect(working()).toHaveLength(0);
      await act(async () => finish());
    } finally {
      vi.useRealTimers();
    }
  });

  it("plan 212: a file's menu offers Open where a click opens, Download always; while one file's work runs, its items say they're unavailable", async () => {
    let finish!: () => void;
    calls.retry.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    const host = await render(<ThreadAttachments messages={[msg({ attachments: [file(1)] }), msg({ attachments: [file(2, "asset-2"), file(3, "asset-3", "mockups.fig")] })]} />);
    const [missing, pdf, fig] = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=thread-attachment] > button")];
    const items = () => [...document.querySelectorAll<HTMLElement>("[data-testid=attachment-menu] [role=menuitem]")];
    const menuOn = async (el: HTMLElement) => {
      await act(async () => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5, button: 2 })); });
      await vi.waitFor(() => expect(items().length).toBeGreaterThan(0));
    };
    const close = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await vi.waitFor(() => expect(items()).toHaveLength(0)); };
    await menuOn(fig!);
    expect(items().map((i) => i.textContent)).toEqual(["Download"]);
    await close();
    await menuOn(pdf!);
    expect(items().map((i) => i.textContent)).toEqual(["Open", "Download"]);
    expect(items().every((i) => i.getAttribute("aria-disabled") !== "true")).toBe(true);
    await close();
    await act(async () => missing!.click());
    await menuOn(pdf!);
    expect(items().map((i) => i.getAttribute("aria-disabled"))).toEqual(["true", "true"]);
    await close();
    await act(async () => finish());
  });

  it("plan 475: a calendar file's menu adds it to Calendar while Calendar is on; off, or another file, no such item", async () => {
    const { setApp } = await import("~/state/app");
    const ics = { ...file(9, "asset-9", "offsite.ics"), mime: "text/calendar" };
    const host = await render(<ThreadAttachments messages={[msg({ attachments: [ics] }), msg({ attachments: [file(2, "asset-2")] })]} />);
    const [cal, pdf] = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=thread-attachment] > button")];
    const items = () => [...document.querySelectorAll<HTMLElement>("[data-testid=attachment-menu] [role=menuitem]")];
    const menuOn = async (el: HTMLElement) => {
      await act(async () => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5, button: 2 })); });
      await vi.waitFor(() => expect(items().length).toBeGreaterThan(0));
    };
    const close = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await vi.waitFor(() => expect(items()).toHaveLength(0)); };
    try {
      await menuOn(cal!);
      expect(items().map((i) => i.textContent)).toEqual(["Download"]);
      await close();
      act(() => setApp({ settings: { calendarEnabled: true } as never }));
      await menuOn(pdf!);
      expect(items().map((i) => i.textContent)).toEqual(["Open", "Download"]);
      await close();
      await menuOn(cal!);
      expect(items().map((i) => i.textContent)).toEqual(["Download", "Add to Calendar"]);
      await act(async () => items()[1]!.click());
      expect(calls.importFile).toHaveBeenCalledWith({ accountId: 4, assetId: "asset-9" });
    } finally {
      act(() => setApp({ settings: null as never }));
    }
  });

  it("plan 212: a long press picks the file under the finger, not the one a right-click picked before", async () => {
    const host = await render(<ThreadAttachments messages={[msg({ attachments: [file(1, "asset-1", "mockups.fig")] }), msg({ attachments: [file(2, "asset-2")] })]} />);
    const [fig, pdf] = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=thread-attachment] > button")];
    const items = () => [...document.querySelectorAll<HTMLElement>("[data-testid=attachment-menu] [role=menuitem]")];
    await act(async () => { fig!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5, button: 2 })); });
    await vi.waitFor(() => expect(items().map((i) => i.textContent)).toEqual(["Download"]));
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await vi.waitFor(() => expect(items()).toHaveLength(0));
    const touch = { identifier: 1, target: pdf!, clientX: 5, clientY: 5 } as unknown as Touch;
    await act(async () => { pdf!.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch] })); });
    await vi.waitFor(() => expect(items().map((i) => i.textContent)).toEqual(["Open", "Download"]), { timeout: 2000 });
  });

  it("plan 212: a file that couldn't open says so, with the download right there", async () => {
    const { AttachmentOpenFailed } = await import("~/lib/attachments");
    const { snack } = await import("~/lib/snack");
    calls.open.mockRejectedValueOnce(new AttachmentOpenFailed("file-1.pdf"));
    const host = await render(<ThreadAttachments messages={[msg({ attachments: [file(1, "asset-1")] }), msg({ attachments: [file(2)] })]} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=thread-attachment] > button")!.click());
    const [message, options] = vi.mocked(snack.error).mock.calls.at(-1)!;
    expect(message).toBe("Couldn’t open file-1.pdf.");
    expect(options?.action).toMatchObject({ label: "Download", name: "Download file-1.pdf" });
    // while another file's work runs, the download asked for from the message still happens
    let finish!: () => void;
    calls.retry.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    await act(async () => host.querySelectorAll<HTMLButtonElement>("[data-testid=thread-attachment] > button")[1]!.click());
    await act(async () => options!.action!.onClick!());
    expect(calls.download).toHaveBeenCalledWith(4, expect.objectContaining({ id: 1, assetId: "asset-1" }));
    await act(async () => finish());
  });

  it("past twelve files, the rest wait behind Show all", async () => {
    const host = await render(<ThreadAttachments messages={[msg({ attachments: Array.from({ length: 15 }, (_, i) => file(i + 1, `a${i}`)) }), msg()]} />);
    expect(host.querySelectorAll("[data-testid=thread-attachment]")).toHaveLength(12);
    const all = host.querySelector<HTMLButtonElement>("[data-testid=thread-attachments-all]")!;
    expect(all.textContent).toBe("Show all 15");
    all.focus();
    await act(async () => all.click());
    expect(host.querySelectorAll("[data-testid=thread-attachment]")).toHaveLength(15);
    expect(document.activeElement).toBe(all);
    expect(all.textContent).toBe("Show fewer");
    await act(async () => all.click());
    expect(host.querySelectorAll("[data-testid=thread-attachment]")).toHaveLength(12);
  });
});
