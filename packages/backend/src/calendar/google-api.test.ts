import { describe, expect, it } from "vitest";
import { classify, googleCalendarApi, GoogleCalendarError, GOOGLE_BODY_MAX } from "./google-api";

type Seen = { url: URL; method: string; headers: Record<string, string>; body: unknown };

function fake(responses: (() => Response)[]) {
  const seen: Seen[] = [];
  const invalidated: string[] = [];
  let n = 0;
  const api = googleCalendarApi({
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url: new URL(url), method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const next = responses.shift();
      if (!next) throw new Error("no more responses");
      return next();
    }) as typeof fetch,
    tokens: { token: async () => `t${++n}`, invalidate: (t) => invalidated.push(t) },
    root: "https://calendar.test/v3",
  });
  return { api, seen, invalidated };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const errorBody = (reason: string) => ({ error: { errors: [{ reason }], code: 0, message: "x" } });

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (error) {
    if (error instanceof GoogleCalendarError) return error;
    throw error;
  }
  throw new Error("didn't fail");
};

describe("Google Calendar's API (plan 475 stage 2)", () => {
  it("reads events as series and their changed occurrences, the same parameters on every page, the sync token alone after", async () => {
    const { api, seen } = fake([json(200, { items: [{ id: "a" }], nextPageToken: "p2", timeZone: "Europe/Madrid" }), json(200, { items: [], nextSyncToken: "s1" }), json(200, { items: [{ id: "a", status: "cancelled" }], nextSyncToken: "s2" })]);
    const first = await api.events("me@x.com", {});
    expect(first).toMatchObject({ items: [{ id: "a" }], nextPageToken: "p2", nextSyncToken: null, timeZone: "Europe/Madrid" });
    const last = await api.events("me@x.com", { pageToken: "p2" });
    expect(last.nextSyncToken).toBe("s1");
    await api.events("me@x.com", { syncToken: "s1" });
    expect(seen[0]!.url.pathname).toBe("/v3/calendars/me%40x.com/events");
    expect(Object.fromEntries(seen[0]!.url.searchParams)).toEqual({ singleEvents: "false", maxResults: "2500" });
    expect(Object.fromEntries(seen[1]!.url.searchParams)).toEqual({ singleEvents: "false", maxResults: "2500", pageToken: "p2" });
    // no time bounds beside a sync token (events.list refuses them together)
    expect(Object.fromEntries(seen[2]!.url.searchParams)).toEqual({ singleEvents: "false", maxResults: "2500", syncToken: "s1" });
    expect(seen[0]!.headers.authorization).toBe("Bearer t1");
  });

  it("a refused token is invalidated and the call tried once more; refused again, it's an auth failure", async () => {
    const ok = fake([json(401, errorBody("authError")), json(200, { items: [] })]);
    await ok.api.calendarList();
    expect(ok.invalidated).toEqual(["t1"]);
    // those hidden from Google's own list too (plan 532)
    expect(ok.seen[1]!.url.searchParams.get("showHidden")).toBe("true");
    expect(ok.seen[1]!.headers.authorization).toBe("Bearer t2");
    const bad = fake([json(401, errorBody("authError")), json(401, errorBody("authError"))]);
    expect((await failure(bad.api.calendarList())).failure).toBe("auth");
    expect(bad.seen).toHaveLength(2);
  });

  it("reads Google's reasons: a missing calendar permission is refused (mail is fine), limits are quota with their wait", () => {
    const h = new Headers({ "retry-after": "30" });
    expect(classify(403, JSON.stringify(errorBody("insufficientPermissions")), new Headers()).failure).toBe("refused");
    expect(classify(403, JSON.stringify({ error: { status: "PERMISSION_DENIED", details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } }), new Headers()).failure).toBe("refused");
    expect(classify(403, JSON.stringify(errorBody("rateLimitExceeded")), h)).toMatchObject({ failure: "quota", retryAfterMs: 30_000 });
    expect(classify(403, JSON.stringify(errorBody("calendarUsageLimits")), new Headers()).failure).toBe("quota");
    expect(classify(429, "", new Headers()).failure).toBe("quota");
    expect(classify(403, JSON.stringify(errorBody("forbiddenForNonOrganizer")), new Headers()).failure).toBe("forbidden");
    expect(classify(410, JSON.stringify(errorBody("fullSyncRequired")), new Headers()).failure).toBe("gone");
    expect(classify(412, "", new Headers()).failure).toBe("conflict");
    expect(classify(409, JSON.stringify(errorBody("duplicate")), new Headers()).failure).toBe("duplicate");
    expect(classify(404, "", new Headers()).failure).toBe("notFound");
    expect(classify(503, "", new Headers()).failure).toBe("server");
    expect(classify(400, "not json", new Headers()).failure).toBe("bad");
    // a date in Retry-After
    expect(classify(429, "", new Headers({ "retry-after": new Date(60_000).toUTCString() }), 0).retryAfterMs).toBe(60_000);
  });

  it("a sync token Google no longer takes is gone (everything is read again)", async () => {
    const { api } = fake([json(410, errorBody("fullSyncRequired"))]);
    expect((await failure(api.events("c", { syncToken: "old" }))).failure).toBe("gone");
  });

  it("writes: an insert names the event by Terno's id alone, a change and a delete under the etag read, guests' mail chosen every time", async () => {
    const { api, seen } = fake([json(200, { id: "abc12" }), json(200, { id: "abc12", etag: '"2"' }), () => new Response(null, { status: 204 }), json(412, errorBody("conditionNotMet"))]);
    await api.insert("c", { id: "abc12", iCalUID: "u@terno", summary: "Lunch" }, "none");
    await api.patch("c", "abc12", { summary: "Dinner" }, '"1"', "all");
    await api.remove("c", "abc12", '"2"', "none");
    expect(seen[0]).toMatchObject({ method: "POST", body: { id: "abc12", summary: "Lunch" } });
    expect(seen[0]!.body).not.toHaveProperty("iCalUID");
    expect(seen[0]!.url.searchParams.get("sendUpdates")).toBe("none");
    expect(seen[1]).toMatchObject({ method: "PATCH", headers: { "if-match": '"1"' } });
    expect(seen[1]!.url.searchParams.get("sendUpdates")).toBe("all");
    expect(seen[2]).toMatchObject({ method: "DELETE", headers: { "if-match": '"2"' } });
    expect((await failure(api.patch("c", "abc12", { summary: "x" }, '"1"', "none"))).failure).toBe("conflict");
  });

  it("never buffers a body past its bound, nor follows a redirect; a failed connection is a network failure", async () => {
    const big = fake([() => new Response("x", { status: 200, headers: { "content-length": String(GOOGLE_BODY_MAX + 1) } })]);
    expect(await failure(big.api.calendarList())).toMatchObject({ failure: "bad", reason: "tooLarge" });
    let init: RequestInit | undefined;
    const api = googleCalendarApi({
      fetch: (async (_url: string, i: RequestInit) => {
        init = i;
        throw new TypeError("fetch failed");
      }) as typeof fetch,
      tokens: { token: async () => "t", invalidate: () => {} },
    });
    expect((await failure(api.calendarList())).failure).toBe("network");
    expect(init?.redirect).toBe("error");
  });
});
