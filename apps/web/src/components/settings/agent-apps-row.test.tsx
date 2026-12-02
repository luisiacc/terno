// @vitest-environment jsdom
/** Plan 330: Settings → Agents' one-click rows, against a stand-in for main. */
import { setLocale, t } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentAppId, AgentAppState, AgentAppsResult, AgentAppStatus } from "~/desktop";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));
const snacks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
const rpc = vi.hoisted(() => ({ call: vi.fn(async (_m: string, _p: unknown): Promise<unknown> => ({ running: true })) }));
vi.mock("~/lib/snack", () => ({ snack: snacks }));
vi.mock("~/rpc/connection", () => ({ client: { call: rpc.call, on: () => () => {} } }));

const { AgentAppRows, allowAgentsTouched } = await import("./agents-tab");
const { setAgentAppsBridgeForTests, useAgentApps } = await import("~/lib/agent-apps");
const { setApp } = await import("~/state/app");

let states: Record<AgentAppId, AgentAppState>;
let seq = 0;
let changed: (() => void) | null = null;
const result = (id: AgentAppId, over: Partial<AgentAppsResult> = {}): AgentAppsResult => ({ ok: true, seq: ++seq, app: states[id], ...over });
const bridge = {
  read: vi.fn(async (id: AgentAppId) => ({ can: true, seq, app: states[id] })),
  add: vi.fn(async (id: AgentAppId, _seen: AgentAppStatus) => {
    states[id] = { ...states[id], status: "set-up", ...(id === "claude-code" ? { skill: "current" as const } : {}) };
    return result(id);
  }),
  remove: vi.fn(async (id: AgentAppId, _seen: AgentAppStatus) => {
    states[id] = { ...states[id], status: "absent" };
    return result(id);
  }),
  addSkill: vi.fn(async () => {
    states["claude-code"] = { ...states["claude-code"], skill: "current" };
    return result("claude-code");
  }),
  onChanged: vi.fn((l: () => void) => {
    changed = l;
    return () => void (changed = null);
  }),
};

const allow = (enabled: boolean) => setApp({ settings: { agents: { enabled, access: "read" } } as never });
const update = vi.fn(async (patch: { agents?: { enabled?: boolean } }) => {
  if (patch.agents?.enabled !== undefined) allow(patch.agents.enabled);
});
const byHand = (find: boolean) => <div data-testid="by-hand" data-find={String(find)} />;
let host: HTMLDivElement;
let root: Root;
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const flush = () => act(async () => {});
const render = async (enabled = true) => {
  allow(enabled);
  await act(async () => root.render(<AgentAppRows update={update} byHand={byHand} other={<div data-testid="other-apps" />} />));
  await flush();
};

beforeEach(() => {
  setLocale("en", en);
  seq = 0;
  states = {
    "claude-code": { id: "claude-code", status: "absent", skill: "missing" },
    codex: { id: "codex", status: "set-up" },
    "claude-desktop": { id: "claude-desktop", status: "missing" },
  };
  vi.clearAllMocks();
  setAgentAppsBridgeForTests(bridge);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setAgentAppsBridgeForTests(null);
});

it("one row per app found, each with the button its state calls for; a missing app has no row", async () => {
  await render();
  expect(q("agent-app-claude-code")!.textContent).toContain(t("settings.agents.app.absent"));
  expect(q("agent-app-add-claude-code")!.getAttribute("aria-label")).toBe("Add Terno to Claude Code");
  expect(q("agent-app-codex")!.textContent).toContain(t("settings.agents.app.setUp"));
  expect(q("agent-app-remove-codex")).not.toBeNull();
  expect(q("agent-app-claude-desktop")).toBeNull();
  // the copy blocks stay, behind the disclosure, and aren't Settings' search targets there
  expect(q("agent-apps-by-hand")).not.toBeNull();
});

