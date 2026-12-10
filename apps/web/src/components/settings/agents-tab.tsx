import { AGENT_ACCESS, type AgentAccess } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { Button } from "@terno/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Switch } from "@terno/ui/components/switch";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { Spinner } from "@terno/ui/components/spinner";
import { Check, Copy, KeyRound } from "@terno/ui/icons";
import { localeTag, t } from "@terno/i18n";
import { useEffect, useState } from "react";
import type { AgentAppError, AgentAppId, AgentAppState } from "~/desktop";
import { addAgentApp, addAgentSkill, AGENT_APPS, hasAgentApps, onAgentAppsChanged, readAgentApps, removeAgentApp, useAgentApps } from "~/lib/agent-apps";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { getApp, useApp } from "~/state/app";
import { DesktopOnly } from "~/lib/web-parts";
import { SettingsGroup, SettingsRow, type SettingsUpdate } from "./parts";

const time = (ms: number) => new Intl.DateTimeFormat(localeTag(), { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(ms);

function CopyBlock({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative" data-testid={testId}>
      <pre className="overflow-x-auto rounded-lg bg-background p-3 pr-10 font-mono text-xs leading-relaxed whitespace-pre-wrap dark:bg-input/30">{text}</pre>
      <button
        type="button"
        aria-label={t("settings.agents.copy", { label })}
        className="absolute top-2 right-2 rounded p-1 text-muted-foreground hover:bg-tint hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            },
            () => snack.error(t("settings.copyFailed")),
          );
        }}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
      <span role="status" className="sr-only">
        {copied ? t("common.copied") : ""}
      </span>
    </div>
  );
}

type Status = { available: boolean; enabled: boolean; running: boolean; connected: number; tokenSince: number | null };

const ACCESS = () =>
  AGENT_ACCESS.map((value) => ({ value, label: t(`settings.agents.access.${value}`), hint: t(`settings.agents.access.${value}.hint`) }));

