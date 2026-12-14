import { afterEach, expect, it, vi } from "vitest";
import { ProviderCooldown, ProviderCooldownError } from "./provider-cooldown";
import { RETIRED_DRAIN_MS, createNetworkPolicy, streamResponse } from "./net-policy";

const gates: ProviderCooldown[] = [];
afterEach(async () => { for (const gate of gates.splice(0)) await gate.close(); });
async function policy(live: () => boolean = () => true) {
  let raw: string | null = null;
  const gate = await ProviderCooldown.open({ read: async () => raw, update: async (fn) => { const result = fn(raw); raw = result.encoded; return result.result; } }, { wallNow: () => 1000, elapsedNow: () => 10, random: () => 0.5 });
  gates.push(gate);
  return gate.requestsFor("a".repeat(64), live);
}
const descriptor = { request: { endpoint: "gmail-api", purpose: "mail" } } as const;

it("freezes a managed Google Request before awaiting admission and refuses redirects", async () => {
  const sent: Request[] = [];
  const net = createNetworkPolicy({ fetch: async (input) => { sent.push(input as Request); return new Response("{}"); } });
  const headers = new Headers({ authorization: "Bearer synthetic-original" });
  const body = new URLSearchParams({ value: "original" });
  const init = { method: "POST", headers, body, redirect: "follow" as const };
  const result = net.fetchProvider(await policy(), descriptor)("https://gmail.googleapis.com/test", init);
  headers.set("authorization", "Bearer synthetic-mutated"); body.set("value", "mutated");
  init.method = "DELETE";
  const response = await result;
  expect(sent).toHaveLength(1);
  expect(sent[0]!.method).toBe("POST");
  expect(sent[0]!.headers.get("authorization")).toBe("Bearer synthetic-original");
  expect(await sent[0]!.text()).toBe("value=original");
  expect(sent[0]!.redirect).toBe("error");
  expect(await response.text()).toBe("{}");
  expect(net.providerPending()).toBe(0);
});

/** React Native's Request and Response (whatwg-fetch's): `redirect` isn't kept, and a stream given as a body is dropped */
class PhoneRequest extends Request {
  constructor(input: ConstructorParameters<typeof Request>[0], init?: ConstructorParameters<typeof Request>[1]) { super(input, { ...init, redirect: "follow" }); }
}
class PhoneResponse extends Response {
  constructor(body?: ConstructorParameters<typeof Response>[0], init?: ResponseInit) { super(body instanceof ReadableStream ? null : body, init); }
}

it("on the phone a provider's answer keeps its body, read as a stream or whole, and the redirect refusal reaches the fetch (Astra's plan 379 review, P0 and P1)", async () => {
  vi.stubGlobal("Request", PhoneRequest);
  vi.stubGlobal("Response", PhoneResponse);
  const inits: (RequestInit | undefined)[] = [];
  let net: ReturnType<typeof createNetworkPolicy>;
  try {
    // the transport answers as Expo's fetch does, with a streaming body (called once the globals are back)
    net = createNetworkPolicy({ fetch: async (_input, init) => { inits.push(init); return new Response('{"access_token":"t"}'); } });
  } finally { vi.unstubAllGlobals(); }
  const request = net.fetchProvider(await policy(), descriptor);
  const streamed = await request("https://oauth2.googleapis.com/token");
  // the sign-in's token answer is read from the stream (readJsonObject)
  const reader = streamed.body!.getReader();
  let raw = "";
  for (let c = await reader.read(); !c.done; c = await reader.read()) raw += new TextDecoder().decode(c.value);
  expect(JSON.parse(raw)).toEqual({ access_token: "t" });
  expect(await (await request("https://oauth2.googleapis.com/token")).json()).toEqual({ access_token: "t" });
  const whole = await request("https://oauth2.googleapis.com/token");
  expect(await whole.text()).toBe('{"access_token":"t"}');
  await expect(whole.text()).rejects.toThrow(TypeError);
  expect(inits.every((i) => i?.redirect === "error")).toBe(true);
  expect(net.providerPending()).toBe(0);
});

