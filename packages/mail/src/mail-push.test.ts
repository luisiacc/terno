import { expect, it } from "vitest";
import { createGmailApiProvider } from "./gmail-api";
import { createGraphApiProvider } from "./graph-api";
import type { ProviderContext } from "./types";

const input = { callback: "https://cloud.example/v1/push/graph", route: "a".repeat(43), subscription: null, signal: new AbortController().signal };
const tokens = { get: async () => "synthetic", invalidate() {} };
const ctx = (fetch: typeof globalThis.fetch) => ({ account: { id: 1, kind: "gmail", email: "synthetic@example.com" }, config: {}, fetch }) as unknown as ProviderContext;

it("watches Gmail Inbox through the provider without changing the regular history cursor", async () => {
  const expires = Date.now() + 86400000;
  const topic = "projects/terno-test/topics/terno-" + input.route;
  const provider = createGmailApiProvider(ctx(async (url, init) => {
    expect(String(url)).toBe("https://gmail.googleapis.com/gmail/v1/users/me/watch");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ topicName: topic, labelFilterBehavior: "INCLUDE", labelIds: ["INBOX"] });
    return Response.json({ expiration: String(expires), historyId: "1234" });
  }), { tokens, buildRaw: async () => new Uint8Array() });
  await expect(provider.mailPush!.renew({ ...input, topic })).resolves.toEqual({ expires, subscription: null });
  await expect(provider.mailPush!.renew({ ...input, topic: "bad" })).rejects.toThrow();
});

it("creates Graph Inbox notifications, renews, replaces a lost subscription and withdraws", async () => {
  const expires = Date.now() + 86400000;
  const calls: string[] = [];
  const provider = createGraphApiProvider(ctx(async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push(init?.method + " " + path);
    if (path.endsWith("/lost")) return Response.json({ error: { code: "ResourceNotFound" } }, { status: 404 });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body));
    if (init?.method === "POST") expect(body).toMatchObject({ clientState: input.route, notificationUrl: input.callback,
      lifecycleNotificationUrl: input.callback, changeType: "created", resource: "/me/mailFolders('inbox')/messages" });
    else expect(Object.keys(body)).toEqual(["expirationDateTime"]);
    return Response.json({ id: "s1", expirationDateTime: new Date(expires).toISOString() });
  }), { tokens });
  const watch = provider.mailPush!;
  for (const subscription of [null, "s1", "lost"])
    await expect(watch.renew({ ...input, subscription })).resolves.toEqual({ expires, subscription: "s1" });
  await watch.remove!("s1", input.signal);
  expect(calls).toEqual(["POST /v1.0/subscriptions", "PATCH /v1.0/subscriptions/s1", "PATCH /v1.0/subscriptions/lost", "POST /v1.0/subscriptions", "DELETE /v1.0/subscriptions/s1"]);
});
