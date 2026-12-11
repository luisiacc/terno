import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { VECTORS_GZ } from "../src/lib/vectors-data";
import { readVectors } from "./build-vectors";

describe("plan 384 §3: the vectors the phone checks", () => {
  it("are the desktop's files as they are (else: pnpm --filter @terno/mobile vectors)", () => {
    expect(JSON.parse(gunzipSync(Buffer.from(VECTORS_GZ, "base64")).toString("utf8"))).toEqual(readVectors());
  });
});
