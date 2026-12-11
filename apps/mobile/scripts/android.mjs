// Plan 384 §1: build the Android app on this Mac. `pnpm --filter @terno/mobile android:build [--debug] [--dev-tools]`.
// Makes apps/mobile/android with expo prebuild, then the APK with gradle; uploads nothing.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { androidPreflight, androidSettings, apkPath, gradleArgs } from "./android-steps.mjs";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const s = androidSettings(process.env, process.argv.slice(2));
const problems = androidPreflight(s, existsSync);
if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}
const env = { ...process.env, ANDROID_HOME: s.sdk, JAVA_HOME: s.java, CI: "1", ...(s.release ? { NODE_ENV: "production" } : {}), ...(s.devTools ? { EXPO_PUBLIC_DEV_TOOLS: "1" } : {}) };
execFileSync("npx", ["expo", "prebuild", "--platform", "android", "--clean"], { cwd: app, stdio: "inherit", env });
execFileSync("./gradlew", gradleArgs(s), { cwd: join(app, "android"), stdio: "inherit", env });
console.log(`\n✓ ${apkPath(app, s)}`);
