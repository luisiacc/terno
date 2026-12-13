// Uploads a build's archived source maps to Sentry (plan 78), with the `sentry`
// CLI (https://cli.sentry.dev) instead of an SDK dependency: its own login, or
// SENTRY_AUTH_TOKEN. The archive (from build.mjs or the web build) holds each
// minified file beside its map, both tagged with the same debug id, so
// reports resolve without any URL matching. Never fails a build: without the
// CLI or a login it says so and the maps stay archived (`pnpm diag:symbolicate`).
//
//   node scripts/upload-maps.mjs <path to a LATEST pointer>
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { SENTRY_ORG, SENTRY_PROJECT } from "./release-env.mjs";

/**
 * Plan 426: the release's pinned, checked build (release.yml) by its path; a person's own install by name. In CI only
 * the pinned one (null: a job without it, a Windows package or no token, uploads nothing and runs nothing off PATH).
 */
export const sentryBin = (env = process.env) => env.TERNO_SENTRY_BIN || (env.CI ? null : "sentry");

/**
 * Only what the CLI needs: its login (in HOME, or the token), where to upload, and a PATH. The release's build step
 * holds signing and notarization secrets, and nothing of them reaches the CLI.
 */
export function sentryEnv(env) {
  // CI: the CLI waits for Sentry to process the upload there (Codex's review); the config folders: a person's own login
  const keep = ["PATH", "HOME", "TMPDIR", "CI", "XDG_CONFIG_HOME", "SENTRY_CONFIG_DIR", "SENTRY_AUTH_TOKEN", "SENTRY_URL"];
  const out = Object.fromEntries(keep.flatMap((k) => (env[k] ? [[k, env[k]]] : [])));
  return { ...out, SENTRY_ORG: env.SENTRY_ORG || SENTRY_ORG, SENTRY_PROJECT: env.SENTRY_PROJECT || SENTRY_PROJECT };
}

export function uploadMaps(pointer) {
  if (!existsSync(pointer)) return console.warn(`! no source maps to upload (${pointer} missing)`);
  const { release, archive } = JSON.parse(readFileSync(pointer, "utf8"));
  const bin = sentryBin();
  if (!bin) return console.warn(`! source maps for ${release} not uploaded: this job has no pinned sentry CLI; they stay in ${archive}`);
  const env = sentryEnv(process.env);
  if (spawnSync(bin, ["--version"], { stdio: "ignore", env }).status !== 0) return console.warn(`! source maps for ${release} not uploaded: install the sentry CLI (curl https://cli.sentry.dev/install -fsS | bash); they stay in ${archive}`);
  try {
    // the files are tagged already (scripts/sourcemaps.mjs): upload them as they are
    execFileSync(bin, ["sourcemap", "upload", archive, "--release", release, "--no-rewrite"], { stdio: "inherit", env });
    console.log(`✓ source maps for ${release} uploaded to ${env.SENTRY_ORG}/${env.SENTRY_PROJECT}`);
  } catch {
    console.warn(`! source maps for ${release} were NOT uploaded (sentry auth status?); they stay in ${archive}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) uploadMaps(process.argv[2]);
