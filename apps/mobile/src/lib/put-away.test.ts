import type { RpcLike } from "@terno/client/rpc";
import type { Account } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../ui/menu-store", () => ({ menuSheet: { clear: () => {} } }));
vi.mock("../ui/snack-store", () => ({ snack: { clear: () => {} } }));
vi.mock("./attachment-open", () => ({ clearOpenedAttachments: () => {} }));
vi.mock("./remote-consent", () => ({ clearRemoteConsent: () => {} }));
vi.mock("./held-send", () => ({ heldSend: { current: () => null } }));
const writing = { saved: true, stuck: null as "snippets" | "signatures" | null };
vi.mock("./writing", () => ({ putAwayWriting: async () => writing.saved, stuckWriting: () => writing.stuck }));

const { composer } = await import("./composer");
const { putAwayForSwitch } = await import("./put-away");

beforeAll(() => setLocale("en", en));

describe("another mailbox waits for Write with AI (plan 380 §5, Neon's review 3)", () => {
  it("says so while it writes, and puts the draft away, its AI session let go, once it's stopped", async () => {
    const calls: string[] = [];
    const rpc = { call: vi.fn(async (m: string) => (calls.push(m), m === "ai.compose" ? new Promise(() => {}) : m === "drafts.save" ? { id: 1, generation: "g", revision: 1 } : {})), on: () => () => {} } as unknown as RpcLike;
    await composer.open(rpc, { kind: "new" }, [{ id: 1, email: "me@acme.studio" }] as Account[]);
    const open = composer.current()!;
    open.session.edit({ bodyText: "notes" });
    open.write.write({ op: { kind: "oneTap" } }, { offered: true, signature: null });
    expect(await putAwayForSwitch()).toBe(en["mobile.mailbox.writingFirst"]);
    expect(composer.current()).toBe(open);
    open.write.stop();
    expect(await putAwayForSwitch()).toBeNull();
    expect(composer.current()).toBeNull();
    expect(calls).toContain("ai.composeEnd");
  });
});

describe("another mailbox waits for a snippet or signature (plan 382)", () => {
  it("says it's still saving, or that one couldn't be saved (the switch then asks: fix or discard; Astra's review, 6)", async () => {
    writing.saved = false;
    expect(await putAwayForSwitch()).toBe(en["mobile.mailbox.listsFirst"]);
    writing.stuck = "snippets";
    expect(await putAwayForSwitch()).toBe(en["mobile.mailbox.listsUnsaved"]);
    writing.saved = true;
    writing.stuck = null;
    expect(await putAwayForSwitch()).toBeNull();
  });
});
