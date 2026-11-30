import { describe, expect, it } from "vitest";
// @ts-expect-error a build script (plain JS)
import { commonConfig, protocolsFor } from "../scripts/package-stage.mjs";

describe("the URL schemes the app claims", () => {
  it("plan 313: mailto only on macOS, beside plan 201's terno everywhere", () => {
    const schemes = (p: string) => protocolsFor(p).flatMap((x: { schemes: string[] }) => x.schemes);
    expect(schemes("darwin")).toEqual(["terno", "mailto"]);
    expect(schemes("linux")).toEqual(["terno"]);
    // this run isn't a test build: the packaged config carries them
    expect(commonConfig("darwin").protocols).toEqual(protocolsFor("darwin"));
  });
});