it("on the phone a body read in part is used, and a clone reads the whole (Astra's review of step 4)", async () => {
  const stream = () => new Response('{"a":1}').body!;
  const partly = streamResponse(PhoneResponse, stream(), { status: 200 });
  const reader = partly.body!.getReader();
  await reader.read();
  reader.releaseLock();
  expect(partly.bodyUsed).toBe(true);
  await expect(partly.text()).rejects.toThrow(TypeError);
  const whole = streamResponse(PhoneResponse, stream(), { status: 200, headers: { "content-type": "application/json" } });
  const copy = whole.clone();
  expect(await copy.text()).toBe('{"a":1}');
  expect(await whole.json()).toEqual({ a: 1 });
  expect((await streamResponse(PhoneResponse, stream(), { headers: { "content-type": "application/json" } }).blob()).type).toBe("application/json");
});

it("on the phone a body changed after the call is never what's sent (Astra's review of step 4)", async () => {
  /** React Native's Request: it keeps the body it was given, and Expo's fetch sends that one */
  class KeepingRequest extends Request {
    readonly _bodyInit: unknown;
    constructor(input: ConstructorParameters<typeof Request>[0], init?: ConstructorParameters<typeof Request>[1]) { super(input, init); this._bodyInit = init?.body; }
  }
  vi.stubGlobal("Request", KeepingRequest);
  let net: ReturnType<typeof createNetworkPolicy>;
  const sent: string[] = [];
  try {
    net = createNetworkPolicy({ fetch: async (input) => { sent.push(String((input as KeepingRequest)._bodyInit)); return new Response("{}"); } });
  } finally { vi.unstubAllGlobals(); }
  const body = new URLSearchParams({ code: "original" });
  const result = net.fetchProvider(await policy(), descriptor)("https://oauth2.googleapis.com/token", { method: "POST", body });
  body.set("code", "mutated");
  await result;
  expect(sent).toEqual(["code=original"]);
});

it("streamResponse keeps a Response that holds its stream as it is", () => {
  const body = new ReadableStream<Uint8Array>();
  const response = streamResponse(Response, body, { status: 201 });
  expect(response.body).toBe(body);
  expect(response.status).toBe(201);
});

it("holds one shared bounded physical pool while bodies are open; a settled cancel frees its slot (plan 262)", async () => {
  const transport = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ pull() {}, cancel() {} })));
  const net = createNetworkPolicy({ fetch: transport });
  const fetchA = net.fetchProvider(await policy(), descriptor), fetchB = net.fetchProvider(await policy(), descriptor);
  const responses: Response[] = [];
  for (let i = 0; i < 64; i++) responses.push(await (i % 2 ? fetchA : fetchB)("https://gmail.googleapis.com/test"));
  expect(net.providerPending()).toBe(64);
  await expect(fetchA("https://gmail.googleapis.com/denied")).rejects.toBeInstanceOf(ProviderCooldownError);
  expect(transport).toHaveBeenCalledTimes(64);
  await responses[0]!.body!.cancel();
  expect(net.providerPending()).toBe(63);
  responses.push(await fetchA("https://gmail.googleapis.com/admitted"));
  expect(transport).toHaveBeenCalledTimes(65);
  await Promise.all(responses.slice(1).map((r) => r.body!.cancel()));
  expect(net.providerPending()).toBe(0);
});

/** A fetch as the Fetch Standard has it: aborting the signal rejects a pending fetch and errors a streaming body. */
function standardFetch(answer?: (request: Request) => Response | undefined) {
  return vi.fn(async (input: Parameters<typeof fetch>[0]) => {
    const request = input as Request;
    const ready = answer?.(request);
    if (ready) return ready;
    return new Promise<Response>((_, reject) => {
      if (request.signal.aborted) reject(request.signal.reason);
      else request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
    });
  });
}

