import { messageOf } from "@terno/core";
import { L, plainText } from "@terno/i18n";
import { retryAfterMs } from "./retry-after";
import { AiError, type AiProviderId } from "./types";

/** The error classes both Stainless-generated SDKs (Anthropic, OpenAI) export. */
interface SdkErrors {
  APIError: abstract new (...args: never[]) => Error & { status?: number | undefined };
  APIUserAbortError: abstract new (...args: never[]) => Error;
  APIConnectionError: abstract new (...args: never[]) => Error;
  APIConnectionTimeoutError: abstract new (...args: never[]) => Error;
}

function causes(error: unknown): unknown[] {
  const chain: unknown[] = [];
  for (let e = error; e && chain.length < 6; e = (e as { cause?: unknown }).cause) chain.push(e);
  return chain;
}

/**
 * The key is valid but may not do this (plan 162): Anthropic's `permission_error`, OpenAI's `permission_denied` and
 * `insufficient_permissions`, Gemini's `PERMISSION_DENIED` (on its OpenAI-compatible endpoint), each as its docs name it.
 */
const NO_PERMISSION = /\b(?:permission_error|permission_denied|insufficient_permissions)\b/i;

/** the codes a Stainless APIError carries: OpenAI's `code` and `type`, Anthropic's `type`, and the body's own `status` (Gemini) */
function codesOf(error: { code?: unknown; type?: unknown; error?: unknown }): string {
  const body = (error.error ?? {}) as { type?: unknown; status?: unknown; error?: { type?: unknown; status?: unknown } };
  return [error.code, error.type, body.type, body.status, body.error?.type, body.error?.status].filter((c) => typeof c === "string").join(" ");
}

/** A schema the server can't (or won't) honour: the ladder downgrades instead of failing. */
const UNSUPPORTED_OUTPUT = /response_format|json_schema|json_object|structured output|schema|grammar/i;

export interface ErrorInfo {
  label: string;
  local: boolean;
  host: string;
  provider?: AiProviderId;
  /** the page's origin, in a browser */
  browserOrigin?: string;
}

/**
 * A browser hides why a request failed: a server that is down and one that
 * refuses this page's origin (CORS) both look like "Failed to fetch". Local
 * servers only answer origins they were told to allow, so say how.
 */
function browserConnectionError(info: ErrorInfo, origin: string): AiError {
  const where = { provider: info.label, host: info.host, origin };
  if (info.provider === "ollama") return new AiError(L("errors.ai.cannotConnectOllama", where), "unavailable");
  if (info.provider === "lmstudio") return new AiError(L("errors.ai.cannotConnectLmStudio", where), "unavailable");
  if (info.local) return new AiError(L("errors.ai.cannotConnectLocal", where), "unavailable");
  return new AiError(L("errors.ai.cannotConnectWeb", { provider: info.label, host: info.host }), "unavailable");
}

function connectionError(chain: unknown[], info: ErrorInfo): AiError {
  const refused = chain.some((e) => (e as { code?: string })?.code === "ECONNREFUSED");
  if (refused && info.local) return new AiError(L("errors.ai.notRunning", { provider: info.label, host: info.host }), "unavailable");
  if (info.browserOrigin) return browserConnectionError(info, info.browserOrigin);
  return new AiError(L("errors.ai.cannotConnect", { provider: info.label, host: info.host }), "unavailable");
}

/** the network policy refused the request inside our fetch: no socket was opened */
function policyError(chain: unknown[]): AiError | null {
  const policy = chain.find((e) => (e as { name?: string })?.name === "NetworkPolicyError");
  return policy ? new AiError(messageOf(policy), "blocked") : null;
}

/** Our own fetch's verdict, wrapped by the SDK as a failed connection: Terno AI's relay paused or refused (plan 298). */
const ownVerdict = (chain: unknown[]): AiError | undefined => chain.find((e): e is AiError => e instanceof AiError);

/** Errors from a plain fetch (native discovery endpoints). */
export function mapNetworkError(error: unknown, info: ErrorInfo): AiError {
  const chain = causes(error);
  const own = ownVerdict(chain);
  if (own) return own;
  const name = (error as { name?: string })?.name;
  if (name === "AbortError") return new AiError(L("errors.ai.cancelled"), "cancelled");
  if (name === "TimeoutError") return new AiError(L("errors.ai.timeout", { provider: info.label }), "timeout");
  return policyError(chain) ?? connectionError(chain, info);
}

export function mapSdkError(error: unknown, sdk: SdkErrors, info: ErrorInfo): AiError {
  const chain = causes(error);
  const own = ownVerdict(chain);
  if (own) return own;
  const blocked = policyError(chain);
  if (blocked) return blocked;
  if (error instanceof sdk.APIUserAbortError) return new AiError(L("errors.ai.cancelled"), "cancelled");
  if (error instanceof sdk.APIConnectionTimeoutError) return new AiError(L("errors.ai.timeout", { provider: info.label }), "timeout");
  if (error instanceof sdk.APIConnectionError) return connectionError(chain, info);
  if (error instanceof sdk.APIError) {
    const status = error.status;
    // a key without permission is told apart from a rejected one: its fix is the key's access or another model. The kind
    // stays auth, so what pauses on a bad key still does; the words have their own key
    if (status === 403 || NO_PERMISSION.test(codesOf(error as never))) return new AiError(L("errors.ai.noPermission", { provider: info.label }), "auth");
    if (status === 401) return new AiError(L("errors.ai.keyRejected", { provider: info.label }), "auth");
    // out of credit reads like a rate limit, but waiting won't help: automatic work must stop, and the user needs to know
    if (status === 429 && /insufficient_quota|credit_balance|credit balance|billing/i.test(`${(error as { code?: string }).code ?? ""} ${(error as { type?: string }).type ?? ""} ${error.message}`)) return new AiError(L("errors.ai.noCredit", { provider: info.label }), "auth");
    if (status === 400 && /credit balance/i.test(error.message)) return new AiError(L("errors.ai.noCredit", { provider: info.label }), "auth");
    // plan 362: how long it asked to be left alone goes with it, for the background readers' wait
    if (status === 429) return new AiError(L("errors.ai.rateLimited", { provider: info.label }), "rate_limited", { retryAfterMs: retryAfterMs((error as { headers?: Headers }).headers, Date.now()) });
    if ((status === 400 || status === 422) && UNSUPPORTED_OUTPUT.test(error.message)) return new AiError(`${info.label}: ${error.message}`, "unsupported");
    if (status === 404) return new AiError(L("errors.ai.notFound", { provider: info.label, detail: error.message }), "unavailable");
    // plan 162: it answered, with an error (a 500, a model that failed to load): not "couldn't reach", which sends the user
    // to restart a server that's running. The kind stays, so what reacts to it doesn't change; the words have their own key
    if (status !== undefined && status >= 400) return new AiError(L("errors.ai.providerError", { provider: info.label, status }), "unavailable", { retryAfterMs: retryAfterMs((error as { headers?: Headers }).headers, Date.now()) });
    return new AiError(`${plainText(info.label)}: ${error.message}`, "unavailable");
  }
  return new AiError(`${plainText(info.label)}: ${error instanceof Error ? error.message : String(error)}`, "unavailable");
}
