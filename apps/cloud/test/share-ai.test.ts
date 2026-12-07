/**
 * Plan 320 §2, §11: the call cache between two Macs (SQLite and IndexedDB) against the real Worker and its share object
 * in Miniflare: the app's own Devices, transport and CloudClient, its call cache client, and createAi's hook. The model
 * is a scripted one; what's counted is how often it's asked.
 */
import { createAi, fakeTransport, type DatedInput, type ModelTransport, type ProviderConfig } from "@terno/ai";
import { CallShareClient, cleanup } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startWorker, type Harness } from "./harness";
import { cloudMac, pair, routesLogged, type Mac } from "./share-macs";
import { email } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 30_000 };
const ROUTE = "terno-ai/anthropic/claude-test";
const config: ProviderConfig = { id: "anthropic", model: "claude-test", apiKey: "k", fetch, timeoutMs: 1000, maxRetries: 0 };
const input: DatedInput = {
  text: "Your electricity bill of $54.20 is due on November 20. Thanks for being a customer.",
  subject: "Your November bill",
  from: { name: "City Power", automated: true },
  reader: { name: "Nora Quill", addressed: "to" },
  to: ["Nora Quill"],
  cc: [],
  receivedAt: "Monday, 9 November 2026, 11:00",
  zone: "America/New_York",
  open: [],
  language: "en",
};

/** the model both Macs would call, counted; `gate` holds its answers until opened */
function model() {
  const inner = fakeTransport();
  const m = { asked: 0, gate: null as Promise<void> | null, transport: null as unknown as ModelTransport };
  m.transport = {
    complete: async (req) => {
      m.asked++;
      if (m.gate) await m.gate;
      return inner.complete(req);
    },
  };
  return m;
}

/** a Mac's AI client on the call cache, as AiService builds it for a background job under Terno AI */
const ai = (mac: Mac, transport: ModelTransport) =>
  createAi(config, {
    transport,
    share: new CallShareClient({ access: (o) => mac.devices.aiShare(o), localGuard: () => {}, clearPending: { get: async () => false, set: async () => {} }, now: Date.now, log: () => {} }).hook(ROUTE, new AbortController().signal, async () => true),
  });

async function twoMacs(tag: string) {
  const address = email(tag);
  const A = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true });
  const B = await cloudMac(h, { email: address, name: "Laptop", store: "idb" });
  await A.stepUp();
  await pair(A, B);
  return { A, B };
}

describe("plan 320: the call cache between two Macs against the real Worker", () => {
  it("Mac B's dated read is a cache hit of Mac A's: the model is asked once, and B's answer is A's", SLOW, async () => {
    const { A, B } = await twoMacs("calls-hit");
    const m = model();
    const read = await ai(A, m.transport).readDates(input);
    expect(m.asked).toBe(1);
    const from = h.logs.length;
    expect(await ai(B, m.transport).readDates(input)).toEqual(read);
    expect(m.asked).toBe(1);
    // B claimed and got the stored answer (or waited on A's put, which may still have been on its way)
    expect(routesLogged(h, from).map((l) => l.route)).toContain("calls/claim");
  });

  it("at the same moment: B waits on A's lease and gets A's answer when it's put; the model is asked once", SLOW, async () => {
    const { A, B } = await twoMacs("calls-wait");
    const m = model();
    let open!: () => void;
    m.gate = new Promise<void>((r) => (open = r));
    const first = ai(A, m.transport).readDates(input);
    await expect.poll(() => m.asked).toBe(1);
    const from = h.logs.length;
    const second = ai(B, m.transport).readDates(input);
    await expect.poll(() => routesLogged(h, from).map((l) => l.route)).toContain("calls/claim");
    await new Promise((r) => setTimeout(r, 300));
    open();
    expect(await second).toEqual(await first);
    expect(m.asked).toBe(1);
    expect(routesLogged(h, from).map((l) => l.route)).toContain("calls/wait");
  });

  it("\"Share AI work between devices\" turned off on A while its model call runs (A4): its lease is released, nothing is put, B asks itself at once", SLOW, async () => {
    const { A, B } = await twoMacs("calls-off-mid");
    const m = model();
    let open!: () => void;
    m.gate = new Promise<void>((r) => (open = r));
    const from = h.logs.length;
    const first = ai(A, m.transport).readDates(input);
    await expect.poll(() => m.asked).toBe(1);
    await A.devices.setSwitch("shareAiWork", false);
    await expect.poll(() => routesLogged(h, from).map((l) => l.route)).toContain("calls/release");
    open();
    await first;
    await new Promise((r) => setTimeout(r, 300));
    expect(routesLogged(h, from).map((l) => l.route)).not.toContain("calls/put");
    m.gate = null;
    await ai(B, m.transport).readDates(input);
    expect(m.asked).toBe(2);
  });

  it("with \"Share AI work between devices\" off on B, B asks the model itself and sends the object nothing", SLOW, async () => {
    const { A, B } = await twoMacs("calls-off");
    const m = model();
    await ai(A, m.transport).readDates(input);
    await B.devices.setSwitch("shareAiWork", false);
    const from = h.logs.length;
    await ai(B, m.transport).readDates(input);
    expect(m.asked).toBe(2);
    expect(routesLogged(h, from).filter((l) => l.route.startsWith("calls/"))).toEqual([]);
  });
});