/** The MCP token: who is connected, since when it is valid, and a new one on demand. */
function TokenRow({ status, refresh }: { status: Status; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const rotate = async () => {
    setBusy(true);
    try {
      const r = await client.call("agents.rotateToken", {});
      snack.success(r.disconnected ? t("settings.agents.tokenChangedDisconnected", { count: r.disconnected }) : t("settings.agents.tokenChanged"));
      refresh();
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow find="agents.token"
      testId="agents-token-row"
      label={t("settings.agents.token")}
      hint={status.tokenSince ? t("settings.agents.token.hintSince", { count: status.connected, since: time(status.tokenSince) }) : t("settings.agents.token.hint", { count: status.connected })}
    >
      {({ id: _id, "aria-labelledby": _l, ...a }) => (
        <Button {...a} variant="outline" size="sm" disabled={busy} data-testid="agents-rotate" onClick={() => void rotate()}>
          <KeyRound /> {t("settings.agents.rotate")}
        </Button>
      )}
    </SettingsRow>
  );
}

export function AgentsTab({ settings, update }: { settings: AppSettings; update: SettingsUpdate }) {
  const agentsHere = useApp((s) => s.host?.capabilities.agents ?? true);
  const [agent, setAgent] = useState<{ mcpCommand: string | null; socketPath: string; skillPath: string; profile?: string } | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const refresh = () => void client.call("agents.status", {}).then(setStatus, () => setStatus(null));
  const { enabled, access } = settings.agents;
  // plan 183: the socket opens and closes with the switch, so what it says follows it
  useEffect(refresh, [enabled]);
  useEffect(() => {
    if (window.ternoDesktop) void window.ternoDesktop.agentInfo().then(setAgent).catch(() => {});
  }, []);
  if (!agentsHere && DesktopOnly) {
    return (
      <DesktopOnly feature="agents" />
    );
  }
  // plan 368: null when the Store's copy couldn't learn its package's alias: no command is shown rather than a wrong one
  const mcp = agent ? agent.mcpCommand : "/Applications/Terno.app/Contents/Resources/bin/terno-mcp";
  const levels = ACCESS();
  const byHand = (find: boolean) =>
    mcp === null ? (
      <p className="py-3 text-sm text-muted-foreground" data-testid="agents-no-command">
        {t("settings.agents.noCommand")}
      </p>
    ) : (
      <ByHand mcp={mcp} profile={agent?.profile ?? null} skillPath={agent?.skillPath ?? null} find={find} />
    );
  const other = mcp === null ? null : <OtherApps mcp={mcp} profile={agent?.profile ?? null} />;
  return (
    <div data-testid="agents-tab">
      <SettingsGroup title={t("settings.agents.access")}>
        <SettingsRow find="agents.enabled"
          label={t("settings.agents.enabled")}
          hint={t("settings.agents.enabled.hint")}
          error={enabled && status?.available && !status.running ? t("settings.agents.startFailed") : null}
          errorTestId="agents-start-failed"
        >
          {(a) => (
            <Switch
              {...a}
              data-testid="agents-enabled"
              checked={enabled}
              onCheckedChange={(on) => {
                allowAgentsTouched();
                void update({ agents: { enabled: on } });
              }}
            />
          )}
        </SettingsRow>
        {enabled && (
          <SettingsRow find="agents.level" label={t("settings.agents.level")} hint={levels.find((l) => l.value === access)?.hint}>
            {({ id: _id, ...a }) => (
              <Select value={access} onValueChange={(v) => void update({ agents: { access: v as AgentAccess } })} items={levels.map(({ value, label }) => ({ value, label }))}>
                <SelectTrigger {...a} size="sm" className="w-auto min-w-40" data-testid="agents-access">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {levels.map((l) => (
                    <SelectItem key={l.value} value={l.value} data-testid={`agents-access-${l.value}`}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </SettingsRow>
        )}
        {enabled && status?.running && <TokenRow status={status} refresh={refresh} />}
      </SettingsGroup>
      <SettingsGroup title={t("common.connect")} footer={t("settings.agents.connect.footer")}>
        <AgentAppRows update={update} byHand={byHand} other={other} />
      </SettingsGroup>
    </div>
  );
}

/** POSIX single quotes: the path goes to the shell as one word, whatever it holds. */
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Any other app that runs local MCP servers takes this JSON; shown outside "Set up by hand", where search finds it. */
function OtherApps({ mcp, profile }: { mcp: string; profile: string | null }) {
  const generic = JSON.stringify({ mcpServers: { terno: { command: mcp, ...(profile ? { env: { TERNO_USER_DATA: profile } } : {}) } } }, null, 2);
  return (
    <SettingsRow find="agents.other" stacked label={t("settings.agents.other")} hint={t("settings.agents.other.hint")}>
      {() => <CopyBlock testId="mcp-other" label={t("settings.agents.otherConfig")} text={generic} />}
    </SettingsRow>
  );
}

/**
 * Today's copy blocks, bound to this profile like the one-click entries (plan 330). `find`: the rows are Settings'
 * search targets only when no one-click row stands for them (and then Other apps comes with them).
 */
function ByHand({ mcp, profile, skillPath, find }: { mcp: string; profile: string | null; skillPath: string | null; find: boolean }) {
  const env = profile ? { TERNO_USER_DATA: profile } : null;
  const claude = `claude mcp add --scope user terno${env ? ` -e TERNO_USER_DATA=${shellQuote(profile!)}` : ""} -- ${shellQuote(mcp)}`;
  // a TOML basic string takes JSON's escapes
  const codex = `[mcp_servers.terno]\ncommand = ${JSON.stringify(mcp)}${env ? `\n\n[mcp_servers.terno.env]\nTERNO_USER_DATA = ${JSON.stringify(profile)}` : ""}`;
  return (
    <>
      <SettingsRow find={find && "agents.claude"} stacked label="Claude Code">
        {() => <CopyBlock testId="mcp-claude" label={t("settings.agents.claudeCommand")} text={claude} />}
      </SettingsRow>
      <SettingsRow find={find && "agents.codex"} stacked label="Codex" hint={t("settings.agents.codex.hint", { path: "~/.codex/config.toml" })}>
        {() => <CopyBlock testId="mcp-codex" label={t("settings.agents.codexConfig")} text={codex} />}
      </SettingsRow>
      {find && <OtherApps mcp={mcp} profile={profile} />}
      {skillPath && (
        <SettingsRow find={find && "agents.skill"} stacked label={t("settings.agents.skill")}>
          {() => <CopyBlock label={t("settings.agents.skillInstall")} text={`mkdir -p ~/.claude/skills/terno && cp ${shellQuote(skillPath)} ~/.claude/skills/terno/SKILL.md`} />}
        </SettingsRow>
      )}
    </>
  );
}

const APP_NAME: Record<AgentAppId, string> = { "claude-code": "Claude Code", codex: "Codex", "claude-desktop": "Claude Desktop" };
/** in a sentence: the Mac app is just "Claude" */
const appInText = (id: AgentAppId) => (id === "claude-desktop" ? "Claude" : APP_NAME[id]);
/** each app's search target, named as literals where the row is drawn (Settings' search test reads them there) */
const findFor = <T,>(id: AgentAppId, claudeCode: T, codex: T, claudeDesktop: T): T => (id === "claude-code" ? claudeCode : id === "codex" ? codex : claudeDesktop);

function hintOf(app: AgentAppState): string {
  const name = appInText(app.id);
  const base =
    app.status === "set-up" ? t("settings.agents.app.setUp")
    : app.status === "absent" ? t("settings.agents.app.absent")
    : app.status === "other" ? t(app.id === "codex" ? "settings.agents.app.otherByHand" : "settings.agents.app.other")
    : app.status === "conflict" ? t("settings.agents.app.conflict")
    : app.status === "elsewhere" ? t("settings.agents.app.elsewhere", { app: name })
    : t("settings.agents.app.unknown", { app: name });
  if (app.id !== "claude-code" || app.status !== "set-up" || !app.skill || app.skill === "current") return base;
  return `${base} · ${t(`settings.agents.app.skill.${app.skill}`)}`;
}

function errorText(id: AgentAppId, error: AgentAppError): string {
  return t(`settings.agents.error.${error}`, { app: appInText(id) });
}

/** Times the user moved Allow agents themselves: an Add only turns it on when it hasn't moved since the click. */
let allowTouched = 0;
export const allowAgentsTouched = () => void allowTouched++;

/**
 * Plan 330: one row per agent app found on this computer, each with the one button its state calls for; what can't be
 * done in a click (another server named terno, settings kept elsewhere) is said and left to "Set up by hand".
 */
export function AgentAppRows({ update, byHand, other }: { update: SettingsUpdate; byHand: (find: boolean) => React.ReactNode; other: React.ReactNode }) {
  const can = useAgentApps((s) => s.can);
  const apps = useAgentApps((s) => s.apps);
  const busy = useAgentApps((s) => s.busy);
  const here = hasAgentApps();
  useEffect(() => {
    if (!here) return;
    readAgentApps();
    const again = () => readAgentApps();
    window.addEventListener("focus", again);
    const off = onAgentAppsChanged(again);
    return () => {
      window.removeEventListener("focus", again);
      off();
    };
  }, [here]);
  if (!here || can === false) return byHand(true);
  const found = AGENT_APPS.map((id) => apps[id]).filter((a): a is AgentAppState => Boolean(a) && a!.status !== "missing");
  const answered = AGENT_APPS.every((id) => apps[id]);
  if (answered && found.length === 0) return byHand(true);

  const add = async (app: AgentAppState) => {
    const touched = allowTouched;
    const result = await addAgentApp(app.id, app.status);
    if (!result) return void snack.error(errorText(app.id, "failed"));
    if (!result.ok) return void snack.error(errorText(app.id, result.error ?? "failed"));
    let description: string | undefined;
    // the user asked for an agent to reach Terno: Allow agents comes on with it, never off, and an update leaves it be.
    // Read now, not when clicked; a switch the user moved while this ran is their answer, and it stands.
    const agents = getApp().settings?.agents;
    if (app.status === "absent" && agents && !agents.enabled && touched === allowTouched) {
      await update({ agents: { enabled: true } });
      const status = await client.call("agents.status", {}).catch(() => null);
      if (!status?.running) return void snack.error(t(`settings.agents.added.${app.id}`), { description: t("settings.agents.startFailed") });
      description = t("settings.agents.addedAllowed", { level: t(`settings.agents.access.${agents.access}`) });
    }
    if (result.skillError) return void snack.warning(t("settings.agents.skillFailed"));
    snack.success(t(`settings.agents.added.${app.id}`), description ? { description } : undefined);
  };
  const remove = async (app: AgentAppState) => {
    const result = await removeAgentApp(app.id, app.status);
    if (!result?.ok) return void snack.error(errorText(app.id, result?.error ?? "failed"));
    snack.success(t("settings.agents.removed", { app: appInText(app.id) }), { description: t("settings.agents.removedHint") });
  };
  const addSkill = async () => {
    const result = await addAgentSkill();
    if (!result?.ok) return void snack.error(errorText("claude-code", result?.error ?? "failed"));
    snack.success(t("settings.agents.skillAdded"));
  };

  return (
    <>
      {!answered && found.length === 0 && (
        <p className="py-3 text-sm text-muted-foreground" data-testid="agent-apps-looking">
          {t("settings.agents.apps.looking")}
        </p>
      )}
      {found.map((app) => {
        const name = APP_NAME[app.id];
        const working = busy[app.id] === true;
        const spin = working ? <Spinner aria-hidden /> : null;
        return (
          <SettingsRow key={app.id} find={findFor(app.id, "agents.claude", "agents.codex", "agents.claudeDesktop")} testId={`agent-app-${app.id}`} label={name} hint={hintOf(app)}>
            {({ id: _id, "aria-labelledby": _l, ...a }) => (
              <div className="flex shrink-0 items-center gap-2">
                {app.id === "claude-code" && app.status === "set-up" && (app.skill === "missing" || app.skill === "old") && (
                  <Button {...a} variant="outline" size="sm" disabled={working} aria-label={t("settings.agents.app.addSkillName")} data-testid="agent-app-add-skill" onClick={() => void addSkill()}>
                    {t("settings.agents.app.addSkill")}
                  </Button>
                )}
                {app.status === "absent" && (
                  <Button {...a} size="sm" disabled={working} aria-label={t("settings.agents.app.addName", { app: name })} data-testid={`agent-app-add-${app.id}`} onClick={() => void add(app)}>
                    {spin}
                    {t("settings.agents.app.add")}
                  </Button>
                )}
                {app.status === "other" && app.id !== "codex" && (
                  <Button {...a} variant="outline" size="sm" disabled={working} aria-label={t("settings.agents.app.updateName", { app: name })} data-testid={`agent-app-update-${app.id}`} onClick={() => void add(app)}>
                    {spin}
                    {t("settings.agents.app.update")}
                  </Button>
                )}
                {app.status === "set-up" && (
                  <Button {...a} variant="outline" size="sm" disabled={working} aria-label={t("settings.agents.app.removeName", { app: name })} data-testid={`agent-app-remove-${app.id}`} onClick={() => void remove(app)}>
                    {spin}
                    {t("settings.agents.app.remove")}
                  </Button>
                )}
                {app.status === "unknown" && (
                  <Button {...a} variant="outline" size="sm" aria-label={t("settings.agents.app.checkAgainName", { app: name })} data-testid={`agent-app-check-${app.id}`} onClick={() => readAgentApps()}>
                    {t("settings.agents.app.checkAgain")}
                  </Button>
                )}
              </div>
            )}
          </SettingsRow>
        );
      })}
      {other}
      <Collapsible className="border-t border-border/60">
        <CollapsibleTrigger className="py-3 text-sm" data-testid="agent-apps-by-hand">
          {t("settings.agents.byHand")}
        </CollapsibleTrigger>
        <CollapsiblePanel>{byHand(false)}</CollapsiblePanel>
      </Collapsible>
    </>
  );
}
