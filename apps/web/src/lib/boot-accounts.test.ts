// @vitest-environment jsdom
/**
 * Plan 549 (Codex review #2): desktop subscribes to `accounts` before `app.bootstrap` so a first-sync
 * completion or recovery arriving during bootstrap / `launchSettings` is not dropped.
 */
import type { Account } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listeners = new Map<string, Set<(payload: unknown) => void>>();
const emit = (event: string, payload: unknown) => {
  for (const fn of listeners.get(event) ?? []) fn(payload);
};

const stale: Account = {
  id: 1,
  kind: "gmail",
  email: "me@example.test",
  displayName: "Me",
  color: "brown",
  senderName: "Me",
  signatureNew: null,
  signatureReply: null,
  syncWindowDays: null,
  syncState: { status: "syncing", syncedSince: null, bodiesPending: 0, lastError: null, lastSyncAt: null },
};
const finished: Account = {
  ...stale,
  syncState: { ...stale.syncState, status: "idle", lastSyncAt: 1_700_000_000_000 },
};

let releaseFonts!: () => void;
const fontGate = new Promise<void>((r) => { releaseFonts = r; });

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("requestAnimationFrame", () => 0);

vi.mock("~/rpc/connection", () => ({
  connectBackend: vi.fn(async () => {}),
  client: {
    connectionVersion: 1,
    on: (event: string, fn: (payload: unknown) => void) => {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(fn);
      return () => { set.delete(fn); };
    },
    onAttach: () => () => {},
    onClose: () => () => {},
    call: vi.fn(async (method: string) => {
      if (method === "app.bootstrap") {
        return {
          accounts: [stale],
          categories: [],
          folders: [],
          counts: { inboxUnread: 0, inboxUnreadByAccount: {}, categoryTotal: {} },
          settings: { design: "luma", theme: "system", spaces: [], firstScreen: "inbox", density: "comfortable", previewLines: 1, layout: "split", syncWindowDays: 30 },
          owner: null,
          demo: false,
          devAi: null,
          plan: null,
          version: "t",
          host: { kind: "desktop", capabilities: { imap: true, agents: true, backgroundSync: false, network: "native" } },
          filters: [],
          signatures: [],
        };
      }
      if (method === "threads.list") return { items: [], nextCursor: null, inboxTop: { total: null, pinned: 0, reminders: 0 } };
      if (method === "drafts.list") return [];
      if (method === "reminders.list" || method === "pins.list" || method === "scheduled.list" || method === "forwards.list") return { items: [] };
      if (method === "followups.list") return { rows: [] };
      if (method === "forwards.syncState") return { accounts: [], rules: [], localOnly: false };
      if (method === "spaces.list") return { revision: 0, spaces: [] };
      return {};
    }),
  },
}));
vi.mock("~/lib/appearance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/appearance")>()),
  applyAppearance: vi.fn(),
  installAppearanceListeners: vi.fn(),
  launchSettings: vi.fn(async (s: unknown) => {
    await fontGate;
    return s;
  }),
}));
vi.mock("~/state/list", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/list")>()),
  refreshList: vi.fn(),
  reloadList: vi.fn(async () => {}),
}));
vi.mock("~/lib/notify", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/notify")>()),
  startAttention: vi.fn(),
}));
vi.mock("~/lib/default-mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/default-mail")>()),
  startDefaultMail: vi.fn(),
}));
vi.mock("~/lib/updates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/updates")>()),
  startUpdates: vi.fn(),
}));
vi.mock("~/state/diag", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/diag")>()),
  startDiag: vi.fn(),
}));

const { boot } = await import("./boot");
const { getApp } = await import("~/state/app");

describe("plan 549 (Codex review #2): desktop boot accounts subscription", () => {
  beforeEach(() => {
    listeners.clear();
  });

  it("keeps an accounts update that arrives during launchSettings instead of leaving stale syncing status", async () => {
    const booting = boot();
    await vi.waitFor(() => expect(listeners.get("accounts")?.size ?? 0).toBe(1));
    emit("accounts", [finished]);
    releaseFonts();
    await booting;
    expect(getApp().accounts[0]?.syncState).toMatchObject({ status: "idle", lastSyncAt: 1_700_000_000_000 });
    // Temporary early listener was replaced by the permanent listener (plus send-warning's own listener)
    expect(getApp().fatal).toBeNull();
  });
});
