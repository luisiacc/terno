// Plan 374: a stable release's Microsoft Store packages go to Partner Center on their own, through the Store submission
// API (learn.microsoft.com/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services): a new
// submission (a copy of the last published one: listings, pricing, ratings and notes carry over), the old x64 and arm64
// packages marked for deletion and the two new ones added, the ZIP uploaded, committed, and followed until Microsoft
// has taken it (certification is theirs, hours to days, and Partner Center follows it).
//
// store.yml's `submit` job runs this from main's checkout (never the release's code) with the Store's Entra
// application in the environment. It prints ids, statuses and Microsoft's error codes, never a response's text: the
// key, the token, the upload URL (a credential too) and the submission's certification notes (which hold the test
// mailbox's sign-in) stay out of the log.
//
//   node store-submit.mjs <x.y.z> <dir with the two .msix>
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { msixIdentity, msixProblems, storeIdentity, storePackageName, storeVersion, zipDamage, zipNames } from "./store-manifest.mjs";

/** Terno Mail's Store ID (Partner Center → Product identity; RELEASING.md → Microsoft Store) */
export const STORE_PRODUCT_ID = "9NCTJ9CCJTF8";
export const STORE_ARCHES = ["x64", "arm64"];
export const STORE_ENV = ["STORE_TENANT_ID", "STORE_CLIENT_ID", "STORE_CLIENT_SECRET"];
const API = `https://manage.devcenter.microsoft.com/v1.0/my/applications/${STORE_PRODUCT_ID}`;
/**
 * The upload goes in blocks of 4 MiB (Put Block, then Put Block List): every Azure Storage version takes them, so the
 * upload URL's signed version never matters (a single Put Blob stops at 64 MiB on the old versions Microsoft's
 * examples show, Codex plan review #6).
 */
export const BLOCK = 4 * 1024 * 1024;
/** after the commit: still going, taken by Microsoft, or ended (Get the status of an app submission) */
const COMMITTING = new Set(["None", "PendingCommit", "CommitStarted"]);
const TAKEN = new Set(["PreProcessing", "Certification", "Release", "Publishing", "Published", "PendingPublication"]);
const ENDED = new Set(["Canceled", "CommitFailed", "PreProcessingFailed", "CertificationFailed", "ReleaseFailed", "PublishFailed"]);

/** "skip" when none of the Store's three values is set (not set up yet), the missing names when only some are. */
export function storeEnvState(env) {
  const missing = STORE_ENV.filter((n) => !env[n]?.trim());
  if (missing.length === STORE_ENV.length) return { skip: true, missing: [] };
  return { skip: false, missing };
}

/**
 * What's wrong with the packages for `version` ({ fileName: bytes }, as the build's artifact holds them): exactly the
 * two files, each a whole MSIX (every file in it read back against its CRC-32) whose manifest says store.json's
 * identity, this version and its own architecture.
 */
export function packageProblems(version, packages, identity) {
  const want = STORE_ARCHES.map((a) => storePackageName(version, a));
  const names = Object.keys(packages);
  const problems = [...want.filter((n) => !names.includes(n)).map((n) => `${n} is missing`), ...names.filter((n) => !want.includes(n)).map((n) => `${n} isn't one of this release's packages`)];
  for (const arch of STORE_ARCHES) {
    const name = storePackageName(version, arch);
    if (!packages[name]) continue;
    const inside = [...new Set([...msixProblems(zipNames(packages[name])), ...zipDamage(packages[name])])];
    if (inside.length) problems.push(`${name}: ${inside.join("; ")}`);
    const id = msixIdentity(packages[name]);
    if (!id) {
      problems.push(`${name} has no package identity`);
      continue;
    }
    const expect = { name: identity.identityName, publisher: identity.publisher, version: storeVersion(version), arch };
    for (const [k, v] of Object.entries(expect)) if (id[k] !== v) problems.push(`${name}'s ${k} is ${id[k]}, not ${v}`);
  }
  return problems;
}

