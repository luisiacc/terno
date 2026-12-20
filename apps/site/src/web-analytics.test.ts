import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { BEACON_SCRIPT } from "./csp";
import { addWebAnalytics, WEB_ANALYTICS_TOKEN } from "./web-analytics";

const scripts = (host: string) => {
  const { document } = new JSDOM("<!doctype html><body></body>").window;
  addWebAnalytics(document, host);
  return [...document.querySelectorAll("script")];
};

describe("Cloudflare Web Analytics (plan 503)", () => {
  it("is on the live site only, as Cloudflare's snippet says it", () => {
    const [script, ...more] = scripts("terno.app");
    expect(more).toEqual([]);
    expect(script!.type).toBe("module");
    expect(script!.src).toBe(BEACON_SCRIPT);
    expect(JSON.parse(script!.getAttribute("data-cf-beacon")!)).toEqual({ token: WEB_ANALYTICS_TOKEN });
    for (const host of ["127.0.0.1", "localhost", "terno-site-preview.example.workers.dev", "cloud.terno.app"]) expect(scripts(host), host).toEqual([]);
  });

  it("has a real token: the site's tests run before a deploy, so it never goes out counting nothing", () => {
    expect(WEB_ANALYTICS_TOKEN).toMatch(/^(?!0+$)[0-9a-f]{32}$/);
  });
});
