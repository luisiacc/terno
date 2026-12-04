import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a build script (plain JS)
import { buildGoogleClients, buildMicrosoftClients, buildWebGoogleClientId, dotEnvFile, withDotEnv } from "../../../scripts/release-env.mjs";

// Plan 99: what a desktop build bakes in (synthetic values only).
const both = { TERNO_GOOGLE_DESKTOP_ID: "prod-id", TERNO_GOOGLE_DESKTOP_SECRET: "prod-s", TERNO_GOOGLE_DESKTOP_DEV_ID: "dev-id", TERNO_GOOGLE_DESKTOP_DEV_SECRET: "dev-s" };

describe("plan 99: the build's Google clients", () => {
  it("bakes every client in, preferring prod in a release and dev otherwise", () => {
    expect(buildGoogleClients({ ...both, TERNO_RELEASE: "1" })).toEqual({ preferred: "prod-id", clients: [{ clientId: "prod-id", clientSecret: "prod-s" }, { clientId: "dev-id", clientSecret: "dev-s" }] });
    expect(buildGoogleClients(both).preferred).toBe("dev-id");
    expect(buildGoogleClients({ TERNO_GOOGLE_DESKTOP_ID: "prod-id", TERNO_GOOGLE_DESKTOP_SECRET: "prod-s" }).preferred).toBe("prod-id");
    expect(buildGoogleClients({})).toBeNull();
  });

  it("a release without its client fails, unless it says none on purpose", () => {
    expect(() => buildGoogleClients({ TERNO_RELEASE: "1", TERNO_GOOGLE_DESKTOP_DEV_ID: "dev-id" })).toThrow(/a release needs Terno's Google client/);
    expect(buildGoogleClients({ TERNO_RELEASE: "1", TERNO_GOOGLE_DESKTOP_ID: "" })).toBeNull();
  });

  it("plan 123: the web build's ID, dev's outside a release; a web release without it fails unless it says none", () => {
    expect(buildWebGoogleClientId({ TERNO_GOOGLE_WEB_DEV_ID: "web-dev", TERNO_GOOGLE_WEB_ID: "web-prod" })).toBe("web-dev");
    expect(buildWebGoogleClientId({})).toBe("");
    expect(buildWebGoogleClientId({ TERNO_RELEASE: "1", TERNO_GOOGLE_WEB_DEV_ID: "web-dev", TERNO_GOOGLE_WEB_ID: "web-prod" })).toBe("web-prod");
    expect(() => buildWebGoogleClientId({ TERNO_RELEASE: "1", TERNO_GOOGLE_WEB_DEV_ID: "web-dev" })).toThrow(/a web release needs Terno's Google client/);
    expect(buildWebGoogleClientId({ TERNO_RELEASE: "1", TERNO_GOOGLE_WEB_ID: "" })).toBe("");
  });

  it("plan 259: Microsoft's clients are public ids, baked in like Google's; a release without one fails unless it says none", () => {
    const ms = { TERNO_MICROSOFT_CLIENT_ID: "ms-prod", TERNO_MICROSOFT_DEV_CLIENT_ID: "ms-dev" };
    expect(buildMicrosoftClients({ ...ms, TERNO_RELEASE: "1" })).toEqual({ preferred: "ms-prod", clients: [{ clientId: "ms-prod", clientSecret: "" }, { clientId: "ms-dev", clientSecret: "" }] });
    expect(buildMicrosoftClients(ms).preferred).toBe("ms-dev");
    expect(buildMicrosoftClients({ TERNO_MICROSOFT_CLIENT_ID: "ms-prod" }).preferred).toBe("ms-prod");
    expect(buildMicrosoftClients({})).toBeNull();
    expect(() => buildMicrosoftClients({ TERNO_RELEASE: "1", TERNO_MICROSOFT_DEV_CLIENT_ID: "ms-dev" })).toThrow(/a release needs Terno's Microsoft client/);
    expect(buildMicrosoftClients({ TERNO_RELEASE: "1", TERNO_MICROSOFT_CLIENT_ID: "" })).toBeNull();
  });

  it("a git worktree, which has no .env of its own, reads the main checkout's (else Google can't connect in its builds)", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "terno-dotenv-wt-")));
    try {
      const main = join(dir, "main");
      const git = (...args: string[]) => execFileSync("git", args, { cwd: main, stdio: "ignore" });
      mkdirSync(main);
      git("init", "-q");
      git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
      git("worktree", "add", "-q", join(dir, "wt"));
      writeFileSync(join(main, ".env"), "TERNO_GOOGLE_DESKTOP_DEV_ID=from-main\n");
      expect(dotEnvFile(join(dir, "wt"))).toBe(join(main, ".env"));
      expect(withDotEnv({}, dotEnvFile(join(dir, "wt"))).TERNO_GOOGLE_DESKTOP_DEV_ID).toBe("from-main");
      // its own .env, once it has one, comes first
      writeFileSync(join(dir, "wt", ".env"), "TERNO_GOOGLE_DESKTOP_DEV_ID=own\n");
      expect(dotEnvFile(join(dir, "wt"))).toBe(join(dir, "wt", ".env"));
      // outside any repo: its own path, which may not exist
      expect(dotEnvFile(join(dir, "nowhere"))).toBe(join(dir, "nowhere", ".env"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads .env under the environment (what is set wins)", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-dotenv-"));
    try {
      const file = join(dir, ".env");
      writeFileSync(file, "# comment\nTERNO_GOOGLE_DESKTOP_DEV_ID=from-file\nTERNO_GOOGLE_DESKTOP_DEV_SECRET=\"quoted\"\n");
      expect(withDotEnv({}, file)).toMatchObject({ TERNO_GOOGLE_DESKTOP_DEV_ID: "from-file", TERNO_GOOGLE_DESKTOP_DEV_SECRET: "quoted" });
      expect(withDotEnv({ TERNO_GOOGLE_DESKTOP_DEV_ID: "env" }, file).TERNO_GOOGLE_DESKTOP_DEV_ID).toBe("env");
      expect(withDotEnv({ A: "1" }, join(dir, "missing"))).toEqual({ A: "1" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
