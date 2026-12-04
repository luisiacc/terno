/** Plan 298 (the Astra review #18): what the user is told about where their mail goes is Pro's routing, job by job. */
import { AI_JOBS, routeFor } from "@terno/core";
import { t } from "@terno/i18n";
import { describe, expect, it } from "vitest";
import { proRouting } from "./pro-routing";

describe("Terno AI's disclosure", () => {
  it("names every job under the company Pro's routing sends it to, and under no other", () => {
    const lines = proRouting();
    const under = (provider: string) => lines.find((l) => l.provider === provider)?.jobs ?? [];
    // the drafting instruction and Reply ready's check go to OpenAI, not with the drafts to Anthropic
    expect(under("openai")).toEqual(expect.arrayContaining([t("pro.ai.job.intent"), t("pro.ai.job.replyCheck")]));
    expect(under("anthropic")).not.toContain(t("pro.ai.job.intent"));
    for (const job of AI_JOBS) {
      const route = routeFor(job, { provider: "none", model: "", managed: { state: "on", pausedUntil: null } })!;
      const label = t(`pro.ai.job.${job === "askPlan" ? "ask" : job}`);
      expect(under(route.provider), job).toContain(label);
    }
    expect(lines.map((l) => l.provider)).toEqual(["openai", "anthropic", "jev"]);
  });
});
