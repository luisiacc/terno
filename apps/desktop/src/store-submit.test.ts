import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
// @ts-expect-error a build script (plain JS)
import { msixIdentity, storeManifest, STORE_ASSETS, zipNames, zipRead } from "../scripts/store-manifest.mjs";
// @ts-expect-error a build script (plain JS)
import { BLOCK, compareVersions, packageProblems, retryDelay, storedZip, storeEnvState, storePlan, submitToStore, withPackages } from "../scripts/store-submit.mjs";

const identity = { identityName: "LuisiaccLLC.TernoMail", publisher: "CN=6E9F7C48-7300-4D7D-B8B3-4795C0F7D281", publisherDisplayName: "Luisiacc LLC", displayName: "Terno Mail" };
const API = "https://manage.devcenter.microsoft.com/v1.0/my/applications/9NCTJ9CCJTF8";
const SECRET = "canary-secret-7f3a";
const TOKEN = "canary-token-91bc";
const SAS = "https://store.blob.core.windows.net/x/upload.zip?sv=2014-02-14&sig=canary-sas-55d0";
const env = { STORE_TENANT_ID: "tenant-1", STORE_CLIENT_ID: "client-1", STORE_CLIENT_SECRET: SECRET };

/** a zip whose entries are deflated (as makeappx writes them), with a ZIP64 extra on the central entry when asked */
function deflatedZip(entries: { name: string; data: Buffer }[]) {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name);
    const packed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    // ZIP64: the sizes and offset live in the extra field, the fixed fields say 0xFFFFFFFF
    const extra = Buffer.alloc(28);
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(24, 2);
    extra.writeBigUInt64LE(BigInt(data.length), 4);
    extra.writeBigUInt64LE(BigInt(packed.length), 12);
    extra.writeBigUInt64LE(BigInt(offset), 20);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(crc32(data), 16);
    dir.writeUInt32LE(0xffffffff, 20);
    dir.writeUInt32LE(0xffffffff, 24);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt16LE(extra.length, 30);
    dir.writeUInt32LE(0xffffffff, 42);
    parts.push(local, n, packed);
    central.push(dir, n, extra);
    offset += 30 + n.length + packed.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

/** a packed MSIX as the build makes it: makeappx's files, the app's, and the manifest for `arch` */
function msix(version: string, arch: string, id = identity) {
  const names = ["AppxBlockMap.xml", "[Content_Types].xml", "app/Terno.exe", "app/resources/app.asar", "app/resources/bin/terno-mcp.exe", "app/resources/bin/terno-package.exe", ...Object.keys(STORE_ASSETS).map((n) => `assets/${n}`)];
  return deflatedZip([{ name: "AppxManifest.xml", data: Buffer.from(storeManifest({ identity: id, version, arch, description: "Mail" })) }, ...names.map((name) => ({ name, data: Buffer.from(`${name} ${arch}`) }))]);
}
const packagesFor = (v: string) => ({ [`Terno-${v}-win-x64.msix`]: msix(v, "x64"), [`Terno-${v}-win-arm64.msix`]: msix(v, "arm64") });

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown; redirect?: string };
const reply = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

