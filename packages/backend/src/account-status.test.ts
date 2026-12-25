import { expect, it } from "vitest";
import { AccountStatus, LAST_SYNC_PERSIST_MS } from "./account-status";

const initial = { status: "idle" as const, syncedSince: null, bodiesPending: 0, lastError: null, lastSyncAt: null };
it("only verified current recovery clears sign-in; run completion and masked policy Retry cannot", async () => {
  let generation = 1, live = true;
  const status = new AccountStatus({ initial, generation: () => generation, write: async () => {}, changed() {} });
  const authority = { generation, live: () => live }, run = status.begin(authority);
  await status.refuse(authority, { message: "Sign in" });
  await status.forbid(authority, status.policyRevision, { message: "Enable Gmail" });
  await run.end({ status: "idle", authRequired: false, lastError: null });
  expect(status.project()).toMatchObject({ status: "error", authRequired: true, lastError: "Sign in" });
  expect(status.recoverPolicy()).toBe(false);
  expect(status.policyPaused).toBe(true);
  generation++;
  await status.verified(authority);
  expect(status.signInRequired).toBe(true);
  await status.verified({ generation, live: () => live });
  expect(status.project()).toMatchObject({ status: "idle", authRequired: false, lastError: null });
  live = false;
  await status.refuse({ generation, live: () => live }, { message: "Old refusal" });
  expect(status.signInRequired).toBe(false);
});

it("an admitted old write finishes before the new generation's status and cannot change the current projection", async () => {
  let generation = 1, release!: () => void, entered = false;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const writes: string[] = [];
  const status = new AccountStatus({ initial, generation: () => generation, changed() {}, write: async (state) => {
    if (!entered) { entered = true; await gate; }
    writes.push(state.status);
  } });
  const running = status.begin({ generation, live: () => true }).update({ status: "syncing" });
  await Promise.resolve();
  generation++;
  const refused = status.refuse({ generation, live: () => true }, { message: "Sign in" });
  expect(status.project()).toMatchObject({ status: "error", lastError: "Sign in" });
  release(); await Promise.all([running, refused]);
  expect(writes).toEqual(["syncing", "error"]);
});

it("an admitted persistence failure remains observable to callers and the drain", async () => {
  const failure = new Error("Synthetic storage failure");
  const status = new AccountStatus({ initial, generation: () => 1, changed() {}, write: async () => { throw failure; } });
  const refused = status.refuse({ generation: 1, live: () => true }, { message: "Sign in" });
  const drained = status.flush();
  await expect(refused).rejects.toBe(failure);
  await expect(drained).rejects.toBe(failure);
});

it("a verified recovery proof cannot clear a refusal published after verification began", async () => {
  const status = new AccountStatus({ initial, generation: () => 1, changed() {}, write: async () => {} });
  const authority = { generation: 1, live: () => true };
  await status.refuse(authority, { message: "First refusal" });
  const complete = status.recoveryProof(authority);
  await status.refuse(authority, { message: "New refusal" });
  await complete();
  expect(status.project()).toMatchObject({ status: "error", authRequired: true, lastError: "New refusal" });
  await status.recoveryProof(authority)();
  expect(status.project()).toMatchObject({ status: "idle", authRequired: false });
});

it("completed runs cannot publish delayed progress and lower constraints survive verified sign-in", async () => {
  let blocked = true;
  const status = new AccountStatus({ initial, generation: () => 1, changed() {}, write: async () => {} });
  const authority = { generation: 1, live: () => true }, run = status.begin(authority);
  await status.constrain(authority, { message: "Paused" }, () => blocked);
  await status.refuse(authority, { message: "Sign in" });
  await status.verified(authority);
  expect(status.project()).toMatchObject({ status: "error", lastError: "Paused" });
  blocked = false;
  const next = status.begin(authority);
  await next.end({ status: "idle", lastError: null });
  await run.update({ status: "syncing", bodiesPending: 100 });
  expect(status.project()).toMatchObject({ status: "idle", bodiesPending: 0 });
});

