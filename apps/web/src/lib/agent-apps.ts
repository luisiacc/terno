import { create } from "zustand";
import type { AgentAppId, AgentAppsRead, AgentAppsResult, AgentAppState, AgentAppStatus } from "~/desktop";

/**
 * Plan 330: Terno added to Claude Code, Codex and Claude Desktop from Settings → Agents. Main reads and changes each
 * app (apps/desktop/src/agent-apps.ts); the page asks for each one apart, so a slow one never holds the others back,
 * and keeps only the newest answer per app (main numbers each app's changes: an older read never paints over a newer
 * change to the same app).
 */
export const AGENT_APPS: readonly AgentAppId[] = ["claude-code", "codex", "claude-desktop"];

interface AgentAppsStore {
  /** null until main has answered (or there's no bridge) */
  can: boolean | null;
  seqs: Partial<Record<AgentAppId, number>>;
  apps: Partial<Record<AgentAppId, AgentAppState>>;
  /** a change in flight, per app */
  busy: Partial<Record<AgentAppId, boolean>>;
}

export const useAgentApps = create<AgentAppsStore>(() => ({ can: null, seqs: {}, apps: {}, busy: {} }));

type Bridge = NonNullable<NonNullable<Window["ternoDesktop"]>["agentApps"]>;
let testBridge: Bridge | null = null;
const bridge = (): Bridge | undefined => testBridge ?? (typeof window === "undefined" ? undefined : window.ternoDesktop?.agentApps);

/** tests: a stand-in for main */
export function setAgentAppsBridgeForTests(fake: Bridge | null): void {
  testBridge = fake;
  useAgentApps.setState({ can: null, seqs: {}, apps: {}, busy: {} });
}

export const hasAgentApps = (): boolean => bridge() !== undefined;

function take(id: AgentAppId, answer: AgentAppsRead | AgentAppsResult | null): void {
  if (!answer) return;
  const s = useAgentApps.getState();
  if (answer.seq < (s.seqs[id] ?? -1)) return;
  const app = answer.app;
  useAgentApps.setState({
    can: "can" in answer ? answer.can : true,
    seqs: { ...s.seqs, [id]: answer.seq },
    apps: app ? { ...s.apps, [id]: app } : s.apps,
  });
}

/** Every app, each painted as its answer comes. */
export function readAgentApps(): void {
  const b = bridge();
  if (!b) return;
  for (const id of AGENT_APPS) void b.read(id).then((a) => take(id, a), () => {});
}

async function change(id: AgentAppId, run: (b: Bridge) => Promise<AgentAppsResult | null>): Promise<AgentAppsResult | null> {
  const b = bridge();
  if (!b) return null;
  useAgentApps.setState((s) => ({ busy: { ...s.busy, [id]: true } }));
  try {
    const result = await run(b).catch(() => null);
    take(id, result);
    return result;
  } finally {
    useAgentApps.setState((s) => ({ busy: { ...s.busy, [id]: false } }));
  }
}

export const addAgentApp = (id: AgentAppId, seen: AgentAppStatus) => change(id, (b) => b.add(id, seen));
export const removeAgentApp = (id: AgentAppId, seen: AgentAppStatus) => change(id, (b) => b.remove(id, seen));
export const addAgentSkill = () => change("claude-code", (b) => b.addSkill());

/** Main's word that something changed (this window or another): read again. */
export function onAgentAppsChanged(listener: () => void): () => void {
  return bridge()?.onChanged(listener) ?? (() => {});
}
