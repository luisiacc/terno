import { SecretStorageError } from "./secret-access";
import { captureError } from "@terno/core/diag";
import {
  AiError,
  createAi,
  describeProvider,
  discoverModels,
  isLocalProvider,
  keySecretName,
  needsKey,
  PRESETS,
  probe,
  PROVIDERS,
  relayConfig,
  RelayPausedError,
  resolveBaseURL,
  type AiOptions,
  type AiProviderId,
  type AiTasks,
  type CompatiblePreset,
  type CompletionRequest,
  type GeneratedFilter,
  type ModelInfo,
  type ModelTransport,
  type ProviderConfig,
  type RelayAccess,
  type RelayUpstream,
  type StreamEvent,
  type RequestPriority,
} from "@terno/ai";
import { RELAY_PATHS } from "@terno/cloud-protocol";
import { isDevAiProvider, messageOf, routeFor, textRef, type AiJob } from "@terno/core";
import { RpcError, type AiTestResult, type AppSettings, type ManagedAi } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { BackendCore as Backend } from "./core";
import { SecretUnreadableError } from "./keychain";
import { NetworkPolicyError } from "./net-policy";
import { AiLimiter, type AiLimiterHost, type LimiterTask } from "./ai-limiter";
import { OutageWatch } from "./ai-outage";
import { ProAccessError, type ProAccess } from "./pro/types";
import { activeDevAi, aiAllowed, bindKeyOrigin, capabilitiesFor, confirmOwnAi, endpointOrigin, keyOrigins, managedAiState, readAiHidden, readSettings, rememberPro, readStoredSettings, saveCapabilities, setKeyHint } from "./settings";

export type AiFactory = (config: ProviderConfig, options: AiOptions) => AiTasks;
export const defaultAiFactory: AiFactory = (config, options) => createAi(config, options);

interface Target {
  provider: AiProviderId;
  model: string;
  baseURL?: string;
  preset?: CompatiblePreset;
}

const MODELS_TTL_MS = 60_000;
/** Plan 298: Terno AI's requests are counted apart: the relay's guard is Pro's limit, never the user's own ceiling. */
const MANAGED_BOOK = "ai:usage:managed";
/** setTimeout's longest wait: a pause that ends later is looked at again then */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** The limiter's name for a job: Ask's planner and tasks are Ask's, Reply ready's check is the reply's. */
const limiterTask = (task: AiJob): LimiterTask => (task === "askPlan" || task === "askTask" ? "ask" : task === "replyCheck" ? "reply" : task) as LimiterTask;

/** Why Pro couldn't give the relay's credential, said as the AI's own error (the kind decides what a worker does). */
function credentialError(error: ProAccessError): AiError {
  switch (error.reason) {
    case "signedOut":
      return new AiError(L("errors.ai.managed.signIn"), "auth");
    case "notPro":
      return new AiError(L("errors.ai.managed.refused"), "auth");
    case "noConsent":
      return new AiError(L("errors.ai.managed.needsYes"), "not_configured");
    case "unavailable":
      return Object.assign(new AiError(L("errors.ai.managed.unreachable"), "unavailable"), { cause: error });
  }
}

/**
 * A key the user took back stops spending: whatever was built under it aborts what it has in flight and refuses what
 * comes next. A cache of clients can't do this, since a worker keeps the instance it already holds.
 */