it.each(["send first", "incoming first"])("R1 incoming recovery retains the unverified SMTP refusal: %s", async (order) => {
  const status = new AccountStatus({ initial, generation: () => 1, changed() {}, write: async () => {} });
  const authority = { generation: 1, live: () => true };
  if (order === "send first") await status.refuse(authority, { message: "SMTP refused" }, "send");
  await status.refuse(authority, { message: "IMAP refused" }, null, "incoming");
  if (order === "incoming first") await status.refuse(authority, { message: "SMTP refused" }, "send");
  await status.recoveryProof(authority, "incoming")();
  expect(status.project()).toMatchObject({ authRequired: true, authScope: "send", lastError: "SMTP refused" });
  expect(status.signInRequired).toBe(false);
  expect(status.holds("send")).toBe(true);
  expect(status.holds("archive")).toBe(false);
  await status.verified(authority);
  expect(status.holds("send")).toBe(false);
});

it("R1 successful incoming sync advances its timestamp while SMTP remains held", async () => {
  const status = new AccountStatus({ initial, generation: () => 1, changed() {}, write: async () => {} });
  const authority = { generation: 1, live: () => true };
  await status.refuse(authority, { message: "SMTP refused" }, "send");
  await status.begin(authority).end({ status: "idle", lastSyncAt: 1234 });
  expect(status.project()).toMatchObject({ lastSyncAt: 1234, authRequired: true, authScope: "send" });
});

