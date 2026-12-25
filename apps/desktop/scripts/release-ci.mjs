// Plans 126 and 189: releases build on GitHub (.github/workflows/release.yml).
// This module is what both ends share: the secrets each job needs, the checks
// it runs before touching them, and the `gh workflow run` call that starts it.
// `node release-ci.mjs check <phase>` is each job's preflight. RELEASING.md is
// the maintainer's setup guide.
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compareRelease, NIGHTLY_TAG } from "./release-assets.mjs";

export const REPO = "luisiacc/terno";
export const WORKFLOW = "release.yml";

// plan 99/123: an empty TERNO_GOOGLE_DESKTOP_ID means "a fork, no client" to buildGoogleClients,
// so without this check a missing secret would ship a release where Gmail can't connect. The web client
// (TERNO_GOOGLE_WEB_ID) is only the web build's (apps/web/vite.config.ts); a desktop release never reads it
const GOOGLE = ["TERNO_GOOGLE_DESKTOP_ID", "TERNO_GOOGLE_DESKTOP_SECRET"];
// plan 259: the same for Outlook's sign-in (buildMicrosoftClients): a public id, kept with the others in `release`
const MICROSOFT = ["TERNO_MICROSOFT_CLIENT_ID"];
const MAC = [
  // the Developer ID Application certificate (.p12, base64) and its export password
  "MAC_CERT_P12",
  "MAC_CERT_PASSWORD",
  // notarization: an App Store Connect API key (the .p8's text) and its ids
  "APPLE_API_KEY_P8",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER",
];

/**
 * Plan 365: Azure Artifact Signing (RELEASING.md → Windows): the account's endpoint, its name, the certificate profile
 * and the publisher (the certificate's subject, which every update must match), and the service principal that signs.
 */
export const WINDOWS = ["AZURE_SIGN_ENDPOINT", "AZURE_SIGN_ACCOUNT", "AZURE_SIGN_PROFILE", "AZURE_SIGN_PUBLISHER", "AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET"];

/** Each job's secrets (plan 189): the draft holds none, and the Linux job never sees the signing key. Empty counts as missing: GitHub passes an unset secret as "". */
export const PHASE_SECRETS = {
  "build-mac": [...GOOGLE, ...MICROSOFT, ...MAC],
  "build-linux": [...GOOGLE, ...MICROSOFT],
  "build-win": [...GOOGLE, ...MICROSOFT, ...WINDOWS],
  // plan 368: the Microsoft Store's packages (store.yml), unsigned: the Store signs them, so no Azure
  "build-store": [...GOOGLE, ...MICROSOFT],
  draft: [],
};

/** Secrets the `release` environment must hold, for every job (Windows' only once its releases are turned on, plan 365). */
export const REQUIRED_SECRETS = [...new Set(Object.entries(PHASE_SECRETS).flatMap(([phase, names]) => (phase === "build-win" ? [] : names)))];

/** Optional: a dev Google client (accounts made with it keep refreshing, plan 99; none since dev builds use the release's) and Sentry source maps. */
export const OPTIONAL_SECRETS = ["TERNO_GOOGLE_DESKTOP_DEV_ID", "TERNO_GOOGLE_DESKTOP_DEV_SECRET", "TERNO_MICROSOFT_DEV_CLIENT_ID", "SENTRY_AUTH_TOKEN"];

/**
 * release.mjs's build steps run with these. TERNO_RELEASE=1: a release carries Terno's DSN (scripts/release-env.mjs)
 * unless TERNO_SENTRY_DSN overrides it. TERNO_SHIPPED=1: the packages are fused for users, Node's inspector off (plan 283).
 */
export const STEP_ENV = { TERNO_RELEASE: "1", TERNO_SHIPPED: "1" };

const SHA = /^[0-9a-f]{40}$/;
/** What release.mjs releases: stable x.y.z or nightly x.y.z-nightly.n. */
export const VERSION = /^\d+\.\d+\.\d+(?:-nightly\.\d+)?$/;

