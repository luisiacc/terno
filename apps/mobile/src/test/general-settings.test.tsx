import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plans 423, 427, 445: Settings → General's Preview, List and website icons (`app/settings/general.tsx`; a test can't sit in `app`, where every file is a
 * route), rendered by hand as the elements it returns: its rows as stand-ins, the boot and its save given here.
 */
const h = vi.hoisted(() => ({
  boot: null as unknown,
  saved: [] as unknown[],
  ok: true,
  errors: [] as string[],
  shown: [] as string[],
  calls: [] as string[],
  siteIcons: true,
}));

vi.mock("react-native", () => ({ Linking: { openSettings: async () => {} }, Platform: { OS: "ios", Version: "18.0" }, ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s }, View: "View" }));
// the live preview's sample rows are worked out once (useMemo); here, a render is a call
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useMemo: <T,>(f: () => T) => f() }));
vi.mock("../ui/thread-row", () => ({ ThreadRowStill: "ThreadRowStill" }));
vi.mock("expo-router", () => ({ Stack: { Screen: "Screen" } }));
vi.mock("../host/lifecycle-native", () => ({ lifecycleNative: () => null }));
vi.mock("../client-context", () => ({ useClient: () => ({ call: async (method: string) => (h.calls.push(method), { ok: true }) }) }));
vi.mock("../lib/boot", () => ({
  useBoot: () => h.boot,
  useChangeSettings: () => async (patch: unknown) => (h.saved.push(patch), h.ok),
}));
vi.mock("../lib/settings", () => ({ languageName: () => "English", perAppLanguage: () => true }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: "mail" }) }));
vi.mock("../lib/notify-permission", () => ({ useNotifyPermission: () => ({ permission: "granted", request: async () => "granted" }) }));
vi.mock("../ui/grouped", () => ({ Row: "Row", Section: "Section" }));
vi.mock("../ui/kit", () => ({ Loading: "Loading" }));
vi.mock("../ui/snack-store", () => ({ snack: { error: (s: string) => h.errors.push(s), show: (s: string) => h.shown.push(s) } }));

const { default: General } = await import("../app/settings/general");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const WORDS = [t("settings.appearance.preview.none"), t("settings.appearance.preview.one"), t("settings.appearance.preview.two")];

/** Preview's rows as the page draws them with the phone's setting at `lines` (and its sender line at `sender`) */
function previewRows(lines: 0 | 1 | 2, sender: "above" | "below" = "above") {
  page(lines, sender);
  const section = [...elements(General())].find((e) => e.type === "Section" && e.props.title === t("settings.appearance.preview"))!;
  return [...elements(section.props.children as ReactNode)].filter((e) => e.type === "Row") as ReactElement<{ label: string; first: boolean; accessory: { kind: string; on: boolean }; onPress: () => void }>[];
}

function page(lines: 0 | 1 | 2, sender: "above" | "below") {
  // the desktop's own is never the phone's here, so a page reading it would tick the wrong row (Codex's code review, 2)
  h.boot = { settings: { phoneSenderLine: sender, phonePreviewLines: lines, previewLines: lines === 1 ? 2 : 1, undoSend: true, undoSendSeconds: 5, remoteImages: "ask", htmlMailAppearance: "auto", firstScreen: null, notifications: true, notificationPreview: true, dockBadge: true, senderIcons: true }, accounts: [], devAi: null, host: { kind: "mobile", capabilities: { siteIcons: h.siteIcons } } };
}

/** Sender's two rows, and the live preview's rows as drawn, with the phone's settings at `sender` and `lines` */
function listSection(sender: "above" | "below", lines: 0 | 1 | 2 = 2) {
  page(lines, sender);
  const tree = [...elements(General())];
  const rows = [...elements(tree.find((e) => e.type === "Section" && e.props.title === t("mobile.settings.sender"))!.props.children as ReactNode)].filter((e) => e.type === "Row") as ReactElement<{ label: string; first: boolean; accessory: { kind: string; on: boolean }; onPress: () => void }>[];
  const list = tree.find((e) => e.type === "Section" && e.props.title === t("mobile.settings.list"))!;
  const preview = [...elements(list.props.children as ReactNode)].find((e) => typeof e.type === "function")!;
  const drawn = [...elements((preview.type as (p: object) => ReactNode)(preview.props))].filter((e) => e.type === "ThreadRowStill") as ReactElement<{ thread: { unread: boolean }; preview: number; sender: string }>[];
  return { rows, drawn };
}

