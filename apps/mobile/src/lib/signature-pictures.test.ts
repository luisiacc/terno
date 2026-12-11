import type { RpcLike } from "@terno/client/rpc";
import { expect, it, vi } from "vitest";

vi.mock("../client-context", () => ({ useClient: () => null }));
const { SignaturePictures } = await import("./signature-pictures");

it("plan 385 §5: a screen's signature pictures are read once each, shown from a just-kept one's own bytes, and let go with the screen", async () => {
  let answer!: (v: unknown) => void;
  const calls: unknown[] = [];
  const rpc = { call: (_m: string, p: unknown) => (calls.push(p), new Promise((r) => (answer = r))), on: () => () => {} } as unknown as RpcLike;
  const pictures = new SignaturePictures(rpc);
  pictures.open();
  pictures.want(["a", "a"]);
  pictures.want(["a"]);
  expect(calls).toEqual([{ hash: "a" }]);
  expect(pictures.uri("a")).toBeUndefined();
  answer({ mime: "image/png", dataBase64: "AAA=" });
  await new Promise((r) => setTimeout(r, 0));
  expect(pictures.uri("a")).toBe("data:image/png;base64,AAA=");
  pictures.seed("b", "image/jpeg", "BBB=");
  expect(pictures.uri("b")).toBe("data:image/jpeg;base64,BBB=");
  // the screen went: what it read is let go, and an answer after is dropped
  pictures.want(["c"]);
  pictures.close();
  answer(null);
  await new Promise((r) => setTimeout(r, 0));
  expect([pictures.uri("a"), pictures.uri("c")]).toEqual([undefined, undefined]);
});

it("Astra's code review of plan 385 §5, 6: a picture that wasn't there is read again when the signatures change; one read is kept", async () => {
  const stored = new Map<string, { mime: string; dataBase64: string }>([["a", { mime: "image/png", dataBase64: "AAA=" }]]);
  const calls: string[] = [];
  let changed: (() => void) | null = null;
  const rpc = {
    call: async (_m: string, p: { hash: string }) => (calls.push(p.hash), stored.get(p.hash) ?? null),
    on: (_event: string, listener: () => void) => ((changed = listener), () => (changed = null)),
  } as unknown as RpcLike;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const pictures = new SignaturePictures(rpc);
  pictures.open();
  pictures.want(["a", "b"]);
  await tick();
  expect([pictures.uri("a"), pictures.uri("b")]).toEqual(["data:image/png;base64,AAA=", null]);
  // b's bytes come with a sync: the backend says the signatures changed
  stored.set("b", { mime: "image/jpeg", dataBase64: "BBB=" });
  changed!();
  await tick();
  expect(pictures.uri("b")).toBe("data:image/jpeg;base64,BBB=");
  expect(calls).toEqual(["a", "b", "b"]);
  // a read in flight when they change, that finds nothing, is read again
  let release!: () => void;
  const late = { ...rpc, call: async (_m: string, p: { hash: string }) => (calls.push(p.hash), await new Promise<void>((r) => (release = r)), stored.get(p.hash) ?? null) } as unknown as RpcLike;
  const slow = new SignaturePictures(late);
  slow.open();
  slow.want(["c"]);
  changed!();
  stored.set("c", { mime: "image/gif", dataBase64: "CCC=" });
  release();
  await tick();
  release();
  await tick();
  expect(slow.uri("c")).toBe("data:image/gif;base64,CCC=");
  // the screen went: it listens no more
  slow.close();
  pictures.close();
  expect(changed).toBeNull();
});
