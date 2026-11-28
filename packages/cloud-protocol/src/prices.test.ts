import { describe, expect, it } from "vitest";
import { RELAY_MODELS } from "./api";
import { priceOf } from "./prices";

describe("plan 298: the shared price table", () => {
  it("prices every model the relay forwards, so its guard can reserve for each", () => {
    for (const model of Object.values(RELAY_MODELS).flat()) expect(priceOf(model), model).not.toBeNull();
    expect(priceOf("not-a-model")).toBeNull();
  });
});
