import { describe, expect, it } from "vitest";
import { retryAfterMs } from "./retry-after";

const NOW = Date.UTC(2026, 11, 8, 12);
const of = (h: Record<string, string>) => retryAfterMs(new Headers(h), NOW);

describe("plan 362: how long a provider asked to be left alone", () => {
  it("OpenAI's and Anthropic's retry-after-ms first, then Retry-After as seconds or an HTTP date", () => {
    expect(of({ "retry-after-ms": "1500", "retry-after": "9" })).toBe(1500);
    expect(of({ "retry-after": "30" })).toBe(30_000);
    expect(of({ "retry-after": new Date(NOW + 90_000).toUTCString() })).toBe(90_000);
  });

  it("nothing usable is null; a date already past is no wait; a wait past a day is a day", () => {
    expect(of({})).toBeNull();
    expect(retryAfterMs(null, NOW)).toBeNull();
    expect(of({ "retry-after": "soon" })).toBeNull();
    expect(of({ "retry-after": "-5" })).toBeNull();
    expect(of({ "retry-after": "1.5" })).toBeNull();
    expect(of({ "retry-after": new Date(NOW - 60_000).toUTCString() })).toBe(0);
    expect(of({ "retry-after": String(7 * 86_400) })).toBe(86_400_000);
  });
});
