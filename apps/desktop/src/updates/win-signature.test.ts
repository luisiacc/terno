import { describe, expect, it, vi } from "vitest";
import { SIGNATURE_FILE_VAR, SIGNATURE_SCRIPT, SIGNATURE_TRIES, verifyUpdateSignature } from "./win-signature";

const FILE = "C:\\Users\\me\\AppData\\Local\\terno-updater\\pending\\Terno-1.2.0-win-x64-setup.exe";
const answer = (over: Record<string, unknown> = {}) => JSON.stringify({ Status: 0, Path: FILE, SignerCertificate: { Subject: "CN=Luisiacc LLC, O=Luisiacc LLC, C=US" }, ...over });
const PUBLISHERS = ["Luisiacc LLC"];

describe("plan 365: checking an update's signature before Windows installs it", () => {
  it("a valid signature by the publisher passes", async () => {
    const run = vi.fn(async () => answer());
    expect(await verifyUpdateSignature(FILE, PUBLISHERS, run)).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("another publisher, or an invalid signature, is a refusal that doesn't retry (the answer was clear)", async () => {
    const run = vi.fn(async () => answer({ SignerCertificate: { Subject: "CN=Somebody Else" } }));
    expect(await verifyUpdateSignature(FILE, PUBLISHERS, run)).toEqual(expect.any(String));
    expect(run).toHaveBeenCalledTimes(1);
    expect(await verifyUpdateSignature(FILE, PUBLISHERS, async () => answer({ Status: 2 }))).toEqual(expect.any(String));
  });

  it("PowerShell failing every try is a refusal (it fails closed), after exactly SIGNATURE_TRIES tries", async () => {
    const run = vi.fn(async () => {
      throw new Error("timed out");
    });
    expect(await verifyUpdateSignature(FILE, PUBLISHERS, run)).toEqual(expect.any(String));
    expect(run).toHaveBeenCalledTimes(SIGNATURE_TRIES);
  });

  it("a slow first try (an antivirus scanning the installer) is tried again", async () => {
    const run = vi.fn<(script: string, env: Record<string, string>, ms: number) => Promise<string>>().mockRejectedValueOnce(new Error("timed out")).mockResolvedValue(answer());
    expect(await verifyUpdateSignature(FILE, PUBLISHERS, run)).toBeNull();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("an unreadable answer is a refusal", async () => {
    expect(await verifyUpdateSignature(FILE, PUBLISHERS, async () => "")).toEqual(expect.any(String));
  });

  it("no publisher named means no update can be checked: refused without running PowerShell", async () => {
    const run = vi.fn(async () => answer());
    expect(await verifyUpdateSignature(FILE, [], run)).toEqual(expect.any(String));
    expect(run).not.toHaveBeenCalled();
  });

  it("the path reaches PowerShell as data, never in the script: a name with quotes (' or ‘ ’) can't change what runs (Astra's review)", async () => {
    const file = "C:\\it’s\\x'; Remove-Item *; ‘.exe";
    const run = vi.fn(async () => answer({ Path: file }));
    expect(await verifyUpdateSignature(file, PUBLISHERS, run)).toBeNull();
    expect(run).toHaveBeenCalledWith(SIGNATURE_SCRIPT, { [SIGNATURE_FILE_VAR]: file }, expect.any(Number));
    expect(SIGNATURE_SCRIPT).toContain(`-LiteralPath $env:${SIGNATURE_FILE_VAR}`);
    expect(SIGNATURE_SCRIPT).not.toMatch(/['‘’]C:/);
  });
});
