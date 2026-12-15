import { afterEach, expect, it, vi } from "vitest";
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: { call } }));
vi.mock("./snack", () => ({ snack: Object.assign(vi.fn(), { error: vi.fn() }) }));
const { attachFilesInTurn, attachmentUploading } = await import("./attachments");
const { createDraft, draftWorkPending, forgetDraft, setDraftTransport, useDrafts } = await import("./drafts");
const { newFields } = await import("./compose-fields");
const { setApp } = await import("~/state/app");

afterEach(() => { for (const key of Object.keys(useDrafts.getState().drafts)) forgetDraft(key); call.mockReset(); });

it("a drop is draft work, and holds Send, from the moment it lands: while its image is still being prepared (plan 76, Codex review)", async () => {
  setApp({ accounts: [{ id: 1 } as import("@terno/core").Account] });
  call.mockImplementation(async (method: string) => (method === "attachments.create" ? { assetId: "00000000-0000-4000-8000-000000000002", filename: "a.png", mime: "image/png", size: 1, contentId: null } : { ok: true }));
  setDraftTransport(async () => ({ id: 1, revision: 1 }));
  const key = createDraft(newFields(1));
  let prepared!: (v: { files: File[] }) => void;
  const work = attachFilesInTurn(key, new Promise((r) => { prepared = r; }));
  // nothing staged yet: a quit or a store switch still waits, and Send refuses
  expect(draftWorkPending()).toBe(true);
  expect(attachmentUploading(key)).toBe(true);
  prepared({ files: [new File([new Uint8Array([1])], "a.png", { type: "image/png" })] });
  expect(await work).toBe(true);
  await vi.waitFor(() => expect(attachmentUploading(key)).toBe(false));
  expect(draftWorkPending()).toBe(false);
});

it("files still being read wait for a staging begun meanwhile (the paperclip), rather than being refused into it (plan 468, Codex review)", async () => {
  setApp({ accounts: [{ id: 1 } as import("@terno/core").Account] });
  let n = 0;
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  call.mockImplementation(async (method: string, params: { filename?: string }) => {
    if (method !== "attachments.create") return { ok: true };
    // the paperclip's file is slow to store
    if (params.filename === "clip.txt") await held;
    return { assetId: `00000000-0000-4000-8000-00000000000${++n}`, filename: params.filename, mime: "text/plain", size: 1, contentId: null };
  });
  setDraftTransport(async () => ({ id: 1, revision: 1 }));
  const key = createDraft(newFields(1));
  let read!: (v: { files: File[] }) => void;
  const pasted = attachFilesInTurn(key, new Promise((r) => { read = r; }));
  const { attachFiles, useAttachmentUploads } = await import("./attachments");
  const clip = attachFiles(key, [new File(["c"], "clip.txt", { type: "text/plain" })]);
  // the paperclip's staging has begun
  await vi.waitFor(() => expect(useAttachmentUploads.getState().keys.has(key)).toBe(true));
  read({ files: [new File(["p"], "pasted.txt", { type: "text/plain" })] });
  release();
  expect(await clip).toBe(true);
  expect(await pasted).toBe(true);
  expect(useDrafts.getState().drafts[key]!.attachments!.map((a) => a.filename).sort()).toEqual(["clip.txt", "pasted.txt"]);
});