it("an aborted request gives its slot back: deadlines and resets never wear the pool down (plan 262)", async () => {
  // the incident: a long run of timeouts and network resets left background sync refused for good
  const transport = standardFetch();
  const net = createNetworkPolicy({ fetch: transport });
  const request = net.fetchProvider(await policy(), { ...descriptor, admission: "background" });
  for (let i = 0; i < 100; i++) {
    const abort = new AbortController();
    const pending = request("https://gmail.googleapis.com/history", { signal: abort.signal });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(i + 1));
    expect(net.providerPending()).toBe(1);
    abort.abort(new DOMException("no answer", "TimeoutError"));
    await expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    expect(net.providerPending()).toBe(0);
  }
  expect(net.providerAvailable("background")).toBe(true);
});

it("62 aborted background requests leave the 63rd admitted to the transport (plan 262)", async () => {
  const transport = standardFetch();
  const net = createNetworkPolicy({ fetch: transport });
  const request = net.fetchProvider(await policy(), { ...descriptor, admission: "background" });
  const aborts = Array.from({ length: 62 }, () => new AbortController());
  const pending = aborts.map((abort) => request("https://gmail.googleapis.com/history", { signal: abort.signal }).catch((error: unknown) => error));
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(62));
  expect(net.providerAvailable("background")).toBe(false);
  for (const abort of aborts) abort.abort(new DOMException("no answer", "TimeoutError"));
  await Promise.all(pending);
  expect(net.providerPending()).toBe(0);
  const next = new AbortController();
  const admitted = request("https://gmail.googleapis.com/history", { signal: next.signal }).catch((error: unknown) => error);
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(63));
  next.abort(); await admitted;
  expect(net.providerPending()).toBe(0);
});

it("a fetch that throws synchronously gives its slot back", async () => {
  let calls = 0;
  const net = createNetworkPolicy({ fetch: ((() => { if (++calls === 1) throw new TypeError("synthetic synchronous failure"); return Promise.resolve(new Response("{}")); }) as unknown) as typeof fetch });
  const request = net.fetchProvider(await policy(), { ...descriptor, admission: "background" });
  await expect(request("https://gmail.googleapis.com/first")).rejects.toThrow("synthetic synchronous failure");
  expect(net.providerPending()).toBe(0);
  expect(await (await request("https://gmail.googleapis.com/second")).text()).toBe("{}");
  expect(net.providerPending()).toBe(0);
});

it("an idle body's native error frees the slot with nobody reading", async () => {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const net = createNetworkPolicy({ fetch: async () => new Response(new ReadableStream<Uint8Array>({ start(c) { body = c; } }, { highWaterMark: 0 })) });
  const response = await net.fetchProvider(await policy(), descriptor)("https://gmail.googleapis.com/test");
  expect(net.providerPending()).toBe(1);
  body.error(new TypeError("synthetic connection reset"));
  await expect.poll(() => net.providerPending()).toBe(0);
  await expect(response.text()).rejects.toThrow("synthetic connection reset");
});