/** A job's preflight: every problem by name, never a value. Empty = ready. */
export function preflight(env, phase) {
  if (!Object.hasOwn(PHASE_SECRETS, phase)) return [`unknown phase "${phase}"`];
  const problems = PHASE_SECRETS[phase].filter((name) => !env[name]?.trim()).map((name) => `the secret ${name} is missing or empty in the "release" environment (RELEASING.md)`);
  if (!SHA.test(env.RELEASE_SHA ?? "")) problems.push(`the commit "${env.RELEASE_SHA ?? ""}" isn't a full 40-character SHA`);
  if (env.TERNO_VERSION && !VERSION.test(env.TERNO_VERSION)) problems.push(`the version "${env.TERNO_VERSION}" isn't x.y.z or x.y.z-nightly.n`);
  return problems;
}

/** The `gh` arguments that start a release of `sha` (a version only for a nightly or an override). */
export function dispatchArgs({ sha, version }) {
  return ["workflow", "run", WORKFLOW, "--repo", REPO, "--ref", "main", "-f", `sha=${sha}`, ...(version ? ["-f", `version=${version}`] : [])];
}

/**
 * Whether `sha` is GitHub's `main` tip. The workflow builds main's tip with main's own release
 * tooling (an older commit would bring older scripts, without these checks), and fails if main
 * moved after the dispatch, so what you release is what you have.
 */
export function isMainTip(sha, run = gh) {
  const r = run(["api", `repos/${REPO}/commits/main`, "--jq", ".sha"]);
  return r.status === 0 && r.stdout.trim() === sha;
}

/**
 * Whether the tag `v<version>` already exists on GitHub. A tag without a release passes the
 * release check, and `gh release create` would then reuse it wherever it points.
 */
export function tagExists(version, run = gh) {
  return run(["api", `repos/${REPO}/git/ref/tags/v${version}`, "--silent"]).status === 0;
}

function gh(args) {
  return spawnSync("gh", args, { encoding: "utf8" });
}

const RUN_URL = /https:\/\/github\.com\/[^\s]+\/actions\/runs\/\d+/;
const hasActiveRun = (runs) => runs.some((x) => x.status !== "completed");
const listRuns = (run, { strict = false } = {}) => {
  const args = ["run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--limit", "20", "--json", "databaseId,url,status"];
  if (strict) return JSON.parse(ghRead(run, args, "the release runs"));
  const r = run(args);
  return r.status === 0 ? JSON.parse(r.stdout) : null;
};

/** Thrown by `dispatch({ ..., abortIfBusy: true })` when its pre-dispatch snapshot shows an active release run. */
export class ReleaseBusyError extends Error {
  constructor() {
    super("a release run is queued or running");
    this.name = "ReleaseBusyError";
  }
}

/**
 * Starts the workflow for `sha` and returns its run's URL (or null when GitHub hasn't
 * listed it yet). gh prints the URL when GitHub returns it; otherwise it is the first
 * run that wasn't listed before the dispatch (never a timestamp guess, which an earlier
 * run inside the clock-skew window could match). With `abortIfBusy`, aborts with
 * `ReleaseBusyError` if the pre-dispatch snapshot shows an active release run (best
 * effort: GitHub has no atomic check-and-dispatch).
 */
export function dispatch({ sha, version, abortIfBusy = false }, run = gh, wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)) {
  const snapshot = listRuns(run, { strict: abortIfBusy });
  if (abortIfBusy && hasActiveRun(snapshot)) throw new ReleaseBusyError();
  const before = new Set((snapshot ?? []).map((x) => x.databaseId));
  const started = run(dispatchArgs({ sha, version }));
  if (started.status !== 0) throw new Error(`gh workflow run failed: ${(started.stderr ?? "").trim()}`);
  const printed = RUN_URL.exec(`${started.stdout ?? ""}\n${started.stderr ?? ""}`);
  if (printed) return printed[0];
  for (let i = 0; i < 10; i++) {
    wait(2_000);
    const found = listRuns(run)?.find((x) => !before.has(x.databaseId));
    if (found) return found.url;
  }
  return null;
}

/**
 * After a failed `gh release create`: deletes the draft it left (gh creates the draft before
 * uploading, and keeps it when an upload fails), so running the release again isn't blocked
 * by "already exists". Only a draft: a published release is never touched. Returns whether
 * it deleted one.
 */