/** Microsoft, faked: the answers by method and path, with what was sent kept */
function microsoft(o: { published?: object[]; copied?: object[]; uploadUrl?: string; pending?: { id: string; status: string; applicationPackages: object[] } | null; lastPublished?: string | null; statuses?: string[]; on?: (c: Call) => Response | undefined } = {}) {
  const calls: Call[] = [];
  const statuses = [...(o.statuses ?? ["CommitStarted", "PreProcessing"])];
  const shipped = [{ fileName: "Terno-1.1.4-win-x64.msix", fileStatus: "Uploaded", id: "p1", version: "1.1.4.0", architecture: "X64" }, { fileName: "Terno-1.1.4-win-arm64.msix", fileStatus: "Uploaded", id: "p2", version: "1.1.4.0", architecture: "Arm64" }, { fileName: "Other.appx", fileStatus: "Uploaded", id: "p3", version: "1.0.0.0", architecture: "Neutral" }];
  const published = o.published ?? shipped;
  const created = { id: "1152921505700000001", fileUploadUrl: o.uploadUrl ?? SAS, status: "PendingCommit", statusDetails: { errors: [] }, applicationCategory: "Productivity", notesForCertification: "test mailbox password canary-notes-3e1", applicationPackages: o.copied ?? published };
  /** the blob's blocks by id, and the list that committed them (Azure keeps the last payload per id) */
  const blob = { blocks: new Map<string, Buffer>(), list: [] as string[] };
  const fetch = async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body, redirect: init.redirect };
    calls.push(call);
    const own = o.on?.(call);
    if (own) return own;
    const path = url.startsWith(API) ? url.slice(API.length) : null;
    if (url.startsWith("https://login.microsoftonline.com/")) return reply(200, { access_token: TOKEN, expires_in: "3600" });
    if (url.startsWith(created.fileUploadUrl)) {
      const q = new URL(url).searchParams;
      if (q.get("comp") === "block") blob.blocks.set(q.get("blockid")!, Buffer.from(call.body as Buffer));
      if (q.get("comp") === "blocklist") blob.list = [...String(call.body).matchAll(/<Latest>([^<]+)<\/Latest>/g)].map((m) => m[1]!);
      return reply(201, "");
    }
    if (path === "") return reply(200, { id: "9NCTJ9CCJTF8", lastPublishedApplicationSubmission: o.lastPublished === null ? undefined : { id: o.lastPublished ?? "100" }, pendingApplicationSubmission: o.pending ? { id: o.pending.id } : undefined });
    if (path === "/submissions/100") return reply(200, { id: "100", applicationPackages: published });
    if (o.pending && path === `/submissions/${o.pending.id}`) return reply(200, o.pending);
    if (path === "/submissions" && call.method === "POST") return reply(201, created);
    if (path === `/submissions/${created.id}` && call.method === "PUT") return reply(200, {});
    if (path === `/submissions/${created.id}/commit`) return reply(202, { status: "CommitStarted" });
    if (path === `/submissions/${created.id}/status`) return reply(200, { status: statuses.shift() ?? "CommitStarted", statusDetails: { errors: [] } });
    return reply(404, { code: "NotFound" });
  };
  /** what Azure would hold: the listed blocks, in order */
  const uploaded = () => Buffer.concat(blob.list.map((id) => blob.blocks.get(id)!));
  return { fetch, calls, created, uploaded };
}

/** runs a submission, keeping everything it printed */
async function run(version: string, ms: ReturnType<typeof microsoft>, extra: object = {}) {
  const printed: string[] = [];
  const log = (l: string) => printed.push(l);
  const summary = (l: string) => printed.push(l);
  let error: Error | null = null;
  const result = await submitToStore({ version, packages: packagesFor(version), env, fetch: ms.fetch, wait: async () => {}, log, summary, pollMs: 1, maxPolls: 5, ...extra }).catch((e: Error) => {
    error = e;
    printed.push(e.message);
    return null;
  });
  return { result, printed: printed.join("\n"), error: error as Error | null };
}
const noCanary = (text: string) => {
  for (const c of [SECRET, TOKEN, "canary-sas", "canary-notes"]) expect(text).not.toContain(c);
};