beforeEach(() => {
  h.saved.length = 0;
  h.errors.length = 0;
  h.ok = true;
});

describe("Settings → General → Preview (plan 423)", () => {
  it("offers None, 1 line and 2 lines in the desktop's words, the phone's own choice ticked", () => {
    const rows = previewRows(1);
    expect(rows.map((r) => r.props.label)).toEqual(WORDS);
    expect(rows.map((r) => r.props.accessory.on)).toEqual([false, true, false]);
    expect(previewRows(0).map((r) => r.props.accessory.on)).toEqual([true, false, false]);
    expect(rows.map((r) => r.props.first)).toEqual([true, false, false]);
  });

  it("a press saves the phone's setting, never the desktop's", () => {
    previewRows(2)[0]!.props.onPress();
    expect(h.saved).toEqual([{ phonePreviewLines: 0 }]);
  });

  it("a save that fails says so", async () => {
    h.ok = false;
    previewRows(2)[1]!.props.onPress();
    await vi.waitFor(() => expect(h.errors).toEqual([t("mobile.settings.saveFailed")]));
  });
});

describe("Settings → General → List (plan 427)", () => {
  it("offers the sender on top or at the bottom, the phone's choice ticked", () => {
    const { rows } = listSection("below");
    expect(rows.map((r) => r.props.label)).toEqual([t("mobile.settings.sender.above"), t("mobile.settings.sender.below")]);
    expect(rows.map((r) => r.props.accessory.on)).toEqual([false, true]);
    expect(listSection("above").rows.map((r) => r.props.accessory.on)).toEqual([true, false]);
  });

  it("a press saves the sender's place", () => {
    listSection("above").rows[1]!.props.onPress();
    expect(h.saved).toEqual([{ phoneSenderLine: "below" }]);
  });

  it("draws an unread row and a read one with the choices as they stand, so a change shows at once", () => {
    const { drawn } = listSection("below", 1);
    expect(drawn.map((r) => r.props.thread.unread)).toEqual([true, false]);
    expect(drawn.map((r) => [r.props.sender, r.props.preview])).toEqual([["below", 1], ["below", 1]]);
    expect(listSection("above", 0).drawn.map((r) => [r.props.sender, r.props.preview])).toEqual([["above", 0], ["above", 0]]);
  });
});

describe("Settings → General → Website icons (plan 445)", () => {
  const section = () => [...elements(General())].find((e) => e.type === "Section" && e.props.note === t("settings.appearance.siteIcons.hint"));
  const rows = () => [...elements(section()!.props.children as ReactNode)].filter((e) => e.type === "Row") as ReactElement<{ label: string; accessory?: { kind: string; on: boolean; onChange: (on: boolean) => void }; onPress?: () => void }>[];
  beforeEach(() => {
    h.siteIcons = true;
    h.calls.length = 0;
    h.shown.length = 0;
  });

  it("the switch shows the phone's setting and saves it", () => {
    page(2, "above");
    const [toggle, forget] = rows();
    expect(toggle!.props.label).toBe(t("settings.appearance.siteIcons"));
    expect(toggle!.props.accessory).toMatchObject({ kind: "switch", on: true });
    toggle!.props.accessory!.onChange(false);
    expect(h.saved.at(-1)).toEqual({ senderIcons: false });
    expect(forget!.props.label).toBe(t("settings.appearance.forgetIcons"));
  });

  it("forgets the saved icons, and says so", async () => {
    page(2, "above");
    rows()[1]!.props.onPress!();
    await vi.waitFor(() => expect(h.shown).toEqual([t("settings.appearance.forgetIcons.done")]));
    expect(h.calls).toEqual(["icons.forget"]);
  });

  it("isn't there where the build can't fetch icons", () => {
    h.siteIcons = false;
    page(2, "above");
    expect(section()).toBeUndefined();
  });
});
