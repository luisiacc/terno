// @vitest-environment jsdom
/** Plan 313: an email link from another app (Terno the default email app) opens a new message with what it says. */
import { beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const compose = vi.hoisted(() => ({ composeLanding: vi.fn(), leaveNewDraft: vi.fn() }));
vi.mock("~/lib/compose", () => compose);
vi.mock("./compose", () => compose);
const snacks = vi.hoisted(() => ({ said: [] as { tone: string; message: string; description?: string }[] }));
vi.mock("./snack", () => ({
  snack: Object.assign((message: string, o?: { description?: string }) => snacks.said.push({ tone: "neutral", message, ...o }), {
    error: (message: string, o?: { description?: string }) => snacks.said.push({ tone: "error", message, ...o }),
  }),
}));
vi.mock("./drafts", async () => {
  const { create } = await import("zustand");
  const useDrafts = create(() => ({ drafts: {} as Record<string, Record<string, unknown>> }));
  return { useDrafts, materialize: (key: string) => useDrafts.getState().drafts[key], discardDraft: vi.fn(async () => undefined) };
});

const { openMailto } = await import("./write-to");
const { useDrafts, discardDraft } = await import("./drafts");
const { setApp } = await import("~/state/app");
const { t } = await import("@terno/i18n");

const EMPTY = { to: "", cc: "", bcc: "", subject: "", body: "" };
let made = 0;
/** composeLanding as it behaves: the prefill becomes a stored draft, and its key is where it landed */
function landing() {
  compose.composeLanding.mockImplementation(async (_mode: string, _thread: null, _attempt: number, prefill: (id: number) => Record<string, string>) => {
    const key = `k${++made}`;
    useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { key, toText: "", ccText: "", bccText: "", subject: "", bodyText: "", ...prefill(1) } as never } }));
    return { kind: "created", key };
  });
}
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  made = 0;
  snacks.said.length = 0;
  useDrafts.setState({ drafts: {} });
  setApp({ accounts: [{ id: 1 }] as never, dialog: null, compose: null });
  landing();
});

it("fills To, Cc, Bcc, the subject (as chosen) and the body, and closes a dialog for it", async () => {
  setApp({ dialog: "settings" });
  openMailto({ to: "ana@x.example, bo@x.example", cc: "cy@x.example", bcc: "dee@x.example", subject: "Hi", body: "One\nTwo" });
  await flush();
  const [mode, thread, , prefill] = compose.composeLanding.mock.calls[0]!;
  expect([mode, thread]).toEqual(["new", null]);
  expect(prefill(1)).toEqual({ toText: "ana@x.example, bo@x.example", ccText: "cy@x.example", bccText: "dee@x.example", subject: "Hi", subjectEdited: true, bodyText: "One\nTwo", bodyHtml: "<div>One</div><div>Two</div>" });
  expect((await import("~/state/app")).getApp().dialog).toBeNull();
});

it("a bare mailto: is an empty message; one main couldn't read says so and opens nothing", async () => {
  openMailto(EMPTY);
  await flush();
  expect(compose.composeLanding.mock.calls[0]![3](1)).toEqual({});
  openMailto(null);
  expect(compose.composeLanding).toHaveBeenCalledTimes(1);
  expect(snacks.said).toEqual([{ tone: "error", message: t("defaultMail.badLink"), description: t("defaultMail.badLinkHint") }]);
});

it("with no account it waits (said), the newest link only, and opens once one is connected", async () => {
  setApp({ accounts: [] });
  openMailto({ ...EMPTY, to: "first@x.example" });
  openMailto({ ...EMPTY, to: "second@x.example" });
  await flush();
  expect(compose.composeLanding).not.toHaveBeenCalled();
  expect(snacks.said[0]).toEqual({ tone: "neutral", message: t("compose.noAccount"), description: t("defaultMail.heldHint") });
  setApp({ accounts: [{ id: 1 }] as never });
  await flush();
  expect(compose.composeLanding).toHaveBeenCalledTimes(1);
  expect(compose.composeLanding.mock.calls[0]![3](1)).toEqual({ toText: "second@x.example" });
});

it("an account being added keeps its form: the link waits for the dialog to close", async () => {
  setApp({ dialog: "addAccount" });
  openMailto({ ...EMPTY, to: "a@x.example" });
  await flush();
  expect(compose.composeLanding).not.toHaveBeenCalled();
  setApp({ dialog: null });
  await flush();
  expect(compose.composeLanding).toHaveBeenCalledTimes(1);
});

it("the open message steps aside; a draft only an earlier link wrote is replaced, one the user touched is kept", async () => {
  openMailto({ ...EMPTY, to: "a@x.example" });
  await flush();
  setApp({ compose: { key: "k1", seq: 1 } as never });
  openMailto({ ...EMPTY, to: "b@x.example" });
  await flush();
  expect(compose.leaveNewDraft).toHaveBeenCalledTimes(1);
  expect(discardDraft).toHaveBeenCalledWith("k1");
  // the second one gets a word typed into it: the third link leaves it be
  useDrafts.setState((s) => ({ drafts: { ...s.drafts, k2: { ...s.drafts.k2!, bodyText: "Thanks!" } } }));
  openMailto({ ...EMPTY, to: "c@x.example" });
  await flush();
  expect(discardDraft).toHaveBeenCalledTimes(1);
  expect(compose.composeLanding).toHaveBeenCalledTimes(3);
});
