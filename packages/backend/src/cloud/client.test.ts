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
