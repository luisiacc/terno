import { RELAY_FEATURE_HEADER, RELAY_FEATURES, type RelayFeature } from "@terno/cloud-protocol";

const KNOWN: ReadonlySet<string> = new Set(RELAY_FEATURES);

/**
 * Plan 305: which of the app's jobs a request is for, by its header: one of the listed jobs, else "other" (absent, empty,
 * unknown, or anything longer than a job's name). Read once, never logged or echoed, and never a reason to refuse.
 */
export function featureOf(headers: Headers): RelayFeature {
  const value = headers.get(RELAY_FEATURE_HEADER);
  return value !== null && value.length <= 32 && KNOWN.has(value) ? (value as RelayFeature) : "other";
}