describe("plan 374: the Microsoft Store submission", () => {
  it("is off until all three values are set; some of them is a mistake that names the rest", () => {
    expect(storeEnvState({})).toEqual({ skip: true, missing: [] });
    expect(storeEnvState({ STORE_TENANT_ID: " " })).toEqual({ skip: true, missing: [] });
    expect(storeEnvState(env)).toEqual({ skip: false, missing: [] });
    expect(storeEnvState({ STORE_TENANT_ID: "t" })).toEqual({ skip: false, missing: ["STORE_CLIENT_ID", "STORE_CLIENT_SECRET"] });
  });

  it("reads a packed MSIX's identity from its deflated, ZIP64 manifest", () => {
    const bytes = msix("1.2.3", "arm64");
    expect(msixIdentity(bytes)).toEqual({ name: identity.identityName, publisher: identity.publisher, version: "1.2.3.0", arch: "arm64" });
    expect(zipRead(bytes, "app/Terno.exe")?.toString()).toBe("app/Terno.exe arm64");
    expect(zipRead(bytes, "nope")).toBeNull();
    expect(msixIdentity(Buffer.from("not a zip"))).toBeNull();
  });

  it("the artifact is checked as data: exactly the two packages, each this version, this architecture and store.json's identity (Codex plan review #2)", () => {
    expect(packageProblems("1.2.3", packagesFor("1.2.3"), identity)).toEqual([]);
    const swapped = { "Terno-1.2.3-win-x64.msix": msix("1.2.3", "arm64"), "Terno-1.2.3-win-arm64.msix": msix("1.2.3", "x64") };
    expect(packageProblems("1.2.3", swapped, identity)).toEqual(["Terno-1.2.3-win-x64.msix's arch is arm64, not x64", "Terno-1.2.3-win-arm64.msix's arch is x64, not arm64"]);
    expect(packageProblems("1.2.3", { ...packagesFor("1.2.3"), "Terno-1.2.3-win-x64.msix": msix("1.2.2", "x64") }, identity)).toEqual(["Terno-1.2.3-win-x64.msix's version is 1.2.2.0, not 1.2.3.0"]);
    const test = { ...identity, identityName: "Terno.Test", publisher: "CN=Terno Test" };
    expect(packageProblems("1.2.3", { ...packagesFor("1.2.3"), "Terno-1.2.3-win-arm64.msix": msix("1.2.3", "arm64", test) }, identity)).toHaveLength(2);
    expect(packageProblems("1.2.3", { "Terno-1.2.3-win-x64.msix": msix("1.2.3", "x64"), "extra.txt": Buffer.from("x") }, identity)).toEqual(["Terno-1.2.3-win-arm64.msix is missing", "extra.txt isn't one of this release's packages"]);
    expect(packageProblems("1.2.3", { ...packagesFor("1.2.3"), "Terno-1.2.3-win-x64.msix": Buffer.from("junk") }, identity)).toEqual(["Terno-1.2.3-win-x64.msix: not a zip", "Terno-1.2.3-win-x64.msix has no package identity"]);
  });

  it("a package with a damaged file inside is refused before anything reaches Microsoft (Codex code review #6)", () => {
    const bytes = msix("1.2.3", "x64");
    const packed = deflateRawSync(Buffer.from("app/Terno.exe x64"));
    const at = bytes.indexOf(packed);
    expect(at).toBeGreaterThan(0);
    // the stored CRC no longer matches: a flipped bit in the first literal byte
    bytes[at + 1] = bytes[at + 1]! ^ 0x01;
    const problems = packageProblems("1.2.3", { ...packagesFor("1.2.3"), "Terno-1.2.3-win-x64.msix": bytes }, identity);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^Terno-1\.2\.3-win-x64\.msix: app\/Terno\.exe (is damaged|can't be read)/);
  });

  it("the upload's ZIP stores both packages at its root, byte for byte (read back by unzip, not our reader)", () => {
    const files = [{ name: "Terno-1.2.3-win-x64.msix", data: Buffer.from("x64 bytes") }, { name: "Terno-1.2.3-win-arm64.msix", data: Buffer.alloc(70_000, 7) }];
    const dir = mkdtempSync(join(tmpdir(), "store-zip-"));
    try {
      writeFileSync(join(dir, "up.zip"), storedZip(files));
      expect(execFileSync("unzip", ["-Z1", join(dir, "up.zip")], { encoding: "utf8" }).trim().split("\n")).toEqual(files.map((f) => f.name));
      execFileSync("unzip", ["-tq", join(dir, "up.zip")]);
      for (const f of files) expect(execFileSync("unzip", ["-p", join(dir, "up.zip"), f.name]).equals(f.data)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("compares releases by x.y.z, and plans per architecture: this version there, a newer one, or what's missing (Codex plan review #10, code review #4, #5)", () => {
    expect(compareVersions("1.10.0.0", "1.9.0.0")).toBeGreaterThan(0);
    expect(compareVersions("1.2.3.0", "1.2.3.0")).toBe(0);
    // the Store owns the fourth field
    expect(compareVersions("1.2.3.7", "1.2.3.0")).toBe(0);
    const pkg = (version: string, architecture: string, fileStatus = "Uploaded") => ({ version, architecture, fileStatus });
    expect(storePlan({ applicationPackages: [pkg("1.2.3.0", "X64"), pkg("1.2.3.0", "Arm64")] }, "1.2.3")).toEqual({ newer: false, need: [] });
    expect(storePlan({ applicationPackages: [pkg("1.2.3.7", "X64"), pkg("1.2.3.7", "Arm64")] }, "1.2.3")).toEqual({ newer: false, need: [] });
    expect(storePlan({ applicationPackages: [pkg("1.2.3.0", "X64"), pkg("1.2.2.0", "Arm64")] }, "1.2.3")).toEqual({ newer: false, need: ["arm64"] });
    expect(storePlan({ applicationPackages: [pkg("1.2.4.0", "X64"), pkg("1.2.2.0", "Arm64")] }, "1.2.3")).toEqual({ newer: true, need: [] });
    expect(storePlan({ applicationPackages: [pkg("1.2.4.0", "X64", "PendingDelete"), pkg("9.0.0.0", "Neutral")] }, "1.2.3")).toEqual({ newer: false, need: ["x64", "arm64"] });
  });

  it("waits as Retry-After says, in seconds or as a date, at most a minute", () => {
    const res = (h?: string) => ({ headers: new Headers(h ? { "retry-after": h } : {}) });
    expect(retryDelay(res("30"), 1)).toBe(30_000);
    expect(retryDelay(res("600"), 1)).toBe(60_000);
    expect(retryDelay(res(new Date(1_000_000 + 12_000).toUTCString()), 1, 1_000_000)).toBe(12_000);
    expect(retryDelay(res(), 2)).toBe(10_000);
  });

  it("replaces only the x64 and arm64 packages, and sends back none of what the API answers but never takes (Codex plan review #5)", () => {
    const { created } = microsoft();
    const body = withPackages(created, "1.2.3");
    expect(body).not.toHaveProperty("id");
    expect(body).not.toHaveProperty("fileUploadUrl");
    expect(body).not.toHaveProperty("status");
    expect(body).not.toHaveProperty("statusDetails");
    expect(body.applicationCategory).toBe("Productivity");
    expect(body.applicationPackages.map((p: { fileName: string; fileStatus: string }) => [p.fileName, p.fileStatus])).toEqual([
      ["Terno-1.1.4-win-x64.msix", "PendingDelete"],
      ["Terno-1.1.4-win-arm64.msix", "PendingDelete"],
      ["Other.appx", "Uploaded"],
      ["Terno-1.2.3-win-x64.msix", "PendingUpload"],
      ["Terno-1.2.3-win-arm64.msix", "PendingUpload"],
    ]);
    expect(body.applicationPackages.at(-1)).toEqual({ fileName: "Terno-1.2.3-win-arm64.msix", fileStatus: "PendingUpload", minimumDirectXVersion: "None", minimumSystemRam: "None" });
    // one architecture: only its package goes and comes
    expect(withPackages(created, "1.2.3", ["arm64"]).applicationPackages.map((p: { fileName: string; fileStatus: string }) => `${p.fileName} ${p.fileStatus}`)).toEqual(["Terno-1.1.4-win-x64.msix Uploaded", "Terno-1.1.4-win-arm64.msix PendingDelete", "Other.appx Uploaded", "Terno-1.2.3-win-arm64.msix PendingUpload"]);
  });

  it("signs in, creates, updates, uploads in blocks, commits and follows the submission until Microsoft takes it", async () => {
    const ms = microsoft();
    const { result, printed } = await run("1.2.3", ms);
    expect(result).toEqual({ id: ms.created.id, status: "PreProcessing" });
    const steps = ms.calls.map((c) => `${c.method} ${c.url.startsWith(API) ? c.url.slice(API.length) || "/" : c.url.startsWith(SAS) ? `upload${c.url.slice(SAS.length).replace(/blockid=[^&]+/, "blockid=…")}` : "token"}`);
    expect(steps).toEqual(["POST token", "GET /", "GET /submissions/100", "POST /submissions", `PUT /submissions/${ms.created.id}`, "PUT upload&comp=block&blockid=…", "PUT upload&comp=blocklist", `POST /submissions/${ms.created.id}/commit`, `GET /submissions/${ms.created.id}/status`, `GET /submissions/${ms.created.id}/status`]);
    // the token is asked for with the key, once, and every call refuses a redirect
    expect(String(ms.calls[0]!.body)).toContain(`client_secret=${SECRET}`);
    expect(String(ms.calls[0]!.body)).toContain("resource=https%3A%2F%2Fmanage.devcenter.microsoft.com");
    expect(ms.calls.every((c) => c.redirect === "error")).toBe(true);
    expect(ms.calls.filter((c) => c.url.startsWith(API)).every((c) => c.headers.Authorization === `Bearer ${TOKEN}`)).toBe(true);
    // the upload carries no token, and the block list names the one block
    expect(ms.calls.filter((c) => c.url.startsWith(SAS)).some((c) => c.headers?.Authorization)).toBe(false);
    expect(String(ms.calls[6]!.body)).toMatch(/^<\?xml version="1.0" encoding="utf-8"\?><BlockList><Latest>[A-Za-z0-9+/=]+<\/Latest><\/BlockList>$/);
    const put = JSON.parse(String(ms.calls[4]!.body));
    expect(put.applicationPackages.filter((p: { fileStatus: string }) => p.fileStatus === "PendingUpload").map((p: { fileName: string }) => p.fileName)).toEqual(["Terno-1.2.3-win-x64.msix", "Terno-1.2.3-win-arm64.msix"]);
    expect(printed).toContain(`submission ${ms.created.id} is PreProcessing`);
    noCanary(printed);
  });

  it("uploads a big ZIP in 4 MiB blocks, each its own id of one length, which Azure puts back together byte for byte (Codex code review #9)", async () => {
    const ms = microsoft();
    const big = { "Terno-1.2.3-win-x64.msix": msix("1.2.3", "x64"), "Terno-1.2.3-win-arm64.msix": Buffer.concat([msix("1.2.3", "arm64"), Buffer.alloc(BLOCK * 2, 9)]) };
    await submitToStore({ version: "1.2.3", packages: big, env, fetch: ms.fetch, wait: async () => {}, log: () => {}, pollMs: 1 });
    const blocks = ms.calls.filter((c) => c.url.includes("comp=block&"));
    expect(blocks).toHaveLength(3);
    expect(blocks.map((c) => (c.body as Buffer).length).slice(0, 2)).toEqual([BLOCK, BLOCK]);
    const ids = blocks.map((c) => new URL(c.url).searchParams.get("blockid")!);
    expect(new Set(ids).size).toBe(3);
    expect(new Set(ids.map((i) => i.length)).size).toBe(1);
    const zip = ms.uploaded();
    for (const [name, data] of Object.entries(big)) expect(zipRead(zip, name)!.equals(data), name).toBe(true);
  });

  it("refuses before creating anything: no published submission yet, a newer version there, or someone's submission in progress", async () => {
    const created = (ms: ReturnType<typeof microsoft>) => ms.calls.some((c) => c.method === "POST" && c.url === `${API}/submissions`);
    let ms = microsoft({ lastPublished: null });
    expect((await run("1.2.3", ms)).error?.message).toMatch(/no published submission yet.*by hand/);
    expect(created(ms)).toBe(false);
    ms = microsoft({ published: [{ fileName: "a", version: "1.3.0.0", architecture: "X64", fileStatus: "Uploaded" }] });
    expect((await run("1.2.3", ms)).error?.message).toMatch(/newer than 1\.2\.3/);
    expect(created(ms)).toBe(false);
    ms = microsoft({ pending: { id: "77", status: "PendingCommit", applicationPackages: [] } });
    const pending = await run("1.2.3", ms);
    expect(pending.error?.message).toMatch(/submission in progress \(77, PendingCommit\).*delete it in Partner Center.*pnpm release:store v1\.2\.3 --submit/s);
    expect(created(ms)).toBe(false);
    // never deleted here
    expect(ms.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("a version published after the check, seen in the new copy, leaves the draft as Microsoft made it (Codex code review #1)", async () => {
    const ms = microsoft({ copied: [{ fileName: "Terno-1.2.4-win-x64.msix", version: "1.2.4.0", architecture: "X64", fileStatus: "Uploaded" }, { fileName: "Terno-1.2.4-win-arm64.msix", version: "1.2.4.0", architecture: "Arm64", fileStatus: "Uploaded" }] });
    const { error } = await run("1.2.3", ms);
    expect(error?.message).toMatch(/the Store changed while this ran \(a version newer than 1\.2\.3 was published\).*\n {2}Partner Center keeps the draft 1152921505700000001/s);
    expect(ms.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("an architecture already at this version stays: only the missing one is sent (Codex code review #4)", async () => {
    const ms = microsoft({ published: [{ fileName: "Terno-1.2.3-win-x64.msix", version: "1.2.3.0", architecture: "X64", fileStatus: "Uploaded" }, { fileName: "Terno-1.1.4-win-arm64.msix", version: "1.1.4.0", architecture: "Arm64", fileStatus: "Uploaded" }] });
    expect((await run("1.2.3", ms)).result?.status).toBe("PreProcessing");
    const put = JSON.parse(String(ms.calls.find((c) => c.method === "PUT" && c.url.startsWith(API))!.body));
    expect(put.applicationPackages.map((p: { fileName: string; fileStatus: string }) => `${p.fileName} ${p.fileStatus}`)).toEqual(["Terno-1.2.3-win-x64.msix Uploaded", "Terno-1.1.4-win-arm64.msix PendingDelete", "Terno-1.2.3-win-arm64.msix PendingUpload"]);
    expect(zipNames(ms.uploaded())).toEqual(["Terno-1.2.3-win-arm64.msix"]);
  });

  it("does nothing when the Store already has this version, or a submission carrying it is past its commit", async () => {
    let ms = microsoft({ published: [{ fileName: "a", version: "1.2.3.0", architecture: "X64", fileStatus: "Uploaded" }, { fileName: "b", version: "1.2.3.0", architecture: "Arm64", fileStatus: "Uploaded" }] });
    expect((await run("1.2.3", ms)).result).toEqual({ already: "published" });
    ms = microsoft({ pending: { id: "77", status: "Certification", applicationPackages: [{ fileName: "Terno-1.2.3-win-x64.msix", fileStatus: "Uploaded" }, { fileName: "Terno-1.2.3-win-arm64.msix", fileStatus: "Uploaded" }] } });
    expect((await run("1.2.3", ms)).result).toEqual({ already: "Certification", id: "77" });
    expect(ms.calls.some((c) => c.method !== "GET" && c.url.startsWith(API))).toBe(false);
  });

  it("a failed commit or certification step ends the run with Microsoft's codes only; Canceled ends it too (Codex plan review #11)", async () => {
    const failing = microsoft({ statuses: ["CommitFailed"], on: (c) => (c.url.endsWith("/status") ? reply(200, { status: "CommitFailed", statusDetails: { errors: [{ code: "InvalidParameterValue", details: `the notes say canary-notes-3e1 and ${SAS}` }] } }) : undefined) });
    const failed = await run("1.2.3", failing);
    expect(failed.error?.message).toMatch(/is CommitFailed \(InvalidParameterValue\)/);
    noCanary(failed.printed);
    const canceled = await run("1.2.3", microsoft({ statuses: ["Canceled"] }));
    expect(canceled.error?.message).toMatch(/is Canceled/);
    const held = await run("1.2.3", microsoft({ statuses: ["PendingPublication"] }));
    expect(held.printed).toMatch(/waits for Publish now/);
    const slow = await run("1.2.3", microsoft({ statuses: [] }));
    expect(slow.error?.message).toMatch(/still being committed/);
  });

  it("a refused sign-in names the setup and prints Microsoft's code, never the key or its answer's text (Codex plan review #3)", async () => {
    const ms = microsoft({ on: (c) => (c.url.startsWith("https://login") ? reply(401, { error: "invalid_client", error_codes: [7000215], error_description: `bad secret ${SECRET}` }, { "x-ms-request-id": "req-1" }) : undefined) });
    const { error, printed } = await run("1.2.3", ms);
    expect(error?.message).toMatch(/signing in as the Store's application failed: HTTP 401 invalid_client AADSTS7000215 \(request req-1\)/);
    expect(error?.message).toMatch(/Manager role/);
    noCanary(printed);
  });

  it("an API error prints its code, never its text; a lost commit answer reads the status before giving up (Codex plan review #9)", async () => {
    const put = microsoft({ on: (c) => (c.method === "PUT" && c.url.startsWith(`${API}/submissions/`) ? reply(400, { code: "InvalidParameterValue", message: `echo ${TOKEN} ${SAS} canary-notes-3e1` }) : undefined) });
    const bad = await run("1.2.3", put);
    expect(bad.error?.message).toMatch(/updating the submission failed: HTTP 400 InvalidParameterValue\n {2}Partner Center keeps the draft 1152921505700000001: delete it there/);
    noCanary(bad.printed);
    const notJson = await run("1.2.3", microsoft({ on: (c) => (c.url === API ? reply(200, `<html>${TOKEN}</html>`) : undefined) }));
    expect(notJson.error?.message).toBe("reading the app: Microsoft's answer isn't JSON");
    noCanary(notJson.printed);
    // the commit went through, its answer didn't
    const lost = microsoft({ on: (c) => (c.url.endsWith("/commit") ? reply(502, "") : undefined) });
    expect((await run("1.2.3", lost)).result).toEqual({ id: lost.created.id, status: "PreProcessing" });
    const never = microsoft({ statuses: ["PendingCommit"], on: (c) => (c.url.endsWith("/commit") ? reply(502, "") : undefined) });
    expect((await run("1.2.3", never)).error?.message).toMatch(/committing the submission failed: HTTP 502\n {2}Partner Center keeps the draft/);
  });

  it("a call that gets no answer, or an upload address that isn't one, is named without the address or the token (Codex code review #2)", async () => {
    const thrown = microsoft({ on: (c) => {
      if (c.url.startsWith(SAS)) throw new TypeError(`fetch failed for ${c.url} with ${TOKEN}`);
      return undefined;
    } });
    const lost = await run("1.2.3", thrown);
    expect(lost.error?.message).toMatch(/^uploading the packages \(block 1\) failed: no answer \(a network error\)\n {2}Partner Center keeps the draft/);
    noCanary(lost.printed);
    const malformed = await run("1.2.3", microsoft({ uploadUrl: "https://[bad host/canary-sas-55d0?sig=canary-sas-55d0" }));
    expect(malformed.error?.message).toMatch(/no usable upload address/);
    noCanary(malformed.printed);
    const badToken = await run("1.2.3", microsoft({ on: (c) => (c.url.startsWith("https://login") ? reply(200, { access_token: "canary-token-91bc\nX-Evil: 1" }) : undefined) }));
    expect(badToken.error?.message).toBe("signing in as the Store's application: Microsoft's answer has no usable token");
    noCanary(badToken.printed);
  });

  it("tries a read or a block again on a passing failure, as Retry-After says, never a create (Codex code review #7)", async () => {
    const waits: number[] = [];
    let t = 0;
    const throttled = microsoft({ on: (c) => (c.url.includes("comp=block&") && t++ < 2 ? reply(503, "", { "retry-after": "30" }) : undefined) });
    expect((await run("1.2.3", throttled, { wait: async (ms: number) => void waits.push(ms) })).result?.status).toBe("PreProcessing");
    expect(waits.slice(0, 2)).toEqual([30_000, 30_000]);
    let n = 0;
    const flaky = microsoft({ on: (c) => (c.url === API && n++ < 2 ? reply(503, "", { "retry-after": "1" }) : undefined) });
    expect((await run("1.2.3", flaky)).result?.status).toBe("PreProcessing");
    let b = 0;
    const blocks = microsoft({ on: (c) => (c.url.includes("comp=block&") && b++ < 1 ? reply(500, "") : undefined) });
    expect((await run("1.2.3", blocks)).result?.status).toBe("PreProcessing");
    const create = microsoft({ on: (c) => (c.method === "POST" && c.url === `${API}/submissions` ? reply(503, "") : undefined) });
    const failed = await run("1.2.3", create);
    expect(failed.error?.message).toMatch(/creating the submission failed: HTTP 503\n {2}If Partner Center now shows a new draft/);
    expect(create.calls.filter((c) => c.method === "POST" && c.url === `${API}/submissions`)).toHaveLength(1);
  });

  it("asks for a new token when the old one is about to end", async () => {
    let clock = 0;
    const ms = microsoft({ on: (c) => (c.url.endsWith("/commit") ? ((clock += 3_600_000), undefined) : undefined) });
    await run("1.2.3", ms, { now: () => clock });
    expect(ms.calls.filter((c) => c.url.startsWith("https://login"))).toHaveLength(2);
  });
});