it("Add sends the status the row showed, says what to do next, and the row follows", async () => {
  await render();
  await act(async () => q("agent-app-add-claude-code")!.click());
  expect(bridge.add).toHaveBeenCalledWith("claude-code", "absent");
  expect(snacks.success).toHaveBeenCalledWith(t("settings.agents.added.claude-code"), undefined);
  expect(q("agent-app-remove-claude-code")).not.toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it("Add turns Allow agents on when it's off, and says so with the level; an Update never does", async () => {
  await render(false);
  await act(async () => q("agent-app-add-claude-code")!.click());
  expect(update).toHaveBeenCalledWith({ agents: { enabled: true } });
  expect(snacks.success).toHaveBeenCalledWith(t("settings.agents.added.claude-code"), { description: t("settings.agents.addedAllowed", { level: t("settings.agents.access.read") }) });
  update.mockClear();
  states["claude-desktop"] = { id: "claude-desktop", status: "other" };
  await act(async () => window.dispatchEvent(new Event("focus")));
  await flush();
  await act(async () => q("agent-app-update-claude-desktop")!.click());
  expect(bridge.add).toHaveBeenLastCalledWith("claude-desktop", "other");
  expect(update).not.toHaveBeenCalled();
});

it("Allow agents moved by the user while an Add runs is their answer: the Add doesn't turn it back on", async () => {
  let finish!: () => void;
  bridge.add.mockImplementationOnce(async (id) => {
    await new Promise<void>((r) => (finish = r));
    states[id] = { ...states[id], status: "set-up" };
    return result(id);
  });
  await render(false);
  await act(async () => q("agent-app-add-claude-code")!.click());
  // the user turns it on and off again while the add is out
  allowAgentsTouched();
  allow(false);
  await act(async () => finish());
  await flush();
  expect(update).not.toHaveBeenCalled();
  expect(snacks.success).toHaveBeenCalledWith(t("settings.agents.added.claude-code"), undefined);
});

it("an older Codex entry is left for by hand: no Update (Codex doesn't show all of an entry's settings)", async () => {
  states.codex = { id: "codex", status: "other" };
  await render();
  expect(q("agent-app-codex")!.textContent).toContain(t("settings.agents.app.otherByHand"));
  expect(q("agent-app-codex")!.querySelector("button")).toBeNull();
});

it("a socket that doesn't start after Allow agents comes on is said", async () => {
  rpc.call.mockResolvedValueOnce({ running: false });
  await render(false);
  await act(async () => q("agent-app-add-claude-code")!.click());
  expect(snacks.error).toHaveBeenCalledWith(t("settings.agents.added.claude-code"), { description: t("settings.agents.startFailed") });
});

it("Remove says sessions already open keep Terno", async () => {
  await render();
  await act(async () => q("agent-app-remove-codex")!.click());
  expect(bridge.remove).toHaveBeenCalledWith("codex", "set-up");
  expect(snacks.success).toHaveBeenCalledWith("Removed from Codex’s settings.", { description: t("settings.agents.removedHint") });
});

it("a refusal is said in plain words, never the app's own output", async () => {
  bridge.add.mockResolvedValueOnce({ ok: false, error: "unreadable", seq: ++seq, app: states["claude-code"] });
  await render();
  await act(async () => q("agent-app-add-claude-code")!.click());
  expect(snacks.error).toHaveBeenCalledWith(t("settings.agents.error.unreadable", { app: "Claude Code" }));
});

it("the skill: a failed write warns; Add skill puts it in; someone else's terno has no button", async () => {
  bridge.add.mockImplementationOnce(async (id) => {
    states[id] = { ...states[id], status: "set-up", skill: "missing" };
    return result(id, { skillError: "failed" });
  });
  await render();
  await act(async () => q("agent-app-add-claude-code")!.click());
  expect(snacks.warning).toHaveBeenCalledWith(t("settings.agents.skillFailed"));
  expect(q("agent-app-claude-code")!.textContent).toContain(t("settings.agents.app.skill.missing"));
  await act(async () => q("agent-app-add-skill")!.click());
  expect(bridge.addSkill).toHaveBeenCalled();
  expect(q("agent-app-add-skill")).toBeNull();
  states.codex = { id: "codex", status: "conflict" };
  await act(async () => changed!());
  await flush();
  expect(q("agent-app-codex")!.textContent).toContain(t("settings.agents.app.conflict"));
  expect(q("agent-app-codex")!.querySelector("button")).toBeNull();
});

it("an older answer never paints over a newer change", async () => {
  await render();
  useAgentApps.setState({ seqs: { codex: 5 } });
  states.codex = { id: "codex", status: "absent" };
  await act(async () => window.dispatchEvent(new Event("focus")));
  await flush();
  // the read answered with seq 0 < 5: dropped
  expect(q("agent-app-remove-codex")).not.toBeNull();
});

it("the copy blocks alone where Terno can't change apps, without the bridge, or when none is found", async () => {
  bridge.read.mockImplementation(async () => ({ can: false, seq, app: null as never as AgentAppState }));
  await render();
  expect(q("by-hand")!.dataset.find).toBe("true");
  expect(q("agent-apps-by-hand")).toBeNull();
  const remount = async () => {
    act(() => root.unmount());
    root = createRoot(host);
    await render();
  };
  bridge.read.mockImplementation(async (id: AgentAppId) => ({ can: true, seq, app: { id, status: "missing" } }));
  setAgentAppsBridgeForTests(bridge);
  await remount();
  expect(q("by-hand")!.dataset.find).toBe("true");
  setAgentAppsBridgeForTests(null);
  await remount();
  expect(q("by-hand")!.dataset.find).toBe("true");
});
