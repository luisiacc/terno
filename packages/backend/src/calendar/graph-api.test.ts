import { describe, expect, it } from "vitest";
import { classify, graphCalendarApi, GraphCalendarError, GRAPH_BODY_MAX } from "./graph-api";

type Seen = { url: URL; method: string; headers: Record<string, string>; body: unknown; redirect: RequestInit["redirect"] };

function fake(responses: (() => Response)[]) {
  const seen: Seen[] = [];
  const invalidated: string[] = [];
  let n = 0;
  const api = graphCalendarApi({
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url: new URL(url), method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined, redirect: init.redirect });
      const next = responses.shift();
      if (!next) throw new Error("no more responses");
      return next();
    }) as typeof fetch,
    tokens: { token: async () => `t${++n}`, invalidate: (t) => invalidated.push(t) },
    root: "https://graph.test/v1.0",
  });
  return { api, seen, invalidated };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const errorBody = (code: string) => ({ error: { code, message: "x" } });
const WINDOW = { start: "2026-01-01T00:00:00.000Z", end: "2029-01-01T00:00:00.000Z" };

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (error) {
    if (error instanceof GraphCalendarError) return error;
    throw error;
  }
  throw new Error("didn't fail");
};

describe("Graph's calendar API (plan 475 stage 3)", () => {
  it("the default calendar's delta: the window once, then Graph's own links; every read in UTC with immutable ids; redirects never followed", async () => {
    const next = "https://graph.test/v1.0/me/calendarView/delta?$skiptoken=abc";
    const delta = "https://graph.test/v1.0/me/calendarView/delta?$deltatoken=def";
    const { api, seen } = fake([json(200, { value: [{ id: "a" }], "@odata.nextLink": next }), json(200, { value: [{ id: "b", "@removed": { reason: "deleted" } }], "@odata.deltaLink": delta })]);
    expect(await api.delta({ window: WINDOW })).toEqual({ items: [{ id: "a" }], next, delta: null });
    expect(await api.delta({ link: next })).toEqual({ items: [{ id: "b", "@removed": { reason: "deleted" } }], next: null, delta });
    expect(seen[0]!.url.pathname).toBe("/v1.0/me/calendarView/delta");
    expect(Object.fromEntries(seen[0]!.url.searchParams)).toEqual({ startDateTime: WINDOW.start, endDateTime: WINDOW.end });
    expect(seen[1]!.url.href).toBe(next);
    for (const s of seen) {
      expect(s.headers.prefer).toBe('outlook.timezone="UTC", IdType="ImmutableId", odata.maxpagesize=200');
      expect(s.headers.authorization).toMatch(/^Bearer t/);
      expect(s.redirect).toBe("error");
    }
  });

  it("another calendar's view: bounded by the window, paged by Graph's next link", async () => {
    const { api, seen } = fake([json(200, { value: [], "@odata.nextLink": "https://graph.test/v1.0/me/calendars/c%3D1/calendarView?$skip=500" }), json(200, { value: [] })]);
    const p = await api.view("c=1", { window: WINDOW });
    await api.view("c=1", { link: p.next });
    expect(seen[0]!.url.pathname).toBe("/v1.0/me/calendars/c%3D1/calendarView");
    expect(Object.fromEntries(seen[0]!.url.searchParams)).toEqual({ startDateTime: WINDOW.start, endDateTime: WINDOW.end, $top: "500" });
    expect(seen[0]!.headers.prefer).toBe('outlook.timezone="UTC", IdType="ImmutableId"');
    expect(seen[1]!.url.searchParams.get("$skip")).toBe("500");
  });

  it("a link anywhere but Graph's own root is never kept nor followed", async () => {
    for (const evil of ["https://evil.test/v1.0/me/calendarView/delta?x", "https://graph.test/beta/me/events", "https://user:pw@graph.test/v1.0/me/events", "https://graph.test/v1.0/%2e%2e/admin", `https://graph.test/v1.0/${"x".repeat(17_000)}`]) {
      const { api } = fake([json(200, { value: [], "@odata.nextLink": evil })]);
      expect((await failure(api.delta({ window: WINDOW }))).failure, evil).toBe("bad");
    }
    const { api, seen } = fake([]);
    expect((await failure(api.delta({ link: "https://evil.test/v1.0/me/calendarView/delta" }))).failure).toBe("bad");
    expect(seen).toEqual([]);
    // a page with both links, or no value, isn't a page
    expect((await failure(fake([json(200, { value: [], "@odata.nextLink": "https://graph.test/v1.0/a", "@odata.deltaLink": "https://graph.test/v1.0/b" })]).api.delta({ window: WINDOW }))).failure).toBe("bad");
    expect((await failure(fake([json(200, { items: [] })]).api.calendars())).failure).toBe("bad");
  });

  it("a refused token is invalidated and the call tried once more; refused again, it's an auth failure", async () => {
    const ok = fake([json(401, errorBody("InvalidAuthenticationToken")), json(200, { value: [] })]);
    await ok.api.calendars();
    expect(ok.invalidated).toEqual(["t1"]);
    expect(ok.seen[1]!.headers.authorization).toBe("Bearer t2");
    const bad = fake([json(401, {}), json(401, {})]);
    expect((await failure(bad.api.calendars())).failure).toBe("auth");
    expect(bad.seen).toHaveLength(2);
  });

  it("writes: a create named by its transactionId, an update and a delete that promise no condition", async () => {
    const { api, seen } = fake([json(201, { id: "e1" }), json(200, { id: "e1" }), () => new Response(null, { status: 204 })]);
    await api.create("cal", { subject: "x", transactionId: "7c4b" });
    await api.update("e/1", { subject: "y" });
    await api.remove("e/1");
    expect(seen.map((s) => [s.method, s.url.pathname])).toEqual([["POST", "/v1.0/me/calendars/cal/events"], ["PATCH", "/v1.0/me/events/e%2F1"], ["DELETE", "/v1.0/me/events/e%2F1"]]);
    expect(seen[0]!.body).toEqual({ subject: "x", transactionId: "7c4b" });
    for (const s of seen) expect(Object.keys(s.headers).map((h) => h.toLowerCase())).not.toContain("if-match");
  });

  it("errors as Graph says them", () => {
    const h = (o: Record<string, string> = {}) => new Headers(o);
    const now = Date.parse("2027-01-01T00:00:00Z");
    expect(classify(403, JSON.stringify(errorBody("ErrorAccessDenied")), h())).toMatchObject({ failure: "refused", code: "ErrorAccessDenied" });
    expect(classify(403, "", h()).failure).toBe("refused");
    expect(classify(400, JSON.stringify(errorBody("ErrorAccessDenied")), h()).failure).toBe("refused");
    expect(classify(429, JSON.stringify(errorBody("ApplicationThrottled")), h({ "retry-after": "12" }))).toMatchObject({ failure: "quota", retryAfterMs: 12_000 });
    expect(classify(429, "", h())).toMatchObject({ failure: "quota", retryAfterMs: null });
    expect(classify(503, "", h({ "retry-after": "Fri, 01 Jan 2027 00:00:30 GMT" }), {}, now)).toMatchObject({ failure: "quota", retryAfterMs: 30_000 });
    expect(classify(503, "", h()).failure).toBe("server");
    expect(classify(410, "", h(), { delta: true }).failure).toBe("gone");
    expect(classify(400, JSON.stringify({ error: { code: "BadRequest", innerError: { code: "syncStateNotFound" } } }), h(), { delta: true }).failure).toBe("gone");
    // syncStateNotFound is a delta's word: elsewhere a 400 is a bad request
    expect(classify(400, JSON.stringify(errorBody("syncStateNotFound")), h()).failure).toBe("bad");
    expect(classify(404, JSON.stringify(errorBody("ErrorItemNotFound")), h()).failure).toBe("notFound");
    expect(classify(409, "", h()).failure).toBe("conflict");
    expect(classify(500, "", h()).failure).toBe("server");
    expect(classify(400, "not json", h())).toMatchObject({ failure: "bad", code: null });
  });

  it("a delta's expiry, a network failure, an unreadable body and one past the bound", async () => {
    expect((await failure(fake([json(410, {})]).api.delta({ link: "https://graph.test/v1.0/me/calendarView/delta?$deltatoken=x" }))).failure).toBe("gone");
    const down = graphCalendarApi({ fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch, tokens: { token: async () => "t", invalidate() {} }, root: "https://graph.test/v1.0" });
    expect((await failure(down.calendars())).failure).toBe("network");
    expect((await failure(fake([() => new Response("{nope", { status: 200 })]).api.calendars())).failure).toBe("server");
    expect((await failure(fake([() => new Response("{}", { status: 200, headers: { "content-length": String(GRAPH_BODY_MAX + 1) } })]).api.calendars())).failure).toBe("bad");
  });
});
