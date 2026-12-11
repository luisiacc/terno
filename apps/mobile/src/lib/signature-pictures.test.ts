import type { RpcLike } from "@terno/client/rpc";
import { expect, it, vi } from "vitest";

vi.mock("../client-context", () => ({ useClient: () => null }));
const { SignaturePictures } = await import("./signature-pictures");

it("plan 385 §5: a screen's signature pictures are read once each, shown from a just-kept one's own bytes, and let go with the screen", async () => {
  let answer!: (v: unknown) => void;
  const calls: unknown[] = [];
  const rpc = { call: (_m: string, p: unknown) => (calls.push(p), new Promise((r) => (answer = r))) } as unknown as RpcLike;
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
