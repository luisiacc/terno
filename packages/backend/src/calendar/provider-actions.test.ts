import { expect, it, vi } from "vitest";
import type { MailStore } from "@terno/store";
import { googleAdapter } from "./google-sync";
import { graphAdapter } from "./graph-sync";
import { googleChanges, OrganizerQueue, type Intent, type Lookup } from "./provider-actions";

const tokens = { token: async () => "synthetic", invalidate: vi.fn() };
const command: Intent = { kind: "organize", calendar: "cal", revision: "v1", remoteId: "event", requestId: "unique", email: "me@example.org", room: "room@example.org", guests: ["guest@example.org"], conference: true };
const query: Lookup = { kind: "check", addresses: ["room@example.org", "guest@example.org"], startMs: 0, endMs: 900000 };

it("checks resource time and treats missing or incomplete results as unknown", async () => {
  const signal = new AbortController().signal;
  const google = googleAdapter(async () => Response.json({ calendars: { "room@example.org": { busy: [] } } }));
  const graph = graphAdapter(async () => Response.json({ value: [{ scheduleId: "room@example.org", availabilityView: "022" }, { scheduleId: "guest@example.org", availabilityView: "0" }] }));
  expect(await google.schedule!(tokens, query, signal)).toEqual([{ email: query.addresses[0], busy: [] }, { email: query.addresses[1], busy: null }]);
  expect(await graph.schedule!(tokens, query, signal)).toEqual([{ email: query.addresses[0], busy: [{ startMs: 300000, endMs: 900000 }] }, { email: query.addresses[1], busy: null }]);
});

it("keeps existing attendees, requests a conference and sends only the explicit organizer patch under the observed revision", async () => {
  const existing = { email: "first@example.org", responseStatus: "accepted" };
  const sent: Request[] = [];
  const google = googleAdapter(async (url, init) => {
    const req = new Request(url, init);
    sent.push(req);
    return Response.json({ etag: "v1", organizer: { self: true }, attendees: [existing] });
  });
  await google.schedule!(tokens, command, new AbortController().signal);
  expect(sent.map((r) => r.method)).toEqual(["GET", "PATCH"]);
  expect(sent[1]!.headers.get("if-match")).toBe("v1");
  expect(new URL(sent[1]!.url).searchParams.get("conferenceDataVersion")).toBe("1");
  expect(new URL(sent[1]!.url).searchParams.get("sendUpdates")).toBe("all");
  expect(await sent[1]!.json()).toMatchObject({ attendees: [existing, { email: "guest@example.org" }, { resource: true }], conferenceData: { createRequest: { requestId: "unique" } } });
  await expect(graphAdapter(async () => { throw new Error("unexpected request"); }).schedule!(tokens, command, new AbortController().signal)).rejects.toMatchObject({ code: "STALE" });
  const moved = googleChanges({ ...command, guests: [], conference: false, room: undefined, moveTo: 3600000 },
    { organizer: { self: true }, etag: "v1", start: { dateTime: "1970-01-01T00:00:00Z" }, end: { dateTime: "1970-01-01T00:15:00Z" } });
  expect(moved).toEqual({ start: { dateTime: "1970-01-01T01:00:00.000Z" }, end: { dateTime: "1970-01-01T01:15:00.000Z" } });
  expect(() => googleChanges(command, { organizer: { self: true }, etag: "v2" })).toThrow();
});

it("does not replay an uncertain organizer write on restart", async () => {
  const state = new Map<string, unknown>();
  const settings = { get: (key: string) => state.get(key), set: (key: string, jobs: unknown) => state.set(key, structuredClone(jobs)) } as unknown as MailStore["settings"];
  const queue = () => new OrganizerQueue(settings, () => 100);
  await expect(queue().run("one", command, async () => { throw new Error("preflight"); })).rejects.toThrow("preflight");
  const send = vi.fn(async (_: Intent, beforeWrite: () => Promise<void>) => { await beforeWrite(); throw new Error("disconnected"); });
  await expect(queue().run("one", command, send)).rejects.toThrow("disconnected");
  await expect(queue().run("one", command, send)).rejects.toMatchObject({ code: "STALE" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("creates a private Google block and limits opted-in declines to new invitations", async () => {
  const bodies: unknown[] = [];
  const adapter = googleAdapter(async (url, init) => {
    const req = new Request(url, init);
    expect(req.method).toBe("POST");
    expect(new URL(req.url).searchParams.get("sendUpdates")).toBe("none");
    bodies.push(await req.json());
    return Response.json({ id: "test" });
  });
  for (const decline of [false, true]) {
    await adapter.schedule!(tokens, { kind: "protect", status: decline ? "focus" : "away", decline,
      startMs: 1000, endMs: 2000, requestId: "abcd-01234", calendar: "test", title: "Block", revision: "1" }, new AbortController().signal);
  }
  expect(bodies[0]).toMatchObject({ id: "abcd01234", visibility: "private", outOfOfficeProperties: { autoDeclineMode: "declineNone" } });
  expect(bodies[1]).toMatchObject({ eventType: "focusTime", focusTimeProperties: { autoDeclineMode: "declineOnlyNewConflictingInvitations" } });
});

it("never marks an organizer command sent when authorization fails before transport", async () => {
  const mark = vi.fn();
  const google = googleAdapter(async () => Response.json({ etag: "v1", organizer: { self: true } }));
  const auth = { token: vi.fn().mockResolvedValueOnce("synthetic").mockRejectedValueOnce(new Error("offline")), invalidate() {} };
  await expect(google.schedule!(auth, command, new AbortController().signal, mark)).rejects.toThrow("offline");
  expect(mark).not.toHaveBeenCalled();
});