/** A ZIP that stores `entries` ({ name, data }) uncompressed at its root (an MSIX is compressed already). */
export function storedZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    central.push(dir, n);
    offset += 30 + n.length + data.length;
    // a plain zip's offsets end at 4 GiB; the two packages are about 300 MB together
    if (offset >= 0xffffffff) throw new Error("the packages are over 4 GB together: too big for the upload's ZIP");
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

const versionParts = (v) => String(v ?? "").split(".").map((p) => Number(p) || 0);
/**
 * <0, 0 or >0 as release a is older than, the same as or newer than b: x.y.z only, since the Store owns a package
 * version's fourth field (Codex code review #5)
 */
export function compareVersions(a, b) {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

const archOf = (p) => String(p.architecture ?? "").toLowerCase();
const live = (p) => p.fileStatus !== "PendingDelete";

/**
 * What a submission's packages (the last published one's, or a new copy of it) leave to do for `version`: `newer`
 * when the Store has a later version (never go back), else the architectures it doesn't have at this version yet. An
 * architecture already there at this version stays as it is: the same package identity again, rebuilt, is refused
 * (Codex code review #4).
 */
export function storePlan(submission, version) {
  const v = storeVersion(version);
  const have = (submission?.applicationPackages ?? []).filter((p) => live(p) && STORE_ARCHES.includes(archOf(p)));
  if (have.some((p) => compareVersions(p.version, v) > 0)) return { newer: true, need: [] };
  return { newer: false, need: STORE_ARCHES.filter((a) => !have.some((p) => archOf(p) === a && compareVersions(p.version, v) === 0)) };
}

/**
 * The submission to PUT: Microsoft's own copy, round-tripped as their StoreBroker does, less what the API answers but
 * never takes; the packages of `arches` there go, this version's come in for them, any other package stays.
 */
export function withPackages(submission, version, arches = STORE_ARCHES) {
  const { id: _id, fileUploadUrl: _url, status: _status, statusDetails: _details, ...body } = submission;
  const old = (body.applicationPackages ?? []).map((p) => (arches.includes(archOf(p)) ? { ...p, fileStatus: "PendingDelete" } : p));
  const added = arches.map((arch) => ({ fileName: storePackageName(version, arch), fileStatus: "PendingUpload", minimumDirectXVersion: "None", minimumSystemRam: "None" }));
  return { ...body, applicationPackages: [...old, ...added] };
}

/** How long to wait before trying again: the answer's Retry-After (seconds or a date), else 5 s, 10 s…; at most a minute. */
export function retryDelay(res, attempt, now = Date.now()) {
  const header = res.headers?.get?.("retry-after")?.trim();
  let ms = 5000 * attempt;
  if (header && /^\d+$/.test(header)) ms = Number(header) * 1000;
  else if (header && !Number.isNaN(Date.parse(header))) ms = Math.max(0, Date.parse(header) - now);
  return Math.min(60_000, ms);
}

const printable = (v) => typeof v === "string" && /^[\w.-]{1,80}$/.test(v);

/** A failed call's printable part: the operation, the HTTP status, Microsoft's error code and request ids, nothing else. */
async function failure(res, what) {
  let codes = [];
  try {
    const body = JSON.parse(await res.text());
    codes = [body.code, body.error, body.error_codes?.[0] != null ? `AADSTS${body.error_codes[0]}` : null].filter(printable);
  } catch {}
  const ids = ["ms-correlationid", "ms-requestid", "x-ms-request-id"].map((h) => res.headers?.get?.(h)).filter(printable);
  return new Error(`${what} failed: HTTP ${res.status}${codes.length ? ` ${codes.join(" ")}` : ""}${ids.length ? ` (request ${ids.join(", ")})` : ""}`);
}

const transient = (status) => status === 408 || status === 429 || status >= 500;

/** a successful answer's JSON; never its text in an error (JSON.parse quotes what it couldn't read) */
async function answer(res, what) {
  let text;
  try {
    text = await res.text();
  } catch {
    throw new Error(`${what}: Microsoft's answer broke off`);
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${what}: Microsoft's answer isn't JSON`);
  }
}

/**
 * Submits `packages` ({ fileName: Buffer }, checked already) as version `version`. `fetch`, `wait`, `log`, `summary` and
 * `now` are passed in for tests. Returns { id, status }, or { already } when the Store has (or is taking) this version.
 */
export async function submitToStore({ version, packages, env, fetch = globalThis.fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, summary = () => {}, now = Date.now, pollMs = 30_000, maxPolls = 40 }) {
  /**
   * Never followed elsewhere (every call carries a credential), and a call that gets no answer says only which one
   * it was: fetch's own errors can quote the address, and the upload's carries its signature (Codex code review #2)
   */
  const send = async (what, url, init = {}) => {
    try {
      return await fetch(url, { redirect: "error", signal: AbortSignal.timeout(120_000), ...init });
    } catch (e) {
      throw new Error(`${what} failed: ${e?.name === "TimeoutError" ? "no answer in two minutes" : "no answer (a network error)"}`);
    }
  };

  let token = null;
  const auth = async () => {
    if (token && now() < token.until) return { Authorization: `Bearer ${token.value}` };
    const what = "signing in as the Store's application";
    const res = await send(what, `https://login.microsoftonline.com/${encodeURIComponent(env.STORE_TENANT_ID)}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: env.STORE_CLIENT_ID, client_secret: env.STORE_CLIENT_SECRET, resource: "https://manage.devcenter.microsoft.com" }).toString(),
    });
    if (!res.ok) {
      const e = await failure(res, what);
      throw new Error(`${e.message}\n  Check STORE_TENANT_ID, STORE_CLIENT_ID and STORE_CLIENT_SECRET, and that the application has the Manager role in Partner Center (RELEASING.md → Microsoft Store)`);
    }
    const body = await answer(res, what);
    // a token is base64url pieces: anything else would break the header, and the error could quote it
    if (typeof body.access_token !== "string" || !/^[\w.~+/=-]{16,}$/.test(body.access_token)) throw new Error(`${what}: Microsoft's answer has no usable token`);
    // renewed five minutes before it ends (60 minutes, Microsoft says)
    token = { value: body.access_token, until: now() + (Number(body.expires_in) || 3600) * 1000 - 300_000 };
    return { Authorization: `Bearer ${token.value}` };
  };

  /** a Store API call; a read is tried again on a passing failure (three times, as Retry-After says, at most a minute) */
  const call = async (what, path, { method = "GET", body } = {}) => {
    for (let attempt = 1; ; attempt++) {
      const headers = { ...(await auth()), ...(body ? { "Content-Type": "application/json" } : {}) };
      const res = await send(what, `${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      if (res.ok) return answer(res, what);
      if (method !== "GET" || attempt >= 3 || !transient(res.status)) throw await failure(res, what);
      await wait(retryDelay(res, attempt, now()));
    }
  };

  const app = await call("reading the app", "");
  const lastId = app.lastPublishedApplicationSubmission?.id;
  if (!lastId) throw new Error("Terno Mail has no published submission yet: the API copies the last published one, so the first goes through Partner Center by hand (RELEASING.md → Microsoft Store)");
  const plan = storePlan(await call("reading the published submission", `/submissions/${lastId}`), version);
  if (plan.newer) throw new Error(`the Store has a version newer than ${version}: it never goes back to an older one`);
  if (!plan.need.length) {
    log(`✓ the Store already has ${version}: nothing to submit`);
    summary(`The Microsoft Store already has ${version}.`);
    return { already: "published" };
  }
  const want = plan.need.map((a) => storePackageName(version, a));
  // the upload is ready before anything is created in Partner Center: nothing local can fail after that
  const zip = storedZip(want.map((name) => ({ name, data: packages[name] })));

  const pendingId = app.pendingApplicationSubmission?.id;
  if (pendingId) {
    const pending = await call("reading the submission in progress", `/submissions/${pendingId}`);
    const hasOurs = want.every((n) => (pending.applicationPackages ?? []).some((p) => p.fileName === n && live(p)));
    if (hasOurs && TAKEN.has(pending.status)) {
      log(`✓ submission ${pendingId} already carries ${version} (${pending.status}): nothing more to do`);
      summary(`Submission ${pendingId} already carries ${version}: ${pending.status}.`);
      return { already: pending.status, id: pendingId };
    }
    // never deleted here: it could be the maintainer's own work, and a draft this API made is best not edited by hand
    throw new Error(`Partner Center has a submission in progress (${pendingId}, ${printable(pending.status) ? pending.status : "unknown"}). If it's in certification, let it finish. If it's a draft an earlier run left, delete it in Partner Center (Terno Mail → the submission → Delete), then run \`pnpm release:store v${version} --submit\``);
  }

  let created;
  try {
    created = await call("creating the submission", "/submissions", { method: "POST" });
  } catch (e) {
    throw new Error(`${e.message}\n  If Partner Center now shows a new draft for Terno Mail, delete it there, then run \`pnpm release:store v${version} --submit\``);
  }
  const id = created.id;
  if (!printable(id)) throw new Error("Microsoft's new submission has no id: look for a new draft in Partner Center and delete it");
  const leftover = `Partner Center keeps the draft ${id}: delete it there (Terno Mail → the submission → Delete), then run \`pnpm release:store v${version} --submit\``;
  let uploadUrl;
  try {
    uploadUrl = new URL(created.fileUploadUrl);
    if (uploadUrl.protocol !== "https:") throw new Error();
  } catch {
    // never quoted: it holds the upload's signature
    throw new Error(`Microsoft's new submission has no usable upload address\n  ${leftover}`);
  }
  log(`✓ submission ${id} created (a copy of the last published one)`);
  summary(`Submission ${id} for ${version}: created.`);
  // the copy is the Store as it is now: a version published since the check above decides (Codex code review #1)
  const copy = storePlan(created, version);
  if (copy.newer || copy.need.join() !== plan.need.join()) throw new Error(`the Store changed while this ran (${copy.newer ? `a version newer than ${version} was published` : "its packages aren't the ones checked"}): nothing was changed in the new draft\n  ${leftover}`);

  try {
    await call("updating the submission", `/submissions/${id}`, { method: "PUT", body: withPackages(created, version, plan.need) });
    log(`✓ its packages: ${want.join(", ")} (the earlier ${plan.need.join(" and ")} ones go)`);

    // the upload URL's own query (its signature) stays; each block adds to it
    const blockUrl = (extra) => {
      const u = new URL(uploadUrl);
      u.search = `${u.search ? `${u.search}&` : "?"}${extra}`;
      return u.toString();
    };
    const blocks = [];
    for (let at = 0; at < zip.length; at += BLOCK) {
      const blockId = Buffer.from(String(blocks.length).padStart(6, "0")).toString("base64");
      blocks.push(blockId);
      const what = `uploading the packages (block ${blocks.length})`;
      for (let attempt = 1; ; attempt++) {
        const res = await send(what, blockUrl(`comp=block&blockid=${encodeURIComponent(blockId)}`), { method: "PUT", body: zip.subarray(at, Math.min(at + BLOCK, zip.length)) });
        if (res.ok) break;
        if (attempt >= 3 || !transient(res.status)) throw await failure(res, what);
        await wait(retryDelay(res, attempt, now()));
      }
    }
    const list = `<?xml version="1.0" encoding="utf-8"?><BlockList>${blocks.map((b) => `<Latest>${b}</Latest>`).join("")}</BlockList>`;
    const done = await send("finishing the upload", blockUrl("comp=blocklist"), { method: "PUT", headers: { "Content-Type": "application/xml", "x-ms-blob-content-type": "application/zip" }, body: list });
    if (!done.ok) throw await failure(done, "finishing the upload");
    log(`✓ uploaded ${(zip.length / 1e6).toFixed(0)} MB`);
  } catch (e) {
    throw new Error(`${e.message}\n  ${leftover}`);
  }

  try {
    await call("committing the submission", `/submissions/${id}/commit`, { method: "POST" });
  } catch (e) {
    // the commit may have gone through with its answer lost: the status says
    const status = await call("reading the submission's status", `/submissions/${id}/status`).catch(() => null);
    if (!status || !(status.status === "CommitStarted" || TAKEN.has(status.status))) throw new Error(`${e.message}\n  ${leftover}`);
  }
  log("✓ committed; waiting for Microsoft to take it");

  for (let i = 0; i < maxPolls; i++) {
    await wait(pollMs);
    const { status, statusDetails } = await call("reading the submission's status", `/submissions/${id}/status`);
    if (ENDED.has(status)) {
      const codes = [...new Set((statusDetails?.errors ?? []).map((e) => e.code).filter(printable))];
      summary(`Submission ${id} for ${version}: ${status}.`);
      throw new Error(`submission ${id} is ${status}${codes.length ? ` (${codes.join(", ")})` : ""}: Partner Center → Terno Mail says why. Fix the cause, delete the submission there, then run \`pnpm release:store v${version} --submit\``);
    }
    if (TAKEN.has(status)) {
      const next = status === "PendingPublication" ? "it waits for Publish now in Partner Center" : "Microsoft certifies it next (hours to a few days), then publishes it as the submission says";
      log(`✓ submission ${id} is ${status}: ${next}`);
      summary(`Submission ${id} for ${version}: ${status}. ${next[0].toUpperCase()}${next.slice(1)}.`);
      return { id, status };
    }
    if (!COMMITTING.has(status)) log(`· submission ${id} is ${printable(status) ? status : "in an unknown state"}; still following it`);
  }
  summary(`Submission ${id} for ${version}: still being committed when the run stopped following it.`);
  throw new Error(`submission ${id} was still being committed after ${Math.round((maxPolls * pollMs) / 60_000)} minutes: Partner Center → Terno Mail shows how it ends`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [version, dir] = process.argv.slice(2);
  try {
    if (!/^\d+\.\d+\.\d+$/.test(version ?? "") || !dir) throw new Error("usage: node store-submit.mjs <x.y.z> <dir with the two .msix>");
    const state = storeEnvState(process.env);
    if (state.skip) {
      console.log("::notice::The Microsoft Store upload isn't set up (STORE_TENANT_ID, STORE_CLIENT_ID, STORE_CLIENT_SECRET): upload the store-packages artifact in Partner Center by hand (RELEASING.md → Microsoft Store)");
      process.exit(0);
    }
    if (state.missing.length) throw new Error(`the "release" environment has no ${state.missing.join(", ")} (RELEASING.md → Microsoft Store)`);
    // the artifact is data: exactly the two packages, each checked inside before anything reaches Microsoft
    const files = readdirSync(dir, { withFileTypes: true });
    const strange = files.filter((f) => !f.isFile()).map((f) => f.name);
    if (strange.length) throw new Error(`the packages' folder holds more than files: ${strange.join(", ")}`);
    const packages = Object.fromEntries(files.map((f) => [f.name, readFileSync(join(dir, f.name))]));
    const identity = storeIdentity(JSON.parse(readFileSync(fileURLToPath(new URL("../store.json", import.meta.url)), "utf8")));
    const problems = packageProblems(version, packages, identity);
    if (problems.length) throw new Error(problems.join("\n✗ "));
    const summary = (line) => process.env.GITHUB_STEP_SUMMARY && appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
    await submitToStore({ version, packages, env: process.env, summary });
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}
