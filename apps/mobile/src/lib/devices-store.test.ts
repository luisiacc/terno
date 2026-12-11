import type { DevicesState } from "@terno/core";
import { describe, expect, it } from "vitest";
import { devicesStore } from "./devices-store";

const state = (status: DevicesState["status"]) => ({ status }) as DevicesState;

describe("devicesStore (plan 380 §3, Astra's review 3 and 11)", () => {
  it("holds one mailbox's devices; another's starts afresh, its That's not me included", () => {
    const mail = {};
    const demo = {};
    devicesStore.set(mail, state("paired"));
    devicesStore.setNotMe(mail, true);
    expect(devicesStore.of(mail)).toMatchObject({ state: { status: "paired" }, notMe: true });
    expect(devicesStore.of(demo)).toEqual({ client: demo, state: null, notMe: false });
    devicesStore.set(mail, state("off"));
    expect(devicesStore.get().notMe).toBe(true);
    devicesStore.set(demo, state("unavailable"));
    expect(devicesStore.get()).toMatchObject({ client: demo, notMe: false });
    devicesStore.setNotMe(mail, true);
    expect(devicesStore.get().notMe).toBe(false);
  });
});