export function deleteFailedDraft(version, run = gh) {
  const r = run(["release", "view", `v${version}`, "--repo", REPO, "--json", "isDraft", "--jq", ".isDraft"]);
  if (r.status !== 0 || r.stdout.trim() !== "true") return false;
  return run(["release", "delete", `v${version}`, "--repo", REPO, "--yes"]).status === 0;
}

// ── Plan 257: the nightly ─────────────────────────────────────────────────────────────────────────────────────────
// .github/workflows/nightly.yml runs `node release-ci.mjs nightly` each night, and `pnpm release:nightly` runs it from
// this Mac: it reads GitHub, decides, and starts release.yml exactly as `pnpm release` does. The draft job then
// publishes the nightly and prunes old ones.

/** Nightlies kept on the Releases page; a copy only ever needs the newest. */
export const KEEP_NIGHTLIES = 10;

/**
 * Rolling minimum gap between scheduled nightly publications (plan 553): lets a second cron retry a failed or dropped
 * first run (or build after a quiet one) while skipping scheduled runs within 12 hours of the newest published nightly.
 * Manual runs bypass this.
 */
export const NIGHTLY_SCHEDULE_GAP_MS = 12 * 60 * 60_000;

/** Whether this run was started by `.github/workflows/nightly.yml`'s cron schedule (not `workflow_dispatch` or local `pnpm release:nightly`). */
export function isScheduledNightly(env = process.env) {
  return env.GITHUB_ACTIONS === "true" && env.GITHUB_EVENT_NAME === "schedule";
}

