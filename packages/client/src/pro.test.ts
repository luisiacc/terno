import { FREE_PLAN, type DevicesState, type PlanState } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { codeDigits, codeKind, devicesAccount, PRO_BENEFITS, proAccount, proLine, proStanding } from "./pro";
import type { RpcLike } from "./rpc";

function fake(answers: Record<string, (params: unknown) => unknown>) {
  const calls: [string, unknown][] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const rpc = {
    call: async (method: string, params: unknown) => {
      calls.push([method, params]);
      const answer = answers[method];
      if (!answer) throw new Error(`no ${method}`);
      return answer(params);
    },
    on: (event: string, l: (v: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(l);
      listeners.set(event, set);
      return () => set.delete(l);
    },
  } as unknown as RpcLike;
  return { rpc, calls, emit: (event: string, v: unknown) => listeners.get(event)?.forEach((l) => l(v)), listening: (event: string) => listeners.get(event)?.size ?? 0 };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const pro = (over: Partial<PlanState> = {}): PlanState => ({ plan: { tier: "pro", renews: true, periodEnd: 1, tierId: "pro", name: null, interval: "month" }, offer: FREE_PLAN.offer, purchase: { claim: "none", account: "ana@example.com", signInAgain: false, aiConsent: true }, ...over });

describe("proAccount (plan 380 §3)", () => {
  it("applies the plan a code brings, and says a refusal in the backend's words, applying the plan it carries", async () => {
    const applied: PlanState[] = [];
    const wrong = { ...FREE_PLAN, purchase: { claim: "none" as const, account: null, signInAgain: false, aiConsent: false } };
    const f = fake({
      "plan.verifyCode": (p) => {
        if ((p as { code: string }).code === "000000") throw new RpcError("BAD_REQUEST", "That code isn’t right.", { state: wrong });
        return pro();
      },
    });
    const account = proAccount(f.rpc, (s) => applied.push(s));
    expect(await account.verifyCode("000000", "ana@example.com")).toBe("That code isn’t right.");
    expect(applied).toEqual([wrong]);
    expect(await account.verifyCode("123456")).toBeNull();
    expect(applied.at(-1)?.plan.tier).toBe("pro");
    expect(f.calls).toEqual([
      ["plan.verifyCode", { code: "000000", email: "ana@example.com" }],
      ["plan.verifyCode", { code: "123456" }],
    ]);
  });

  it("says where the code went, or why not, never throwing", async () => {
    const f = fake({ "plan.sendCode": () => ({ email: "ana@example.com", device: true }) });
    expect(await proAccount(f.rpc, () => {}).sendCode()).toEqual({ email: "ana@example.com", device: true });
    expect(await proAccount(fake({}).rpc, () => {}).sendCode("x@y.z")).toEqual({ error: "no plan.sendCode" });
  });

  it("watches for the code until stopped or the backend ends it, then stops listening", async () => {
    const f = fake({ "plan.watchCode": () => ({ watching: true }), "plan.stopCodeWatch": () => ({ ok: true }) });
    const codes: string[] = [];
    const watching: boolean[] = [];
    const stop = proAccount(f.rpc, () => {}).watchCode((c) => codes.push(c), (w) => watching.push(w));
    await settle();
    f.emit("proCode", { code: "123456" });
    expect(codes).toEqual(["123456"]);
    expect(watching).toEqual([true]);
    f.emit("proCode", { code: null });
    expect(watching).toEqual([true, false]);
    expect(f.listening("proCode")).toBe(0);
    stop();
    expect(f.calls.at(-1)?.[0]).toBe("plan.stopCodeWatch");
  });

  it("an end heard before the watch's answer stands", async () => {
    const f = fake({ "plan.watchCode": () => ({ watching: true }) });
    const watching: boolean[] = [];
    proAccount(f.rpc, () => {}).watchCode(() => {}, (w) => watching.push(w));
    f.emit("proCode", { code: null });
    await settle();
    expect(watching).toEqual([false]);
  });
});

describe("the code field", () => {
  it("keeps digits only, a pasted device code whole", () => {
    expect(codeDigits("12 34-56")).toBe("123456");
    expect(codeDigits("1234 5678 9")).toBe("12345678");
  });

  it("tells the two codes apart by their count, a device code only when the send asked a join", () => {
    expect(codeKind("123456", false)).toBe("email");
    expect(codeKind("12345678", false)).toBeNull();
    expect(codeKind("12345678", true)).toBe("device");
    expect(codeKind("1234567", true)).toBeNull();
  });
});

describe("proStanding", () => {
  const purchase = { claim: "none" as const, account: null, signInAgain: false, aiConsent: false };
  it("is unavailable without a server (no purchase part: the sample mail, a build without a cloud)", () => {
    expect(proStanding(undefined, true)).toEqual({ kind: "unavailable" });
    expect(proStanding(FREE_PLAN, true)).toEqual({ kind: "unavailable" });
  });

  it("offers a sign-in on Free only with an account to send the code to", () => {
    expect(proStanding({ ...FREE_PLAN, purchase }, true)).toEqual({ kind: "free", canSignIn: true, account: null });
    expect(proStanding({ ...FREE_PLAN, purchase }, false)).toEqual({ kind: "free", canSignIn: false, account: null });
    // a code for an account without Pro still signs in (Astra's plan 380 review, 5)
    expect(proStanding({ ...FREE_PLAN, purchase: { ...purchase, account: "ana@example.com" } }, true)).toMatchObject({ kind: "free", account: "ana@example.com" });
  });

  it("says Pro, its consent, a purchase starting, and asking again first", () => {
    expect(proStanding(pro(), true)).toMatchObject({ kind: "pro", account: "ana@example.com", aiConsent: true });
    expect(proStanding({ ...FREE_PLAN, purchase: { ...purchase, claim: "paid" } }, true)).toEqual({ kind: "starting" });
    expect(proStanding(pro({ purchase: { ...purchase, account: "ana@example.com", signInAgain: true } }), true)).toEqual({ kind: "signInAgain", account: "ana@example.com" });
  });
});

describe("devicesAccount", () => {
  it("applies each answer and says a refusal with whether a code comes first", async () => {
    const applied: DevicesState[] = [];
    const state = { status: "paired" } as DevicesState;
    const f = fake({
      "devices.state": () => state,
      "devices.remove": () => {
        throw new RpcError("FORBIDDEN", "Confirm it’s you first.", { stepUp: true });
      },
    });
    const devices = devicesAccount(f.rpc, (s) => applied.push(s));
    expect(await devices.read()).toEqual({ ok: true });
    expect(applied).toEqual([state]);
    expect(await devices.remove("install-1234", false)).toEqual({ ok: false, error: "Confirm it’s you first.", stepUp: true, kind: null });
    expect(f.calls.at(-1)).toEqual(["devices.remove", { installId: "install-1234", lostOrStolen: false }]);
  });
});

describe("plan 385 §4: Pro's line and what it adds, one for every host", () => {
  beforeAll(() => setLocale("en", en));

  it("names the plan, with when it renews or until when it lasts; no date is plain Pro", () => {
    const pro = { tier: "pro" as const, renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" as const };
    expect(proLine(pro)).toBe("Pro");
    expect(proLine({ ...pro, name: "Pro+" })).toBe("Pro+");
    expect(proLine({ ...pro, periodEnd: Date.UTC(2027, 0, 15, 12) })).toMatch(/^Pro.*January 15/);
    expect(proLine({ ...pro, renews: false, periodEnd: Date.UTC(2027, 0, 15, 12) })).not.toBe(proLine({ ...pro, periodEnd: Date.UTC(2027, 0, 15, 12) }));
  });

  it("Pro's six benefits, each in the catalog", () => {
    expect(PRO_BENEFITS).toHaveLength(6);
    for (const key of PRO_BENEFITS) expect(en[key]).toBeTruthy();
  });
});
