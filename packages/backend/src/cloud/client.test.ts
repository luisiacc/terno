import { describe, expect, it } from "vitest";
import { CloudClient, CloudRequestError } from "./client";

// Review 2026-11-28 (Astra #6): only the server's own words change the app's state.
const ok = { safeParse: (data: unknown) => ({ success: true as const, data }) };
const answering = (res: () => Response) => new CloudClient("https://cloud.example.test", (async () => res()) as unknown as typeof fetch);

describe("the cloud client", () => {
  it("a bare error status (a gateway's 403 or 404, no protocol body) is 'unavailable', never a sign-out or 'no Pro'", async () => {
    for (const status of [401, 403, 404, 502]) {
      const error = await answering(() => new Response("<html>blocked</html>", { status })).post("/v1/entitlement", {}, ok, null).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CloudRequestError);
      expect((error as CloudRequestError).code).toBe("unavailable");
    }
  });

  it("the server's own refusal keeps its code", async () => {
    const error = await answering(() => Response.json({ error: "unauthorized" }, { status: 401 })).post("/v1/entitlement", {}, ok, null).catch((e: unknown) => e);
    expect((error as CloudRequestError).code).toBe("unauthorized");
  });
});

describe("plan 320's staging run: a limit on codes says when", () => {
  it("a refusal with a time says when a new code can be sent; a code's own tries (no time) say to wait and send a new one", async () => {
    const { cloudRpcError } = await import("./pro");
    const until = Date.now() + 20 * 60_000;
    const later = cloudRpcError(new CloudRequestError("too_many_tries", 429, until), "code");
    const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(until);
    // the time is today's, unless the 20 minutes cross midnight (then the date is said too)
    expect(later.message).toContain(new Date(until).toDateString() === new Date().toDateString() ? `at ${time}.` : time);
    expect(later.message).toMatch(/^Too many codes were sent to this address/);
    expect(cloudRpcError(new CloudRequestError("too_many_tries", 429)).message).toBe("Too many tries. Wait a few minutes, then send a new code.");
    // another limit (a checkout, an install) says when, never to send a code (the Codex review)
    const other = cloudRpcError(new CloudRequestError("too_many_tries", 429, until));
    expect(other.message).toMatch(/^Too many tries\. Try again at /);
    expect(other.message).not.toContain("code");
  });
});