it("a fact arriving as the persistence promise completes is also durably drained", async () => {
  const writes: string[] = [];
  const authority = { generation: 1, live: () => true };
  const status = new AccountStatus({ initial, generation: () => 1, changed() {}, write: async (state) => {
    writes.push(state.status);
    if (writes.length === 1) queueMicrotask(() => queueMicrotask(() => { void status.refuse(authority, { message: "Sign in" }); }));
  } });
  await status.begin(authority).update({ status: "syncing" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  await status.flush();
  expect(status.project()).toMatchObject({ status: "error" });
  expect(writes).toEqual(["syncing", "error"]);
});

it("plan 264 (Codex review): a keychain refusal never hides the server's, and its local recovery lifts only itself", async () => {
  const status = new AccountStatus({ initial, generation: () => 1, write: async () => {}, changed() {} });
  const authority = { generation: 1, live: () => true };
  await status.refuse(authority, { message: "Revoked", i18n: { key: "errors.gmail.revoked" } });
  // plan 293: told apart by its flag (every secret failure has the same message)
  const keychain = { message: "Keychain", i18n: { key: "errors.secret.unavailable" }, secretFailure: "keychain" as const };
  await status.refuse(authority, keychain);
  expect(status.refusalKey).toBe("errors.gmail.revoked");
  await status.localRecoveryProof(authority)();
  expect(status.signInRequired).toBe(true);
  // the keychain's own refusal lifts, and a policy pause beside it stays
  const local = new AccountStatus({ initial, generation: () => 1, write: async () => {}, changed() {} });
  await local.forbid(authority, local.policyRevision, { message: "Enable Gmail" });
  await local.refuse(authority, keychain);
  await local.localRecoveryProof(authority)();
  expect(local.signInRequired).toBe(false);
  expect(local.policyPaused).toBe(true);
});

it("plan 293: the flag outlives a restart, and a legacy secret (same message) is never rechecked locally", async () => {
  const authority = { generation: 1, live: () => true };
  let saved: import("@terno/core").AccountSyncState = initial;
  const first = new AccountStatus({ initial, generation: () => 1, write: async (s) => { saved = s; }, changed() {} });
  await first.refuse(authority, { message: "M", i18n: { key: "errors.secret.unavailable" }, secretFailure: "keychain" });
  await first.flush();
  expect(saved).toMatchObject({ lastErrorI18n: { key: "errors.secret.unavailable" }, lastErrorSecret: "keychain" });
  const again = new AccountStatus({ initial: saved, generation: () => 1, write: async () => {}, changed() {} });
  expect(again.keychainRefused).toBe(true);
  await again.localRecoveryProof(authority)();
  expect(again.signInRequired).toBe(false);
  const legacy = new AccountStatus({ initial, generation: () => 1, write: async () => {}, changed() {} });
  await legacy.refuse(authority, { message: "M", i18n: { key: "errors.secret.unavailable" }, secretFailure: "legacy" });
  expect(legacy.keychainRefused).toBe(false);
  await legacy.localRecoveryProof(authority)();
  expect(legacy.signInRequired).toBe(true);
  // a sign-in clears it, and the flag with it
  await legacy.verified(authority);
  expect(legacy.project().lastErrorSecret).toBeNull();
});

it("plan 293 (Codex review #1): a refusal saved by 0.1.11 under its old per-cause key reads as the one message, its cause kept", () => {
  const old = (key: string) => new AccountStatus({ initial: { ...initial, status: "error", authRequired: true, authScope: null, lastError: "old words", lastErrorI18n: { key } }, generation: () => 1, write: async () => {}, changed() {} });
  const keychain = old("errors.secret.keychain.googleSession");
  expect(keychain.keychainRefused).toBe(true);
  expect(keychain.project()).toMatchObject({ lastError: "Terno couldn’t open a saved sign-in or key. Sign in or enter it again.", lastErrorI18n: { key: "errors.secret.unavailable" }, lastErrorSecret: "keychain" });
  const legacy = old("errors.secret.legacy.password");
  expect(legacy.keychainRefused).toBe(false);
  expect(legacy.project()).toMatchObject({ lastErrorI18n: { key: "errors.secret.unavailable" }, lastErrorSecret: "legacy" });
  // anything else is left as it was
  expect(old("errors.gmail.revoked").project()).toMatchObject({ lastError: "old words", lastErrorI18n: { key: "errors.gmail.revoked" } });
});

it("plan 451: a start reads what the last run stored of the connection as offline, with no retry time this run lacks", () => {
  const at = (connection: { state: "offline" | "reconnecting"; retryAt: number | null }) =>
    new AccountStatus({ initial: { ...initial, status: "syncing", connection }, generation: () => 1, write: async () => {}, changed() {} }).project();
  // a retry that was running (a spinner with nothing behind it) and a retry time no timer in this run owns ("Reconnecting…" once past)
  expect(at({ state: "reconnecting", retryAt: null })).toMatchObject({ status: "idle", connection: { state: "offline", retryAt: null } });
  expect(at({ state: "offline", retryAt: Date.now() - 86_400_000 })).toMatchObject({ connection: { state: "offline", retryAt: null } });
});

it("plan 549: routine lastSyncAt advances stay in memory without publishing, write at most every persist window, and flush on demand", async () => {
  let now = 1_000_000;
  let changes = 0;
  const writes: (number | null)[] = [];
  const authority = { generation: 1, live: () => true };
  const status = new AccountStatus({
    initial,
    generation: () => 1,
    now: () => now,
    write: async (state) => { writes.push(state.lastSyncAt); },
    changed: () => { changes++; },
  });

  // first sync (null -> timestamp): writes and publishes immediately
  await status.begin(authority).end({ status: "idle", lastSyncAt: now, lastError: null, lastErrorI18n: null, connection: null });
  expect(writes).toEqual([1_000_000]);
  expect(changes).toBe(1);
  expect(status.project().lastSyncAt).toBe(1_000_000);

  // routine idle pass 40 s later: updates in memory, 0 writes, 0 publishes
  now += 40_000;
  await status.begin(authority).end({ status: "idle", lastSyncAt: now, lastError: null, lastErrorI18n: null, connection: null });
  expect(status.project().lastSyncAt).toBe(1_040_000);
  expect(writes).toEqual([1_000_000]);
  expect(changes).toBe(1);

  // flush writes the deferred lastSyncAt without publishing
  await status.flush();
  expect(writes).toEqual([1_000_000, 1_040_000]);
  expect(changes).toBe(1);

  // another idle pass within the persist window: deferred again
  now += 40_000;
  await status.begin(authority).end({ status: "idle", lastSyncAt: now, lastError: null, lastErrorI18n: null, connection: null });
  expect(status.project().lastSyncAt).toBe(1_080_000);
  expect(writes).toEqual([1_000_000, 1_040_000]);
  expect(changes).toBe(1);

  // once the persist window elapses, the next advance writes without publishing
  now = 1_040_000 + LAST_SYNC_PERSIST_MS;
  await status.begin(authority).end({ status: "idle", lastSyncAt: now, lastError: null, lastErrorI18n: null, connection: null });
  expect(writes).toEqual([1_000_000, 1_040_000, 1_040_000 + LAST_SYNC_PERSIST_MS]);
  expect(changes).toBe(1);

  // an error and its recovery both write and publish immediately
  now += 40_000;
  await status.begin(authority).end({ status: "error", lastError: "Temporary error", lastErrorI18n: null, connection: null });
  expect(changes).toBe(2);
  expect(writes).toHaveLength(4);
  now += 40_000;
  await status.begin(authority).end({ status: "idle", lastSyncAt: now, lastError: null, lastErrorI18n: null, connection: null });
  expect(changes).toBe(3);
  expect(writes.at(-1)).toBe(now);
});

it("plan 549 (Codex review #1, #3, #8): failed visible writes retry immediately, recoverPolicy marks visibleStale, and unchanged bodiesPending never consumes the persist window", async () => {
  let now = 1_000_000;
  let failWrite = false;
  const writes: import("@terno/core").AccountSyncState[] = [];
  const authority = { generation: 1, live: () => true };
  const status = new AccountStatus({
    initial: { ...initial, lastSyncAt: now },
    generation: () => 1,
    now: () => now,
    write: async (state) => {
      if (failWrite) throw new Error("disk full");
      writes.push({ ...state });
    },
    changed() {},
  });

  // #1: first refuse fails to persist; an identical refuse within 5 min must retry persistence
  failWrite = true;
  await expect(status.refuse(authority, { message: "Sign in" })).rejects.toThrow("disk full");
  expect(writes).toHaveLength(0);
  failWrite = false;
  now += 10_000;
  await status.refuse(authority, { message: "Sign in" });
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ status: "error", authRequired: true, lastError: "Sign in" });
  await status.verified(authority);

  // #3: forbid overlays an idle account; recoverPolicy clears the overlay without publishing -> visibleStale is true
  await status.forbid(authority, status.policyRevision, { message: "Enable Gmail" });
  expect(status.visibleStale).toBe(false);
  expect(status.recoverPolicy()).toBe(true);
  expect(status.project().status).toBe("idle");
  expect(status.visibleStale).toBe(true);
  await status.begin(authority).end({ status: "idle", lastSyncAt: now, lastError: null, lastErrorI18n: null, connection: null });
  expect(status.visibleStale).toBe(false);

  // #8: deferred lastSyncAt at +40 s; at +5 min an unchanged bodiesPending:0 update must NOT write the stale +40 s timestamp
  writes.length = 0;
  const baselineSaved = now;
  now += 40_000;
  const staleTs = now;
  await status.begin(authority).end({ status: "idle", lastSyncAt: staleTs, lastError: null, lastErrorI18n: null, connection: null });
  expect(writes).toHaveLength(0);

  now = baselineSaved + LAST_SYNC_PERSIST_MS + 1000;
  const run = status.begin(authority);
  await run.update({ bodiesPending: 0 });
  expect(writes).toHaveLength(0);
  await run.end({ status: "idle", lastSyncAt: now, lastError: null, lastErrorI18n: null, connection: null });
  expect(writes).toHaveLength(1);
  expect(writes[0]!.lastSyncAt).toBe(now);
});
