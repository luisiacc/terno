/**
 * Terno's public pages (plan 190): the repository, its releases and its licence; the site's Terms and Privacy. Opened only when the user clicks
 * one (the system browser on desktop, a new tab on the web), so none of them is traffic of the app's own.
 */
const REPO = "https://github.com/luisiacc/terno";
const SITE = "https://terno.app";

export const TERNO_LINKS = {
  source: REPO,
  releases: `${REPO}/releases`,
  latest: `${REPO}/releases/latest`,
  license: `${REPO}/blob/main/LICENSE`,
  /** plan 332: where feedback goes from a copy that can't send it */
  newIssue: `${REPO}/issues/new`,
  /** the site's Terms and Privacy pages (the phone's About, plan 377 §6) */
  terms: `${SITE}/terms/`,
  privacy: `${SITE}/privacy/`,
} as const;

/** A version's release page; a build that isn't a release (no real commit, a 0.0.0) has none, so the list. */
export function releaseNotesUrl(version: string, sha?: string): string {
  if (sha === "dev" || !/^\d+\.\d+\.\d+/.test(version) || version === "0.0.0") return TERNO_LINKS.releases;
  return `${REPO}/releases/tag/v${encodeURIComponent(version)}`;
}