function revocable(inner: ModelTransport, revoked: AbortSignal): ModelTransport {
  const guard = (req: CompletionRequest): CompletionRequest => {
    if (revoked.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    return { ...req, signal: AbortSignal.any([req.signal, revoked]) };
  };
  const wrapped: ModelTransport = { ...inner, complete: async (req) => inner.complete(guard(req)) };
  if (inner.stream) {
    const stream = inner.stream.bind(inner);
    wrapped.stream = async function* (req: CompletionRequest): AsyncGenerator<StreamEvent> {
      yield* stream(guard(req));
    };
  }
  return wrapped;
}

/** AI failures cross the RPC boundary with their kind, so the UI can give specific help. */
export function toRpcError(error: unknown): RpcError {
  if (error instanceof RpcError) return error;
  // plan 293: a key that wouldn't open is the one storage error on the wire, as every secret failure is
  if (error instanceof AiError && error.cause instanceof SecretStorageError) return error.cause;
  if (error instanceof AiError) {
    if (error.kind === "cancelled") return new RpcError("CANCELLED", messageOf(error), { aiErrorKind: error.kind });
    return new RpcError("UNAVAILABLE", messageOf(error), { aiErrorKind: error.kind });
  }
  // not the provider's verdict: our bug (the RPC server captures the original, once)
  return new RpcError("UNAVAILABLE", error instanceof Error ? error.message : String(error), { aiErrorKind: "unavailable" }, { expected: false, cause: error });
}

/**
 * Builds AI clients from the saved profiles, the user's keys and the network
 * policy. Nothing here runs at boot: clients are created on first use and
 * cached per configuration.
 */
export class AiService {
  private readonly clients = new Map<string, AiTasks>();
  private readonly models = new Map<string, { at: number; models: ModelInfo[] }>();
  /** in-flight filters.generate per client: a newer request aborts the previous one */
  private readonly generating = new Map<string, AbortController>();
  /** in-flight foreground requests by id: only the connection that started one can stop it */
  private readonly requests = new Map<string, { clientId: string; controller: AbortController }>();
  /** by secret name: aborted when that key is replaced or removed, and what was built under it dies with it */
  private readonly keyLeases = new Map<string, AbortController>();
  /**
   * plan 146: replaced when Dev mode's switch moves, and (plan 298) when Terno AI starts, ends or gets the user's yes:
   * what began before that is stopped, or starts over
   */
  private devAiEpoch = new AbortController();
  /** plan 168: replaced when a key comes or goes, which can move a job to the other provider: what's being built starts over */
  private routing = new AbortController();
  readonly limiter: AiLimiter;
  /** plan 298: Terno AI's requests: the same permits and fault guard, its own book, and no monthly ceiling of the user's */
  private readonly managedLimiter: AiLimiter;
  /** plan 362: Terno AI failing every request on an upstream for 10 minutes, said to Sentry once */
  private readonly outage: OutageWatch;
  /** plan 298: Terno AI's state as this last acted on it, and the one timer for a pause's end */
  private managedSeen: { state: ManagedAi["state"]; pausedUntil: number | null; origin: string | null; session: number };
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  /** plan 298 (revision 7): that Pro ran here, being written down (once a run): read before anything goes on the user's own key */
  private remembering: Promise<void> | null = null;

  /** plan 381: a background task's start, held while the phone is away (before the call cache and the deadline) */
  private readonly untilFront = (signal: AbortSignal | undefined, priority?: RequestPriority): Promise<void> => this.b.front.wait(signal ?? this.b.abort.signal, priority?.away);

  /** the limiter's host: its last look before a request leaves is a shared hit's too (plan 320 §1.3) */
  private readonly limiterHost: AiLimiterHost;

  constructor(
    private readonly b: Backend,
    private readonly factory: AiFactory,
    /** plan 298: Pro, as the AI sees it; null where nothing sells Pro (the web build, most tests) */
    private readonly pro: ProAccess | null = null,
  ) {
    const host: AiLimiterHost = (this.limiterHost = {
      store: b.store,
      now: () => b.now(),
      monthlyLimitUsd: async () => (await readSettings(b.store)).ai.monthlyLimitUsd,
      // plan 249: the words' worker sends on the dated task too, each with its own sources (the Codex review's revision 7)
      // plan 280 (revision 4): the follow-ups reader's received mail has its own last look
      front: b.front,
      beforeAhead: (task) => (task === "digest" ? b.today.holdingUp() : task === "dated" ? Promise.all([b.dated.holdingUp(), b.words.worker.holdingUp()]).then(() => {}) : task === "followup" ? b.followups.holdingUp() : b.replies.holdingUp()),
    });
    this.limiter = new AiLimiter(host);
    this.managedLimiter = new AiLimiter({ ...host, monthlyLimitUsd: async () => 0, bookKey: MANAGED_BOOK });
    this.outage = new OutageWatch(() => b.now());
    this.managedSeen = this.managedNow();
    if (pro) {
      const unwatch = pro.onChange(() => this.proChanged());
      b.abort.signal.addEventListener("abort", () => {
        unwatch();
        if (this.resumeTimer) clearTimeout(this.resumeTimer);
      }, { once: true });
      this.armResume(this.managedSeen);
    }
  }

  private managedNow() {
    return { ...managedAiState(this.pro), origin: this.pro?.relayOrigin() ?? null, session: this.pro?.sessionGeneration() ?? 0 };
  }

  /** Revision 7: Pro is on, so once it ends the user's own provider waits for their word (kept across restarts). */
  private rememberPro(): void {
    // plan 345 (Codex code review #6): a dev run's simulated Pro leaves the profile's own provider as it was
    if (this.b.options.devStandIn) return;
    this.remembering ??= rememberPro(this.b.store).catch((error: unknown) => {
      this.remembering = null;
      captureError(error, { code: "ai.unexpected", fields: { op: "persist" } });
    });
  }

  /**
   * Plan 298: Pro started or ended, the user said yes, or the guard paused or resumed Terno AI. A new destination (Pro
   * on or off, the yes, another relay) stops what's in flight to the old one and drops what was built for it; a pause
   * only changes what the next request is told (the relay refuses those in flight itself), and a session set or
   * dropped (a sign-in) only wakes what waited for it. Every AI job hears it.
   */
  private proChanged(): void {
    const was = this.managedSeen;
    const now = this.managedNow();
    this.armResume(now);
    if (now.state !== "off") this.rememberPro();
    if (was.state === now.state && was.pausedUntil === now.pausedUntil && was.origin === now.origin && was.session === now.session) return;
    this.managedSeen = now;
    const destination = (m: typeof now) => (m.state === "on" || m.state === "paused" ? `relay:${m.origin}` : m.state);
    // another session or relay is another outage, if any (plan 362)
    if (destination(was) !== destination(now) || was.session !== now.session) this.outage.reset();
    if (destination(was) !== destination(now)) this.moved();
    else this.clients.clear();
    // Pro ending: what's set up here is said to wait for the user's word, so that's written first
    void Promise.resolve(this.remembering)
      .then(() => this.b.aiReachChanged())
      .catch((error: unknown) => captureError(error, { code: "ai.unexpected", fields: { op: "other" } }));
  }

  /** A pause ends at its date with no other event: one timer, looked at again then. */
  private armResume(managed: ManagedAi): void {
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    if (managed.state !== "paused" || managed.pausedUntil === null || this.b.abort.signal.aborted) return;
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = null;
      this.proChanged();
    }, Math.min(Math.max(managed.pausedUntil - this.b.now(), 1_000), LONGEST_TIMER_MS));
    (this.resumeTimer as { unref?: () => void }).unref?.();
  }

  /** Starts a cancellable request for a connection; `release` when it settles. */
  begin(requestId: string, clientId: string): { signal: AbortSignal; release: () => void } {
    if (this.requests.has(requestId)) throw new RpcError("BAD_REQUEST", L("errors.ai.requestInUse"));
    const controller = new AbortController();
    const entry = { clientId, controller };
    this.requests.set(requestId, entry);
    return {
      signal: AbortSignal.any([controller.signal, this.b.abort.signal]),
      release: () => {
        if (this.requests.get(requestId) === entry) this.requests.delete(requestId);
      },
    };
  }

  cancel(requestId: string, clientId: string): void {
    const entry = this.requests.get(requestId);
    if (entry?.clientId === clientId) entry.controller.abort();
  }

  /** A window closed: nothing it asked for has anywhere to go. */
  disconnected(clientId: string): void {
    for (const entry of this.requests.values()) if (entry.clientId === clientId) entry.controller.abort();
  }

  /** The provider or a task's target changed: nothing more goes where the user just left (plan 85 decision 10). */
  configChanged(): void {
    for (const entry of this.requests.values()) entry.controller.abort();
    this.clients.clear();
  }

  /** Aborts when a key comes, goes or is confirmed, from now on: a job begun may belong to another provider then. */
  reroutes(): AbortSignal {
    return this.routing.signal;
  }

  /** Plan 168: a key decides where a job goes, so one coming, going or confirmed restarts what's being built. */
  private rerouted(): void {
    this.routing.abort();
    this.routing = new AbortController();
  }

  /** Plan 146: every key changed at once: also what filters run, and the transports workers already hold. */
  devAiChanged(): void {
    this.moved();
  }

  /** Everything goes elsewhere now (Dev mode's keys, Terno AI): nothing begun for the old destination continues. */
  private moved(): void {
    this.devAiEpoch.abort();
    this.devAiEpoch = new AbortController();
    this.configChanged();
    for (const controller of this.generating.values()) controller.abort();
    for (const lease of this.keyLeases.values()) lease.abort();
    this.keyLeases.clear();
    this.models.clear();
  }

  providers() {
    const providers = PROVIDERS.filter((p) => p.id !== "jev" && (p.id !== "fake" || this.b.options.demoAi));
    return { providers: [...providers], presets: Object.values(PRESETS) };
  }

  /** Resolves a target to a ready config, failing fast (before any SDK retry) when it can't run. */
  async config(asked: Target): Promise<ProviderConfig> {
    // not a read more, on anything but a local build
    const dev = this.b.options.devAi && isDevAiProvider(asked.provider) ? await activeDevAi(this.b.store) : null;
    // plan 146: the environment's keys go only to their provider's own endpoint
    const target: Target = dev ? { provider: asked.provider, model: asked.model } : asked;
    const { provider, preset } = target;
    if (provider === "none") throw new AiError(L("errors.ai.notConfigured"), "not_configured");
    const local = isLocalProvider({ id: provider, baseURL: target.baseURL, preset });
    // a custom endpoint may be a name for a server on this Mac; the locality rides along with the request (plan 97:
    // it no longer decides whether a cloud provider may run)
    const declaredCloud = !local && !(provider === "compatible" && (preset ?? "custom") === "custom");
    const baseURL = resolveBaseURL({ id: provider, baseURL: target.baseURL, preset });
    if (provider !== "fake" && !baseURL) throw new AiError(L("errors.ai.serverUrlMissing"), "not_configured");
    const secretName = keySecretName(provider, preset);
    let apiKey = dev
      ? (dev[provider as keyof typeof dev] ?? null)
      : await this.b.getSecret(secretName, "ai").catch((error: unknown) => {
          // AI's own callers hear "not configured"; the RPC boundary gives the one storage error (plan 293)
          throw error instanceof SecretUnreadableError ? Object.assign(new AiError(messageOf(error), "not_configured"), { cause: error }) : error;
        });
    if (apiKey && !dev) {
      // a key goes only to the origin it was saved (or confirmed) for
      const origin = new URL(baseURL!).origin;
      const bound = (await keyOrigins(this.b.store))[secretName];
      if (!bound) await bindKeyOrigin(this.b.store, secretName, origin);
      else if (bound !== origin) {
        if (needsKey({ id: provider, preset })) {
          throw new AiError(L("errors.ai.keyBoundElsewhere", { bound, origin }), "not_configured");
        }
        apiKey = null;
      }
    }
    if (!apiKey && needsKey({ id: provider, preset })) {
      throw new AiError(L("errors.ai.keyMissing", { provider: provider === "compatible" ? PRESETS[preset ?? "custom"].label : describeProvider(provider).label }), "not_configured");
    }
    const providerLocality = declaredCloud ? "cloud" : "local";
    if (baseURL) {
      try {
        await this.b.net.assert("ai", baseURL, { providerLocality });
      } catch (error) {
        if (error instanceof NetworkPolicyError) throw new AiError(messageOf(error), "blocked");
        throw error;
      }
    }
    return {
      id: provider,
      model: target.model,
      baseURL,
      preset,
      apiKey,
      fetch: this.b.net.fetchFor("ai", { providerLocality }),
      // the web build: the SDKs run in this tab's worker, with the user's own key (still through the policy fetch)
      browserOrigin: this.b.host.capabilities.network === "browser" ? ((globalThis as { location?: { origin: string } }).location?.origin ?? "null") : undefined,
      // the first local call may load the model into memory; cloud calls retry once
      timeoutMs: local ? 90_000 : 30_000,
      maxRetries: local ? 0 : 1,
    };
  }

  private currentTarget(settings: AppSettings): Target {
    const { ai } = settings;
    return { provider: ai.provider, model: ai.model, baseURL: ai.baseURL ?? undefined, preset: ai.preset ?? undefined };
  }

  /** Plan 249: the model a job runs on now, and whether it's local (an estimate's price; null when none is set up) */
  async modelFor(job: AiJob): Promise<{ model: string; local: boolean }> {
    const managed = managedAiState(this.pro);
    if (managed.state === "on" || managed.state === "paused") return { model: routeFor(job, { provider: "none", model: "", managed })!.model, local: false };
    const target = await this.targetFor(job, await readSettings(this.b.store));
    return { model: target.model, local: isLocalProvider({ id: target.provider, baseURL: target.baseURL, preset: target.preset }) };
  }

  /**
   * What a job runs on: plan 168's `routeFor`, the one rule Settings and the gates read too, with the profile it runs
   * under (the configured provider as set up, another with its own saved endpoint). Never another provider without the
   * user having set it up: a key or the configured provider.
   */
  private async targetFor(job: AiJob, settings: AppSettings): Promise<Target> {
    const route = routeFor(job, settings.ai);
    // Claude or OpenAI chosen with no key yet: config says which key to save, not that nothing is set up
    if (!route) return this.currentTarget(settings);
    // a local server or a service with no model set: nothing to ask (Settings says so too: `aiCanRun`)
    if (!route.model.trim()) throw new AiError(L("errors.ai.modelMissing"), "not_configured");
    if (route.provider === settings.ai.provider) return { ...this.currentTarget(settings), model: route.model };
    const profile = settings.ai.profiles[route.provider];
    return { provider: route.provider, model: route.model, baseURL: profile?.baseURL, preset: profile?.preset };
  }

  /**
   * The one place that decides what runs a task. The AiTasks it returns are
   * immutable for their configuration: a change in Settings gives the next
   * caller others, and aborts what's in flight (configChanged).
   */
  /**
   * `share` (plan 320 §1.1): this caller is an automatic worker whose structured tasks may be answered once per Terno
   * account (the dated reader, promise reads, new-mail summaries, the digest, the words' matcher). It counts only on
   * Terno AI, for background work, while "Share AI work between devices" is on; everything else never looks up.
   */
  async forTask(task: AiJob, o: { foreground?: boolean; share?: boolean } = {}): Promise<AiTasks> {
    // plan 505: hidden, nothing runs, Terno AI and filters included. The cancel signal first: a switch while this reads it
    // ends this too
    const moved = this.devAiEpoch.signal;
    const hidden = await readAiHidden(this.b.store);
    if (moved.aborted) return this.forTask(task, o);
    if (hidden) throw new AiError(L("errors.ai.hidden"), "not_configured");
    // plan 298 (revision 8): under Pro, Terno AI runs every job, filters and categorizing included (decision 14)
    const managed = managedAiState(this.pro);
    if (managed.state !== "off") {
      this.rememberPro();
      return this.managedTask(task, o, managed);
    }
    await this.remembering;
    const epoch = this.devAiEpoch.signal;
    const routing = this.routing.signal;
    // plan 150: what's offered is what runs. Filters are Free and asked for by a click (plan 85)
    if (task !== "filter" && !(await aiAllowed(this.b.store))) {
      // a toggle while this read: a late no mustn't pause what the toggle just woke
      if (epoch.aborted) return this.forTask(task, o);
      throw new AiError(L("errors.ai.devSwitchOff"), "not_configured");
    }
    const settings = await readSettings(this.b.store);
    // revision 7 (Astra's review): after Pro, nothing goes on the user's own key before they say so
    if (settings.ai.managed?.state === "ownNeedsConfirm") throw new AiError(L("errors.ai.ownNeedsConfirm"), "not_configured");
    const target = await this.targetFor(task, settings);
    const lease = this.keyLease(keySecretName(target.provider, target.preset));
    // a key removed while this read it fails here: when that moved the job to the other key, it starts over there (Codex code review)
    const stored = await this.config(target).catch((error: unknown) => {
      if (routing.aborted || lease.signal.aborted || epoch.aborted) return null;
      throw error;
    });
    if (!stored) return this.forTask(task, o);
    const capabilities = (await capabilitiesFor(this.b.store, target)) ?? undefined;
    // the limiter counts every request, so the SDK's own retries (unseen by it) stay off for these tasks
    const config: ProviderConfig = { ...stored, capabilities, maxRetries: task === "filter" ? stored.maxRetries : 0 };
    const { fetch: _fetch, ...hashed } = config;
    const foreground = o.foreground ?? (task === "filter" || task === "writing");
    const key = await sha256Hex(JSON.stringify({ ...hashed, task, foreground }));
    // the key changed while this was reading it: what it holds may be the one taken back
    // or a key came or went meanwhile, and the job may belong to the other provider now
    if (lease.signal.aborted || epoch.aborted || routing.aborted) return this.forTask(task, o);
    let ai = this.clients.get(key);
    if (!ai) {
      if (this.clients.size > 16) this.clients.clear();
      const local = isLocalProvider({ id: target.provider, baseURL: target.baseURL, preset: target.preset });
      ai = this.factory(config, {
        wrapTransport: (transport) => revocable(this.limiter.wrap(transport, { task: limiterTask(task), ahead: task === "reply" || task === "replyCheck", model: target.model, local, foreground }), lease.signal),
        // plan 381: a background task waits for the front before its deadline starts
        ...(foreground ? {} : { ready: this.untilFront }),
        onCapabilities: (next) =>
          void saveCapabilities(this.b.store, target.provider, { model: target.model, baseURL: target.baseURL, preset: target.preset }, next),
      });
      this.clients.set(key, ai);
    }
    return ai;
  }

  /**
   * Plan 298 (revisions 8 and 9): a job on Terno AI: Pro's routing on all three upstreams, through the relay with its
   * credential, never a saved key or endpoint, and nothing before the user's yes or while the guard's pause lasts. What
   * it builds dies with the destination (`moved`), and saves nothing of the user's (no capabilities, no key origins).
   */
  private managedTask(task: AiJob, o: { foreground?: boolean; share?: boolean }, managed: ManagedAi): AiTasks {
    if (managed.state === "needsConsent") throw new AiError(L("errors.ai.managed.needsYes"), "not_configured");
    if (managed.state === "paused" && managed.pausedUntil !== null) throw new RelayPausedError(managed.pausedUntil);
    const pro = this.pro!;
    const origin = pro.relayOrigin();
    if (!origin) throw new AiError(L("errors.ai.managed.unreachable"), "unavailable");
    const route = routeFor(task, { provider: "none", model: "", managed })!;
    const upstream = route.provider as RelayUpstream;
    const foreground = o.foreground ?? (task === "filter" || task === "writing");
    // plan 320 §1.1: a person's request never shares; the switch and pairing are read when a call comes, not here
    const share = o.share === true && !foreground;
    const key = `managed|${origin}|${upstream}|${route.model}|${task}|${foreground}|${share}`;
    let ai = this.clients.get(key);
    if (ai) return ai;
    if (this.clients.size > 16) this.clients.clear();
    const revoked = this.devAiEpoch.signal;
    const generation = pro.sessionGeneration();
    const access: RelayAccess = {
      credential: async (signal, rejected) => {
        try {
          return (await pro.aiCredential(signal, rejected)).token;
        } catch (error) {
          throw error instanceof ProAccessError ? credentialError(error) : error;
        }
      },
      pausedUntil: () => pro.pausedUntil(),
      paused: (until) => {
        // review 2026-11-28 (Astra #8): a pause answered under an earlier session (another account) isn't this one's
        if (pro.sessionGeneration() !== generation) return;
        pro.notePaused(until);
        // what Pro tells its listeners, said here too: a ProAccess that's quiet about it still stops the jobs
        this.proChanged();
      },
      hinted: (until) => {
        if (pro.sessionGeneration() === generation) pro.noteHint(until);
      },
      now: () => this.b.now(),
    };
    // plan 305: the job, so Terno's totals say what each feature costs (the client is per job already)
    const config = relayConfig({ upstream, baseURL: `${origin}${RELAY_PATHS[upstream]}`, model: route.model, access, feature: task, fetch: this.b.net.fetchFor("ai", { providerLocality: "cloud" }) });
    ai = this.factory(config, {
      // plan 362: watched inside the limiter, so only what reached the relay counts toward an outage
      wrapTransport: (transport) => revocable(this.managedLimiter.wrap(this.outage.watch(transport, upstream), { task: limiterTask(task), ahead: task === "reply" || task === "replyCheck", model: route.model, local: false, foreground }), revoked),
      ...(foreground ? {} : { ready: this.untilFront }),
      // plan 320 §1.2: the route is Terno AI's, its upstream and model: the same request elsewhere is another answer
      ...(share ? { share: this.b.callShare.hook(`terno-ai/${upstream}/${route.model}`, revoked, (signal) => this.mayApply(task, signal, revoked)) } : {}),
    });
    this.clients.set(key, ai);
    return ai;
  }

  /**
   * Plan 320 §1.3: a shared answer's last look, as the limiter gives the request it stands for: the digest's, the dated
   * reader's (and the words') and the follow-ups' own; a summary's is its worker's alone (`beforeAhead` would fall
   * through to Reply ready's). Then whether the call or its client was stopped meanwhile. False cancels the task.
   */
  private async mayApply(task: AiJob, signal: AbortSignal | undefined, revoked: AbortSignal): Promise<boolean> {
    const limited = limiterTask(task);
    if (limited === "digest" || limited === "dated" || limited === "followup") await this.limiterHost.beforeAhead?.(limited);
    return !signal?.aborted && !revoked.aborted;
  }

  /** Plan 298 (revision 8): under Pro the saved providers are kept as they are: nothing sets, tests or lists them. */
  private ownProviders(): void {
    if (managedAiState(this.pro).state !== "off") throw new RpcError("BAD_REQUEST", L("errors.ai.managed.providersLocked"));
  }

  private keyLease(secretName: string): AbortController {
    let lease = this.keyLeases.get(secretName);
    if (!lease) this.keyLeases.set(secretName, (lease = new AbortController()));
    return lease;
  }

  /** The configured provider, ready to run tasks. Throws AiError when it can't. */
  current(): Promise<AiTasks> {
    return this.forTask("filter");
  }

  async generateFilter(prompt: string, clientId: string): Promise<GeneratedFilter> {
    this.generating.get(clientId)?.abort();
    const controller = new AbortController();
    this.generating.set(clientId, controller);
    try {
      const ai = await this.current();
      const store = this.b.store;
      const signal = AbortSignal.any([controller.signal, this.b.abort.signal]);
      const generated = await ai.generateFilter(
        prompt,
        {
          now: this.b.now(),
          categories: (await store.categories.list()).map((c) => ({ id: c.id, name: c.name })),
          accounts: (await store.accounts.list()).map((a) => ({ id: a.id, email: a.email, displayName: a.displayName })),
        },
        signal,
      );
      const [currentCategories, currentAccounts] = await Promise.all([store.categories.list(), store.accounts.list()]);
      const categories = new Set(currentCategories.map((c) => c.id));
      const accounts = new Set(currentAccounts.map((a) => a.id));
      if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
      if (generated.rule.actions.some((a) => a.type === "addCategory" && !categories.has(a.categoryId))) {
        throw new AiError(L("errors.categoryGone"), "invalid_output");
      }
      if (generated.rule.conditions.some((c) => c.field === "account" && !accounts.has(c.value))) {
        throw new AiError(L("errors.accountGone"), "invalid_output");
      }
      return generated;
    } catch (error) {
      throw toRpcError(error);
    } finally {
      if (this.generating.get(clientId) === controller) this.generating.delete(clientId);
    }
  }

  async listModels(target: Omit<Target, "model">): Promise<{ models: ModelInfo[]; tookMs: number }> {
    this.ownProviders();
    const started = performance.now();
    const signal = AbortSignal.any([this.b.abort.signal, this.devAiEpoch.signal]);
    const settings = await readSettings(this.b.store);
    // the saved profile fills the gaps: its endpoint, and its model (so Ollama can report the context window)
    const profile = settings.ai.profiles[target.provider];
    const model = profile?.model ?? "";
    const samePreset = (target.preset ?? profile?.preset) === profile?.preset;
    const baseURL = target.baseURL ?? (samePreset ? profile?.baseURL : undefined);
    try {
      const config = await this.config({ ...target, baseURL, model });
      const cacheKey = [target.provider, target.preset ?? "", config.baseURL ?? "", model, config.apiKey ? await sha256Hex(config.apiKey) : ""].join("|");
      const hit = this.models.get(cacheKey);
      if (hit && Date.now() - hit.at < MODELS_TTL_MS) return { models: hit.models, tookMs: performance.now() - started };
      const local = isLocalProvider({ id: target.provider, baseURL: config.baseURL, preset: target.preset });
      const models = await discoverModels({ ...config, timeoutMs: local ? 3_000 : 8_000 }, signal);
      this.models.set(cacheKey, { at: Date.now(), models });
      return { models, tookMs: performance.now() - started };
    } catch (error) {
      throw toRpcError(error);
    }
  }

  async test(target: Target): Promise<AiTestResult> {
    this.ownProviders();
    const started = performance.now();
    const signal = AbortSignal.any([this.b.abort.signal, this.devAiEpoch.signal]);
    try {
      const config = await this.config(target);
      const result = await probe(config, signal);
      await saveCapabilities(this.b.store, target.provider, { model: target.model, baseURL: target.baseURL, preset: target.preset }, result.capabilities);
      return { ok: true, latencyMs: result.latencyMs, capabilities: result.capabilities, ...(result.warning ? { warning: result.warning.message, warningI18n: textRef(result.warning) } : {}) };
    } catch (error) {
      if (!(error instanceof AiError)) captureError(error, { code: "ai.unexpected", fields: { op: "test" } });
      const e = error instanceof AiError ? error : new AiError(error instanceof Error ? error.message : String(error), "unavailable");
      return { ok: false, latencyMs: Math.round(performance.now() - started), error: { kind: e.kind, message: e.message, ...(e.i18n ? { i18n: e.i18n } : {}) } };
    }
  }

  /** The provider's saved endpoint origin (the one its key is for). */
  private async profileOrigin(provider: AiProviderId, preset: CompatiblePreset | undefined): Promise<string | null> {
    const profile = (await readStoredSettings(this.b.store)).ai.profiles[provider];
    const own = provider !== "compatible" || (profile?.preset ?? "custom") === (preset ?? "custom") ? profile : { model: "", preset };
    return endpointOrigin(provider, own);
  }

  /** Revision 7: after Pro, the user's own provider may have their mail again; every AI job hears it. */
  async confirmOwn(): Promise<AppSettings> {
    this.ownProviders();
    await this.remembering;
    await confirmOwnAi(this.b.store);
    this.rerouted();
    this.clients.clear();
    await this.b.aiReachChanged();
    return readSettings(this.b.store);
  }

  async confirmKey(provider: AiProviderId, preset: CompatiblePreset | undefined): Promise<AppSettings> {
    this.ownProviders();
    const name = keySecretName(provider, preset);
    if (await this.b.store.secrets.has(name)) await bindKeyOrigin(this.b.store, name, await this.profileOrigin(provider, preset));
    this.rerouted();
    this.clients.clear();
    this.models.clear();
    return readSettings(this.b.store);
  }

  async setKey(provider: AiProviderId, preset: CompatiblePreset | undefined, value: string): Promise<AppSettings> {
    this.ownProviders();
    // plan 146: it would change nothing now, and a saved key would be overwritten for later
    if (this.b.options.devAi && isDevAiProvider(provider) && (await activeDevAi(this.b.store))) throw new RpcError("BAD_REQUEST", L("errors.ai.devKeyFromEnv"));
    const name = keySecretName(provider, preset);
    if (value) {
      await this.b.setSecret(name, value, "settings");
      await bindKeyOrigin(this.b.store, name, await this.profileOrigin(provider, preset));
      // short keys would give too much away
      await setKeyHint(this.b.store, provider, preset, value.length >= 12 ? value.slice(-4) : null);
      // revision 7: a key saved after Pro is the user's word for their own provider
      await confirmOwnAi(this.b.store);
    } else {
      await this.b.secrets.delete(name, "settings");
      await setKeyHint(this.b.store, provider, preset, null);
      await bindKeyOrigin(this.b.store, name, null);
    }
    // written first, so nothing built from here on can read the old one; done before the caller lets workers resume
    this.keyLeases.get(name)?.abort();
    this.rerouted();
    this.keyLeases.delete(name);
    this.clients.clear();
    this.models.clear();
    return readSettings(this.b.store);
  }
}

/** Cache keys that must not hold a secret in clear (WebCrypto: Node and browsers alike). */
async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