/** `0.1.5` → `0.1.6` */
export function nextPatch(version) {
  const [major, minor, patch] = version.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

/** The nightly number: the run's start in UTC as YYYYMMDDHHmm, so nightlies sort by time (12 digits, a safe integer). */
export function nightlyStamp(now) {
  return now.toISOString().slice(0, 16).replace(/\D/g, "");
}

/** Published nightlies as release records, newest version first. */
function publishedNightlies(releases) {
  return releases.filter((r) => r.prerelease && !r.draft && NIGHTLY_TAG.test(r.tag)).sort((a, b) => compareRelease(b.tag.slice(1), a.tag.slice(1)));
}

/** The published nightlies' versions, newest first. */
export function nightlyVersions(releases) {
  return publishedNightlies(releases).map((r) => r.tag.slice(1));
}

/** When a published nightly went out (UTC ms): GitHub's `published_at`, falling back to its YYYYMMDDHHmm tag stamp. */
export function nightlyPublishedAt(release) {
  if (typeof release?.publishedAt === "string" && release.publishedAt) {
    const ms = Date.parse(release.publishedAt);
    if (Number.isFinite(ms)) return ms;
  }
  const m = /-nightly\.(\d{12})$/.exec(release?.tag ?? "");
  if (!m) return null;
  const s = m[1];
  const ms = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
  return Number.isFinite(ms) && nightlyStamp(new Date(ms)) === s ? ms : null;
}

/**
 * The x.y.z a nightly is numbered under, from the package's version and every release (drafts too). The package's
 * version until any release has its tag, then the next patch: a stable release waiting in review is taken, so a
 * nightly built after it never shares its number with older code (switching to Stable would then install that older
 * code over a newer mailbox, Codex review). Never below the newest nightly's, so nightlies only go up.
 */
export function nightlyBase(pkgVersion, releases) {
  let base = releases.some((r) => r.tag === `v${pkgVersion}`) ? nextPatch(pkgVersion) : pkgVersion;
  const newest = nightlyVersions(releases)[0]?.replace(/-.*/, "");
  if (newest && compareRelease(newest, base) > 0) base = newest;
  return base;
}

/**
 * Tonight's decision, from what GitHub says (plans 257 and 553): skip while a release runs, when main is the newest
 * nightly's commit, or (for scheduled runs only) when the newest published nightly is less than 12 hours old; else
 * `<base>-nightly.<UTC minute>`, which must sort above every published nightly.
 */
export function nightlyPlan({ pkgVersion, releases, newestSha, mainSha, busy, now, scheduled = false }) {
  if (busy) return { build: false, reason: "a release run is queued or running: it would replace a waiting one, so tonight is skipped" };
  const newestRelease = publishedNightlies(releases)[0] ?? null;
  const newest = newestRelease?.tag.slice(1) ?? null;
  if (newest && newestSha === mainSha) return { build: false, reason: `main (${mainSha.slice(0, 10)}) is already ${newest}` };
  if (scheduled && newestRelease) {
    const publishedAt = nightlyPublishedAt(newestRelease);
    if (publishedAt !== null && now.getTime() - publishedAt < NIGHTLY_SCHEDULE_GAP_MS) {
      return { build: false, reason: `${newest} is less than 12 hours old: scheduled runs wait 12 hours between nightlies` };
    }
  }
  const version = `${nightlyBase(pkgVersion, releases)}-nightly.${nightlyStamp(now)}`;
  if (newest && compareRelease(version, newest) <= 0) return { build: false, reason: `${version} wouldn't sort above ${newest}` };
  return { build: true, version };
}

/**
 * What pruning deletes: the published nightlies past the newest `keep`, and nightly drafts below the newest published
 * nightly (a run cancelled mid-upload leaves one, and it could never be published). Never a stable release or draft.
 */
export function nightliesToPrune(releases, keep = KEEP_NIGHTLIES) {
  const published = nightlyVersions(releases);
  const old = published.slice(keep).map((v) => `v${v}`);
  const stale = published.length ? releases.filter((r) => r.draft && NIGHTLY_TAG.test(r.tag) && compareRelease(r.tag.slice(1), published[0]) < 0).map((r) => r.tag) : [];
  return [...old, ...stale];
}

/** A `gh` read that fails loudly: a guess here could build the wrong version or delete the wrong release. */
function ghRead(run, args, what) {
  const r = run(args);
  if (r.status !== 0) throw new Error(`couldn't read ${what} from GitHub: ${(r.stderr ?? "").trim()}`);
  return r.stdout;
}

/** Every release on GitHub (all pages, drafts too), as { tag, prerelease, draft, publishedAt }. */
export function listReleases(run = gh) {
  const out = ghRead(run, ["api", "--paginate", `repos/${REPO}/releases?per_page=100`, "--jq", ".[] | {tag: .tag_name, prerelease, draft, publishedAt: .published_at}"], "the releases");
  return out.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

/** Whether any release.yml run hasn't finished (queued, waiting, pending or in progress). */
export function releaseBusy(run = gh) {
  const runs = JSON.parse(ghRead(run, ["run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--limit", "20", "--json", "status"], "the release runs"));
  return hasActiveRun(runs);
}

/** The scheduler: reads GitHub, decides, and starts release.yml for main's tip (`expect`: the tip it must be, by hand). */
export function startNightly({ run = gh, now = new Date(), start = dispatch, expect = null, scheduled = false } = {}) {
  const mainSha = ghRead(run, ["api", `repos/${REPO}/commits/main`, "--jq", ".sha"], "main's tip").trim();
  if (!SHA.test(mainSha)) throw new Error(`main's tip "${mainSha}" isn't a SHA`);
  // by hand: main moved after the checks, so it would build a commit this checkout doesn't have (Codex review)
  if (expect && mainSha !== expect) throw new Error(`GitHub's main moved to ${mainSha.slice(0, 10)} while this started: pull, then run it again`);
  // check for an active release before reading releases, so a build finishing between the two reads cannot look idle against a stale release list (plan 553 Codex review)
  if (releaseBusy(run)) return { ...nightlyPlan({ pkgVersion: "0.0.0", releases: [], newestSha: null, mainSha, busy: true, now, scheduled }), mainSha };
  const content = ghRead(run, ["api", `repos/${REPO}/contents/apps/desktop/package.json?ref=${mainSha}`, "--jq", ".content"], "the desktop package.json");
  const pkgVersion = JSON.parse(Buffer.from(content, "base64").toString("utf8")).version;
  if (!/^\d+\.\d+\.\d+$/.test(pkgVersion)) throw new Error(`apps/desktop/package.json's version ${pkgVersion} isn't x.y.z`);
  const releases = listReleases(run);
  const newest = nightlyVersions(releases)[0];
  const newestSha = newest ? ghRead(run, ["api", `repos/${REPO}/commits/v${newest}`, "--jq", ".sha"], `v${newest}'s commit`).trim() : null;
  let plan = nightlyPlan({ pkgVersion, releases, newestSha, mainSha, busy: false, now, scheduled });
  if (plan.build) {
    if (start === dispatch) {
      // re-check active runs inside dispatch()'s pre-dispatch snapshot (best effort: GitHub has no atomic check-and-dispatch)
      try {
        plan.url = dispatch({ sha: mainSha, version: plan.version, abortIfBusy: true }, run);
      } catch (e) {
        if (e instanceof ReleaseBusyError) plan = nightlyPlan({ pkgVersion, releases, newestSha, mainSha, busy: true, now, scheduled });
        else throw e;
      }
    } else if (releaseBusy(run)) {
      plan = nightlyPlan({ pkgVersion, releases, newestSha, mainSha, busy: true, now, scheduled });
    } else {
      plan.url = start({ sha: mainSha, version: plan.version }, run);
    }
  }
  return { ...plan, mainSha };
}

/**
 * The draft job, for a nightly, before anything is created: its number must be the one the scheduler gives now
 * (`nightlyBase`, so neither a stable release that went into review meanwhile nor a hand-typed version slips through)
 * and sort above every published nightly (the updater takes the feed's first nightly, so order must match).
 */
export function assertNightlyVersion(version, pkgVersion, run = gh) {
  const releases = listReleases(run);
  const base = nightlyBase(pkgVersion, releases);
  if (version.replace(/-.*/, "") !== base) throw new Error(`a nightly of this commit is ${base}-nightly.N, not ${version}: start nightlies with \`pnpm release:nightly\` or the Nightly workflow`);
  const newest = nightlyVersions(releases)[0];
  if (newest && compareRelease(version, newest) <= 0) throw new Error(`${version} doesn't sort above the published ${newest}`);
}

/**
 * Publishes a nightly's draft as a prerelease that is never "Latest" (stable copies and the site read /releases/latest).
 * On a failed edit the release is read back: still a draft → deleted, so nothing half-done stays; published → done.
 */
export function publishNightly(version, run = gh) {
  const edited = run(["release", "edit", `v${version}`, "--repo", REPO, "--draft=false", "--prerelease", "--latest=false"]);
  if (edited.status === 0) return;
  const state = run(["release", "view", `v${version}`, "--repo", REPO, "--json", "isDraft,isPrerelease", "--jq", "[.isDraft, .isPrerelease] | @tsv"]);
  if (state.status === 0 && state.stdout.trim() === "false\ttrue") return;
  const removed = deleteFailedDraft(version, run);
  throw new Error(`couldn't publish v${version}: ${(edited.stderr ?? "").trim()}${removed ? " (its draft was removed; the next night builds again)" : ""}`);
}

/** Deletes what `nightliesToPrune` names, with tags; returns the ones it couldn't (throws only if it can't list them). */
export function pruneNightlies(run = gh) {
  const failed = [];
  for (const tag of nightliesToPrune(listReleases(run))) {
    if (run(["release", "delete", tag, "--repo", REPO, "--cleanup-tag", "--yes"]).status !== 0) failed.push(tag);
  }
  return failed;
}

/**
 * `pnpm release:nightly` from this Mac (plan 257): the scheduler's own decision and dispatch, after the checks
 * `pnpm release` makes. GitHub builds its main's tip, so what you have must be exactly that. Empty = ready.
 */
export function localNightlyProblems({ head, dirty }, run = gh) {
  if (run(["auth", "status"]).status !== 0) return ["gh isn't signed in: run `gh auth login` first"];
  if (dirty) return ["the working tree has changes: GitHub builds main's tip, so commit and push them first"];
  // a failed read says so, never "push your commits" (Codex review)
  if (ghRead(run, ["api", `repos/${REPO}/commits/main`, "--jq", ".sha"], "main's tip").trim() !== head) return [`${head.slice(0, 10)} isn't the tip of GitHub's main: GitHub builds main's tip, so push your commits (or pull theirs), then run this again`];
  return [];
}

/** Plan 368: the workflow that packages a published release for the Microsoft Store. */
export const STORE_WORKFLOW = "store.yml";

/** "v1.2.3" or "1.2.3" → "1.2.3"; null for anything else (a nightly never goes to the Store). */
export function storeVersionArg(arg) {
  const m = /^v?(\d+\.\d+\.\d+)$/.exec(arg ?? "");
  return m ? m[1] : null;
}

/**
 * Why `release` (GitHub's answer for the tag v<version>, or null when there's none) can't go to the Store: it must be
 * the stable release users already have, published, never a draft or a nightly.
 */
export function storeReleaseProblems(release, version) {
  if (!release) return [`there's no release v${version} on ${REPO}: release it first (pnpm release), then publish the draft`];
  const problems = [];
  if (release.tag_name !== `v${version}`) problems.push(`the release's tag is ${release.tag_name}, not v${version}`);
  if (release.draft) problems.push(`v${version} is still a draft: publish it on GitHub first, so the Store never gets a version GitHub's users don't have`);
  if (release.prerelease) problems.push(`v${version} is a prerelease: only stable releases go to the Store`);
  return problems;
}

/** The release v<version>, as GitHub says (null when there's none). */
export function readRelease(version, run = gh) {
  const r = run(["api", `repos/${REPO}/releases/tags/v${version}`]);
  return r.status === 0 ? JSON.parse(r.stdout) : null;
}

/** The commit the tag v<version> names (an annotated tag is followed to its commit). */
export function tagCommit(version, run = gh) {
  const r = run(["api", `repos/${REPO}/commits/v${version}`, "--jq", ".sha"]);
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * The `gh` arguments that start store.yml for `version` (from main, where the release environment deploys); `submit`
 * also sends the packages to Partner Center (plan 374), always said out loud, true or false.
 */
export function storeDispatchArgs(version, { submit = false } = {}) {
  return ["workflow", "run", STORE_WORKFLOW, "--repo", REPO, "--ref", "main", "-f", `version=${version}`, "-f", `submit=${submit ? "true" : "false"}`];
}

/** `pnpm release:store`'s arguments: the version, and `--submit` (plan 374); anything else is refused. */
export function storeCommandArgs(args) {
  const rest = args.filter((a) => a !== "--submit");
  const version = rest.length === 1 ? storeVersionArg(rest[0]) : null;
  return version ? { version, submit: args.includes("--submit") } : null;
}

/** Whether `sha` is on main (GitHub's compare: main is ahead of it, or the same): a release is cut from main only. */
export function onMain(sha, run = gh) {
  const r = run(["api", `repos/${REPO}/compare/main...${sha}`, "--jq", ".status"]);
  return r.status === 0 && ["behind", "identical"].includes(r.stdout.trim());
}

/**
 * store.yml's first step, run from main's own checkout (trusted: never the tag's code, Codex code review #2): the
 * release must be published and stable, and its tag's commit is what the workflow then checks out, by SHA.
 */
export function resolveStoreRelease(version, run = gh) {
  if (!storeVersionArg(version) || storeVersionArg(version) !== version) return { sha: null, problems: [`"${version}" isn't a stable version (x.y.z)`] };
  const problems = storeReleaseProblems(readRelease(version, run), version);
  const sha = tagCommit(version, run);
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) problems.push(`couldn't read the tag v${version}'s commit`);
  // the build runs the tag's code with the build's secrets: only a commit main already has (Codex plan 374 review #1)
  else if (!onMain(sha, run)) problems.push(`v${version}'s commit ${sha.slice(0, 10)} isn't on main: only a release cut from main goes to the Store`);
  return problems.length ? { sha: null, problems } : { sha, problems };
}

/**
 * The release run (release.yml, on main, finished well) that built `sha`'s Store packages and still keeps them, or
 * null: since the release run builds them beside the other platforms (plan 374), publishing only submits. A nightly's
 * run for the same commit has none, so the newest run with the artifact decides.
 */
export function storePackagesRun(sha, run = gh) {
  const runs = run(["api", `repos/${REPO}/actions/workflows/release.yml/runs?head_sha=${sha}&branch=main&event=workflow_dispatch&status=success&per_page=10`, "--jq", ".workflow_runs[].id"]);
  if (runs.status !== 0) return null;
  for (const id of runs.stdout.split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l))) {
    const a = run(["api", `repos/${REPO}/actions/runs/${id}/artifacts?name=store-packages`, "--jq", ".artifacts[] | select(.expired == false) | .id"]);
    if (a.status === 0 && a.stdout.trim()) return id;
  }
  return null;
}

