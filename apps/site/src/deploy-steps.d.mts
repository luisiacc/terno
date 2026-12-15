export interface DeployStep {
  name: string;
  cmd?: string;
  args?: string[];
  cwd?: "repo";
  capture?: boolean;
  ensureDatabase?: string;
  checkPrices?: string;
  /** plan 462: the hint when the catalog couldn't be read */
  unreadHint?: string;
  hint: string;
}
export const PLANS_URL: string;
export function priceProblem(plans: unknown, price?: { month: number; year: number; currency: string }): string | null;
export function pricesAt(url: string, get?: typeof fetch, price?: { month: number; year: number; currency: string }): Promise<{ ok: boolean; unread?: boolean; problem?: string }>;
export function deploySteps(o: { preview: boolean }): DeployStep[];
export function runSteps(
  steps: DeployStep[],
  io: { exec(step: DeployStep): Promise<{ ok: boolean; stdout?: string }>; ensureDatabase(name: string): Promise<boolean>; checkPrices(url: string): Promise<{ ok: boolean; unread?: boolean }> },
): Promise<{ ok: boolean; failed?: string; hint?: string; stdout: string }>;
