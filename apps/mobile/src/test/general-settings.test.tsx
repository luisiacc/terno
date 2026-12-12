import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 423: Settings → General's Preview (`app/settings/general.tsx`; a test can't sit in `app`, where every file is a
 * route), rendered by hand as the elements it returns: its rows as stand-ins, the boot and its save given here.
 */
const h = vi.hoisted(() => ({
  boot: null as unknown,
  saved: [] as unknown[],
  ok: true,
  errors: [] as string[],
}));

vi.mock("react-native", () => ({ Linking: { openSettings: async () => {} }, Platform: { OS: "ios", Version: "18.0" }, ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s } }));
vi.mock("expo-router", () => ({ Stack: { Screen: "Screen" } }));
vi.mock("../host/lifecycle-native", () => ({ lifecycleNative: () => null }));
vi.mock("../lib/boot", () => ({
  useBoot: () => h.boot,
  useChangeSettings: () => async (patch: unknown) => (h.saved.push(patch), h.ok),
}));
vi.mock("../lib/settings", () => ({ languageName: () => "English", perAppLanguage: () => true }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: "mail" }) }));
vi.mock("../lib/notify-permission", () => ({ useNotifyPermission: () => ({ permission: "granted", request: async () => "granted" }) }));
vi.mock("../ui/grouped", () => ({ Row: "Row", Section: "Section" }));
vi.mock("../ui/kit", () => ({ Loading: "Loading" }));
vi.mock("../ui/snack-store", () => ({ snack: { error: (s: string) => h.errors.push(s) } }));

const { default: General } = await import("../app/settings/general");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const WORDS = [t("settings.appearance.preview.none"), t("settings.appearance.preview.one"), t("settings.appearance.preview.two")];

/** Preview's rows as the page draws them with the phone's setting at `lines` */
function previewRows(lines: 0 | 1 | 2) {
  // the desktop's own is never the phone's here, so a page reading it would tick the wrong row (Codex's code review, 2)
  h.boot = { settings: { phonePreviewLines: lines, previewLines: lines === 1 ? 2 : 1, undoSend: true, undoSendSeconds: 5, remoteImages: "ask", htmlMailAppearance: "auto", firstScreen: null, notifications: true, notificationPreview: true, dockBadge: true }, accounts: [], devAi: null };
  const section = [...elements(General())].find((e) => e.type === "Section" && e.props.title === t("settings.appearance.preview"))!;
  return [...elements(section.props.children as ReactNode)].filter((e) => e.type === "Row") as ReactElement<{ label: string; first: boolean; accessory: { kind: string; on: boolean }; onPress: () => void }>[];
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