it("an abort while a pending read waits holds the slot until the transport's cancel settles", async () => {
  let settle!: () => void, pulled!: () => void;
  const pulling = new Promise<void>((resolve) => { pulled = resolve; });
  const net = createNetworkPolicy({ fetch: async () => new Response(new ReadableStream<Uint8Array>({
    pull() { pulled(); return new Promise<void>(() => {}); },
    cancel() { return new Promise<void>((resolve) => { settle = resolve; }); },
  }, { highWaterMark: 0 })) });
  const abort = new AbortController();
  const response = await net.fetchProvider(await policy(), descriptor)("https://gmail.googleapis.com/test", { signal: abort.signal });
  const read = response.text().catch((error: unknown) => error);
  await pulling;
  abort.abort();
  expect(await read).toMatchObject({ name: "AbortError" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(net.providerPending()).toBe(1); // the stream closed; the transport hasn't said it's done
  settle();
  await expect.poll(() => net.providerPending()).toBe(0);
});

it("an abort while a 429's pause is still being saved frees the slot first, and the pause is still saved", async () => {
  let save!: () => void, entered!: () => void;
  const saving = new Promise<void>((resolve) => { save = resolve; });
  const writing = new Promise<void>((resolve) => { entered = resolve; });
  let raw: string | null = null;
  const gate = await ProviderCooldown.open({ read: async () => raw, update: async (fn) => { entered(); await saving; const result = fn(raw); raw = result.encoded; return result.result; } }, { wallNow: () => 1000, elapsedNow: () => 10, random: () => 0.5 });
  gates.push(gate);
  const net = createNetworkPolicy({ fetch: async () => new Response(new ReadableStream<Uint8Array>({ pull() {} }), { status: 429, headers: { "retry-after": "120" } }) });
  const abort = new AbortController();
  let outcome: unknown = "pending";
  const result = net.fetchProvider(gate.requestsFor("a".repeat(64)), descriptor)("https://gmail.googleapis.com/test", { signal: abort.signal }).then((r) => r, (error: unknown) => error);
  void result.then((value) => { outcome = value; });
  try {
    await writing;
    expect(outcome).toBe("pending");
    expect(net.providerPending()).toBe(1);
    abort.abort();
    await expect.poll(() => net.providerPending()).toBe(0);
    expect(outcome).toBe("pending");
  } finally { save(); }
  await result;
  expect(raw).not.toBeNull();
  expect(gate.state("a".repeat(64), "gmail-api").kind).not.toBe("ready");
});

it("a 429 whose body has already ended keeps its slot until its pause is installed", async () => {
  // a closed body would otherwise free the slot before headers429 ran, for a request the pause should refuse
  const base = await policy();
  let pendingAtObservation = -1;
  const net = createNetworkPolicy({ fetch: async () => new Response(new ReadableStream<Uint8Array>({ start(c) { c.close(); } }), { status: 429, headers: { "retry-after": "120" } }) });
  const observed: typeof base = { ...base, reserve: (input) => {
    const ticket = base.reserve(input);
    return { ...ticket, headers429: (evidence) => { pendingAtObservation = net.providerPending(); return ticket.headers429(evidence); } };
  } };
  const response = await net.fetchProvider(observed, descriptor)("https://gmail.googleapis.com/test");
  expect(pendingAtObservation).toBe(1);
  expect(response.status).toBe(429);
  await expect.poll(() => net.providerPending()).toBe(0);
});

it("the native end reaches a caller that holds a reader but isn't reading", async () => {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const net = createNetworkPolicy({ fetch: async () => new Response(new ReadableStream<Uint8Array>({ start(c) { body = c; } }, { highWaterMark: 0 })) });
  const request = net.fetchProvider(await policy(), descriptor);
  const failing = (await request("https://gmail.googleapis.com/a")).body!.getReader();
  body.error(new TypeError("synthetic reset"));
  await expect(failing.closed).rejects.toThrow("synthetic reset");
  const ending = (await request("https://gmail.googleapis.com/b")).body!.getReader();
  body.close();
  await expect(ending.closed).resolves.toBeUndefined();
  expect(net.providerPending()).toBe(0);
});

it("an abort after headers frees the slot though nobody reads the body, and the body reads as the abort", async () => {
  let cancelled = 0;
  const net = createNetworkPolicy({ fetch: standardFetch(() => new Response(new ReadableStream<Uint8Array>({ pull() {}, cancel() { cancelled++; } }))) });
  const abort = new AbortController();
  const response = await net.fetchProvider(await policy(), descriptor)("https://gmail.googleapis.com/test", { signal: abort.signal });
  expect(net.providerPending()).toBe(1);
  abort.abort();
  await expect.poll(() => net.providerPending()).toBe(0);
  expect(cancelled).toBe(1);
  await expect(response.text()).rejects.toMatchObject({ name: "AbortError" });
  expect(net.providerPending()).toBe(0);
});

it.each(["EOF first", "abort first"] as const)("an abort racing EOF on an in-flight read releases once (%s)", async (order) => {
  let body!: ReadableStreamDefaultController<Uint8Array>, pulled!: () => void;
  const pulling = new Promise<void>((resolve) => { pulled = resolve; });
  const net = createNetworkPolicy({ fetch: standardFetch(() => new Response(new ReadableStream<Uint8Array>({ start(c) { body = c; }, pull() { pulled(); } }, { highWaterMark: 0 }))) });
  const abort = new AbortController();
  const request = net.fetchProvider(await policy(), { ...descriptor, admission: "background" });
  const response = await request("https://gmail.googleapis.com/test", { signal: abort.signal });
  const read = response.text().catch(() => "aborted");
  await pulling;
  if (order === "EOF first") { body.close(); abort.abort(); }
  else { abort.abort(); await Promise.resolve(); await Promise.resolve(); try { body.close(); } catch { /* the abort cancelled it */ } }
  // a native EOF that came first is the end; an abort that came first is
  expect(await read).toBe(order === "EOF first" ? "" : "aborted");
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(net.providerPending()).toBe(0);
  expect(net.providerAvailable("background")).toBe(true);
  const next = await request("https://gmail.googleapis.com/next");
  expect(net.providerPending()).toBe(1);
  await next.body?.cancel();
  expect(net.providerPending()).toBe(0);
});

it.each([200, 429])("drains a retired %s response without publishing headers and retains capacity until native EOF", async (status) => {
  let live = true;
  let resolveResponse!: (response: Response) => void;
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = vi.fn();
  const headers = vi.fn();
  let signal: AbortSignal | undefined;
  const net = createNetworkPolicy({ fetch: async (input) => {
    signal = (input as Request).signal;
    return new Promise<Response>((resolve) => { resolveResponse = resolve; });
  } });
  const result = net.fetchProvider(await policy(() => live), { ...descriptor, onHeaders: headers })("https://gmail.googleapis.com/test");
  await vi.waitFor(() => expect(resolveResponse).toBeDefined());
  expect(net.providerPending()).toBe(1);
  live = false;
  resolveResponse(new Response(new ReadableStream<Uint8Array>({ start(c) { controller = c; }, cancel: cancelled }), { status, headers: { "retry-after": "120" } }));
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(signal?.aborted).toBe(false);
  expect(headers).not.toHaveBeenCalled();
  expect(net.providerPending()).toBe(1);
  expect(cancelled).not.toHaveBeenCalled();
  controller.enqueue(new Uint8Array([1, 2, 3]));
  expect(net.providerPending()).toBe(1);
  controller.close();
  await expect.poll(() => net.providerPending()).toBe(0);
  expect(cancelled).not.toHaveBeenCalled();
});


it("a retired body's native failure releases its slot", async () => {
  let live = true;
  let deliver!: (response: Response) => void;
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const net = createNetworkPolicy({ fetch: async () => new Promise<Response>((resolve) => { deliver = resolve; }) });
  const result = net.fetchProvider(await policy(() => live), descriptor)("https://gmail.googleapis.com/test");
  await vi.waitFor(() => expect(deliver).toBeDefined());
  live = false;
  deliver(new Response(new ReadableStream<Uint8Array>({ start(c) { body = c; } })));
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(net.providerPending()).toBe(1);
  body.error(new Error("synthetic body failure"));
  await expect.poll(() => net.providerPending()).toBe(0);
});

it("a retired body the transport errors on abort releases its slot without a cancel (plan 262)", async () => {
  let live = true;
  let deliver!: (response: Response) => void;
  const cancelled = vi.fn();
  const abort = new AbortController();
  // as the Fetch Standard has it: the abort errors the streaming body (the transport's listener runs before ours)
  const net = createNetworkPolicy({ fetch: async (input) => new Promise<Response>((resolve) => { deliver = (response) => resolve(response); void input; }) });
  const result = net.fetchProvider(await policy(() => live), descriptor)("https://gmail.googleapis.com/test", { signal: abort.signal });
  await vi.waitFor(() => expect(deliver).toBeDefined());
  live = false;
  let body!: ReadableStreamDefaultController<Uint8Array>;
  abort.signal.addEventListener("abort", () => body.error(abort.signal.reason), { once: true });
  deliver(new Response(new ReadableStream<Uint8Array>({ start(c) { body = c; }, cancel: cancelled })));
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(net.providerPending()).toBe(1);
  abort.abort();
  await expect.poll(() => net.providerPending()).toBe(0);
  expect(cancelled).not.toHaveBeenCalled();
});

it("a retired response whose request is aborted mid-drain is cancelled and frees its slot", async () => {
  let live = true;
  let deliver!: (response: Response) => void;
  let cancelled = 0;
  const abort = new AbortController();
  const net = createNetworkPolicy({ fetch: async () => new Promise<Response>((resolve) => { deliver = resolve; }) });
  const result = net.fetchProvider(await policy(() => live), descriptor)("https://gmail.googleapis.com/test", { signal: abort.signal });
  await vi.waitFor(() => expect(deliver).toBeDefined());
  live = false;
  deliver(new Response(new ReadableStream<Uint8Array>({ pull() {}, cancel() { cancelled++; } })));
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(net.providerPending()).toBe(1);
  abort.abort();
  await expect.poll(() => net.providerPending()).toBe(0);
  expect(cancelled).toBe(1);
});

it("a retired drain unlocks the native body when it ends", async () => {
  let live = true;
  let deliver!: (response: Response) => void;
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const net = createNetworkPolicy({ fetch: async () => new Promise<Response>((resolve) => { deliver = resolve; }) });
  const result = net.fetchProvider(await policy(() => live), descriptor)("https://gmail.googleapis.com/test");
  await vi.waitFor(() => expect(deliver).toBeDefined());
  live = false;
  const source = new Response(new ReadableStream<Uint8Array>({ start(c) { body = c; } }));
  deliver(source);
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(source.body!.locked).toBe(true);
  body.close();
  await expect.poll(() => net.providerPending()).toBe(0);
  await expect.poll(() => source.body!.locked).toBe(false);
});

it("a retired body that stalls is cancelled after its drain bound, and frees its slot", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let live = true;
    let deliver!: (response: Response) => void;
    const cancelled = vi.fn();
    const net = createNetworkPolicy({ fetch: async () => new Promise<Response>((resolve) => { deliver = resolve; }) });
    const result = net.fetchProvider(await policy(() => live), descriptor)("https://gmail.googleapis.com/send");
    await vi.waitFor(() => expect(deliver).toBeDefined());
    live = false;
    deliver(new Response(new ReadableStream<Uint8Array>({ pull() {}, cancel: cancelled })));
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    vi.advanceTimersByTime(RETIRED_DRAIN_MS - 1);
    await Promise.resolve();
    expect(net.providerPending()).toBe(1);
    vi.advanceTimersByTime(1);
    await expect.poll(() => net.providerPending()).toBe(0);
    expect(cancelled).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it("releases a retired response with no native body", async () => {
  let live = true;
  let deliver!: (response: Response) => void;
  const net = createNetworkPolicy({ fetch: async () => new Promise<Response>((resolve) => { deliver = resolve; }) });
  const result = net.fetchProvider(await policy(() => live), descriptor)("https://gmail.googleapis.com/test");
  await vi.waitFor(() => expect(deliver).toBeDefined());
  live = false;
  deliver(new Response(null, { status: 204 }));
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(net.providerPending()).toBe(0);
});

it("bounds overflow disposal and releases only a proven native terminal before repeated recovery", async () => {
  const { readResponseText } = await import("../../mail/src/http-body");
  const net = createNetworkPolicy({ fetch: async (input) => {
    expect(input).toBeInstanceOf(Request);
    let sent = 0;
    return new Response(new ReadableStream<Uint8Array>({ pull(c) {
      if (++sent > 20) c.close();
      else c.enqueue(new Uint8Array(16_384));
    } }));
  } });
  const request = net.fetchProvider(await policy(), descriptor);
  for (let i = 0; i < 65; i++) {
    const response = await request("https://gmail.googleapis.com/history");
    await expect(readResponseText(response, 256 * 1024, new AbortController().signal)).rejects.toMatchObject({ name: "ResponseBodyLimitError" });
    await expect.poll(() => net.providerPending()).toBe(0);
  }
  const response = await request("https://gmail.googleapis.com/recovered");
  await response.arrayBuffer();
  expect(net.providerPending()).toBe(0);
});

it("cancels an over-limit body at once: no tail is read, and the slot comes back (plan 262)", async () => {
  const { readResponseText } = await import("../../mail/src/http-body");
  let reads = 0, canceled = false;
  const net = createNetworkPolicy({ fetch: async () => new Response(new ReadableStream<Uint8Array>({
    pull(c) { reads++; if (reads <= 33) c.enqueue(new Uint8Array(16_384)); },
    cancel() { canceled = true; },
  }, { highWaterMark: 0 })) });
  const response = await net.fetchProvider(await policy(), descriptor)("https://gmail.googleapis.com/history");
  await expect(readResponseText(response, 256 * 1024, new AbortController().signal)).rejects.toMatchObject({ name: "ResponseBodyLimitError" });
  await expect.poll(() => net.providerPending()).toBe(0);
  expect(reads).toBe(17); // 16 chunks fill the limit, the 17th crosses it; a stalled tail could hold the slot for good
  expect(canceled).toBe(true);
});

it("Node's own fetch on loopback: an abort before headers and one mid-body both give the slot back (plan 262)", async () => {
  const { createServer } = await import("node:http");
  const responses = new Set<import("node:http").ServerResponse>();
  const server = createServer((req, res) => {
    responses.add(res);
    if (req.url === "/stream") { res.writeHead(200, { "content-type": "application/octet-stream" }); res.write(new Uint8Array(1024)); }
    // "/hang": no answer at all
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as import("node:net").AddressInfo;
  try {
    const net = createNetworkPolicy({ fetch: globalThis.fetch });
    const request = net.fetchProvider(await policy(), { ...descriptor, admission: "background" });
    const before = new AbortController();
    const hanging = request(`http://127.0.0.1:${port}/hang`, { signal: before.signal });
    await vi.waitFor(() => expect(responses.size).toBe(1));
    expect(net.providerPending()).toBe(1);
    before.abort();
    await expect(hanging).rejects.toMatchObject({ name: "AbortError" });
    expect(net.providerPending()).toBe(0);
    const during = new AbortController();
    const response = await request(`http://127.0.0.1:${port}/stream`, { signal: during.signal });
    const reader = response.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    expect(net.providerPending()).toBe(1);
    during.abort();
    await expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
    await expect.poll(() => net.providerPending()).toBe(0);
  } finally {
    for (const res of responses) res.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("the last chunk before EOF always reaches the caller (a stream closes before the read that emptied it resolves)", async () => {
  const bytes = new TextEncoder().encode('{"historyId":"11"}');
  const net = createNetworkPolicy({ fetch: async () => new Response(new ReadableStream<Uint8Array>({
    start(c) { for (const byte of bytes) c.enqueue(new Uint8Array([byte])); c.close(); },
  })) });
  const response = await net.fetchProvider(await policy(), descriptor)("https://gmail.googleapis.com/history");
  expect(await response.text()).toBe('{"historyId":"11"}');
  expect(net.providerPending()).toBe(0);
});

it("plan 451: the request record keeps an answer's status and a failure's known name; another name, or one that throws, is 'failed', and the slot comes back", async () => {
  let fail: unknown = null;
  const net = createNetworkPolicy({ fetch: async () => { if (fail) throw fail; return new Response("{}", { status: 200 }); } });
  const request = net.fetchProvider(await policy(), descriptor);
  await (await request("https://gmail.googleapis.com/a")).text();
  fail = new DOMException("no answer", "TimeoutError");
  await expect(request("https://gmail.googleapis.com/b")).rejects.toBeTruthy();
  // Codex code review 6: an error's name is anyone's text, and its getter may throw
  fail = Object.assign(new Error("x"), { name: "someone@example.com" });
  await expect(request("https://gmail.googleapis.com/c")).rejects.toBeTruthy();
  fail = Object.defineProperty(new Error("x"), "name", { get() { throw new Error("no"); } });
  await expect(request("https://gmail.googleapis.com/d")).rejects.toBeTruthy();
  const seen = net.providerRequests();
  expect(seen.recent.map((r) => r.outcome)).toEqual([200, "TimeoutError", "failed", "failed"]);
  expect(seen.recent.every((r) => r.endpoint === "gmail-api")).toBe(true);
  expect(JSON.stringify(seen)).not.toContain("example.com");
  expect(JSON.stringify(seen)).not.toContain("googleapis");
  expect(seen.inFlight).toEqual([]);
  expect(net.providerPending()).toBe(0);
});