/** A Store build's tree must be exactly the release's: no changed or untracked files (Codex code review #5). */
export function storeTreeProblems(porcelain) {
  const lines = porcelain.split("\n").filter((l) => l.trim());
  return lines.length ? [`the checkout has changes (${lines.slice(0, 5).map((l) => l.slice(3)).join(", ")}${lines.length > 5 ? ", …" : ""}): a Store package is the release's own commit, nothing else`] : [];
}

if (process.argv[1] === fileURLToPath(import.meta.url) && ["store", "store-resolve", "store-find"].includes(process.argv[2])) {
  try {
    const parsed = process.argv[2] === "store" ? storeCommandArgs(process.argv.slice(3)) : { version: storeVersionArg(process.argv[3] ?? process.env.STORE_VERSION), submit: false };
    const version = parsed?.version;
    if (!version) throw new Error(`usage: pnpm release:store v<x.y.z> [--submit] (a published stable release), not "${process.argv.slice(3).join(" ")}"`);
    if (process.argv[2] === "store-resolve" || process.argv[2] === "store-find") {
      // store.yml, from main's checkout: store-resolve prints the commit to build; store-find, its outputs (the commit
      // and the release run that keeps its packages, empty when none does)
      const { sha, problems } = resolveStoreRelease(version);
      if (problems.length) throw new Error(problems.join("\n✗ "));
      console.error(`✓ v${version} is published and stable: its commit is ${sha}`);
      if (process.argv[2] === "store-resolve") console.log(sha);
      else {
        const packagesRun = storePackagesRun(sha);
        console.error(packagesRun ? `✓ release run ${packagesRun} keeps its Store packages` : "· no release run keeps its Store packages: they're built here");
        console.log(`sha=${sha}\nrun=${packagesRun ?? ""}`);
      }
    } else {
      const problems = storeReleaseProblems(readRelease(version), version);
      if (problems.length) throw new Error(problems.join("\n✗ "));
      const r = gh(storeDispatchArgs(version, { submit: parsed.submit }));
      if (r.status !== 0) throw new Error(`gh workflow run failed: ${(r.stderr ?? "").trim()}`);
      if (parsed.submit) {
        console.log(`✓ submitting v${version} to the Microsoft Store on GitHub: the release run's packages, or new ones (about 20 minutes) when it kept none.`);
        console.log("  Actions → Microsoft Store → submit says how it went.");
      } else {
        console.log(`✓ packaging v${version} for the Microsoft Store on GitHub again (about 20 minutes).`);
        console.log(`  When it's done, the run's "store-packages" artifact has both .msix files (its page, or gh run download <run id> --repo ${REPO} --name store-packages); nothing is submitted (add --submit for that).`);
      }
    }
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === "nightly") {
  const local = process.env.GITHUB_ACTIONS !== "true";
  const scheduled = isScheduledNightly(process.env);
  try {
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
    const head = local ? git("rev-parse", "HEAD") : null;
    if (local) {
      const problems = localNightlyProblems({ head, dirty: git("status", "--porcelain", "--untracked-files=no") });
      if (problems.length) throw new Error(problems[0]);
    }
    const r = startNightly({ expect: head, scheduled });
    if (!r.build) console.log(`· no nightly ${local ? "now" : "tonight"}: ${r.reason}`);
    else {
      console.log(`✓ building ${r.version} from ${r.mainSha.slice(0, 10)} on GitHub (macOS and Linux)${r.url ? `: ${r.url}` : ""}`);
      if (local) console.log(`  It publishes itself when both builds pass (about 25 minutes). Follow it with \`gh run watch --repo ${REPO}\`, or close this.`);
    }
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === "check") {
  const problems = preflight(process.env, process.argv[3]);
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length) process.exit(1);
  console.log(`✓ ${process.argv[3]}: every secret it needs is set; releasing ${process.env.RELEASE_SHA}${process.env.TERNO_VERSION ? ` as ${process.env.TERNO_VERSION}` : ""}`);
}
