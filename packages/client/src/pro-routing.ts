import { AI_JOBS, routeFor, type AiJob, type AiProviderId } from "@terno/core";
import { t } from "@terno/i18n";

/** What each job is to the person reading where their mail goes (several jobs can be one feature: they're said once). */
const JOB = {
  summary: "pro.ai.job.summary",
  writing: "pro.ai.job.writing",
  voice: "pro.ai.job.voice",
  intent: "pro.ai.job.intent",
  reply: "pro.ai.job.reply",
  replyCheck: "pro.ai.job.replyCheck",
  ask: "pro.ai.job.ask",
  askPlan: "pro.ai.job.ask",
  askTask: "pro.ai.job.askTask",
  followup: "pro.ai.job.followup",
  dated: "pro.ai.job.dated",
  digest: "pro.ai.job.digest",
  filter: "pro.ai.job.filter",
  categorize: "pro.ai.job.categorize",
  fileAsk: "pro.ai.job.fileAsk",
  scheduling: "pro.ai.job.scheduling",
} as const satisfies Record<AiJob, string>;

export const PROVIDER = { openai: "pro.ai.provider.openai", anthropic: "pro.ai.provider.anthropic", jev: "pro.ai.provider.jev" } as const;

/**
 * Plan 298 (the Astra review #18): who reads what under Terno AI, worked out from Pro's routing itself (`routeFor` with
 * Terno AI on), so what the user is told can't drift from where each job goes.
 */
export function proRouting(): { provider: keyof typeof PROVIDER; jobs: string[] }[] {
  const by = new Map<AiProviderId, string[]>();
  for (const job of AI_JOBS) {
    const route = routeFor(job, { provider: "none", model: "", managed: { state: "on", pausedUntil: null } });
    if (!route) continue;
    const label = t(JOB[job]);
    const jobs = by.get(route.provider) ?? [];
    if (!jobs.includes(label)) jobs.push(label);
    by.set(route.provider, jobs);
  }
  return (Object.keys(PROVIDER) as (keyof typeof PROVIDER)[]).flatMap((provider) => {
    const jobs = by.get(provider);
    return jobs ? [{ provider, jobs }] : [];
  });
}

