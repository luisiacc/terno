import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plans 423, 427, 445, 454: Settings → Appearance's List (cards), Sender, Preview and website icons
 * (`app/settings/appearance.tsx`, moved there from General; a test can't sit in `app`, where every file is a route),
 * rendered by hand as the elements it returns: its rows as stand-ins, the boot and its save given here.
 */
const h = vi.hoisted(() => ({
  boot: null as unknown,
  saved: [] as unknown[],
  ok: true,
  errors: [] as string[],
  shown: [] as string[],
  calls: [] as string[],
  siteIcons: true,
  paired: true,
  pushEligible: true,
}));

vi.mock("react-native", () => ({ Linking: { openSettings: async () => {} }, Platform: { OS: "ios", Version: "18.0" }, ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s }, View: "View" }));
vi.mock("../theme", () => ({ usePalette: () => ({ bg: "bg", canvas: "canvas" }) }));
vi.mock("../ui/list-look", () => ({ listGround: (p: { bg: string; canvas: string }, cards: boolean) => (cards ? p.canvas : p.bg) }));
// the live preview's sample rows are worked out once (useMemo); here, a render is a call
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useMemo: <T,>(f: () => T) => f() }));
vi.mock("../ui/thread-row", () => ({ ThreadRowStill: "ThreadRowStill" }));
vi.mock("expo-router", () => ({ Stack: { Screen: "Screen" } }));
vi.mock("../host/lifecycle-native", () => ({ lifecycleNative: () => ({ registerPhone: () => {} }) }));
vi.mock("../host/phone-notices", () => ({ phoneNotices: {} }));
vi.mock("../client-context", () => ({ useClient: () => ({ call: async (method: string) => (h.calls.push(method), { ok: true }) }) }));
vi.mock("../lib/boot", () => ({
  useBoot: () => h.boot,
  useChangeSettings: () => async (patch: unknown) => (h.saved.push(patch), h.ok),
}));
vi.mock("../lib/settings", () => ({ languageName: () => "English", perAppLanguage: () => true }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: "mail" }) }));
vi.mock("../lib/pro", () => ({ useDevicesState: () => ({ state: { status: h.paired ? "paired" : "unavailable", switches: { syncSettings: true }, pushEligible: h.pushEligible } }) }));
vi.mock("../lib/notify-permission", () => ({ useNotifyPermission: () => ({ permission: "granted", request: async () => "granted" }) }));
vi.mock("../ui/notify-details", () => ({ NotifyDetails: "NotifyDetails" }));
vi.mock("../ui/grouped", () => ({ Row: "Row", Section: "Section" }));
vi.mock("../ui/kit", () => ({ Loading: "Loading" }));
vi.mock("../ui/snack-store", () => ({ snack: { error: (s: string) => h.errors.push(s), show: (s: string) => h.shown.push(s) } }));

const { default: Appearance } = await import("../app/settings/appearance");
const { default: General } = await import("../app/settings/general");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

it("keeps mail push separate from visible notifications and shows provider disclosure", () => {
  page(2, "above");
  const section = [...elements(General())].find((e) => typeof e.type === "function" && "permission" in e.props)!;
  const body = [...elements((section.type as (p: object) => ReactNode)(section.props))];
  expect(body.some((r) => r.props.note === t("mobile.settings.mailPush.hint"))).toBe(true);
  const row = body.find((e) => e.props.label === t("mobile.settings.mailPush"))!;
  const toggle = row.props.accessory as { on: boolean; onChange(value: boolean): void };
  expect(toggle.on).toBe(false);
  toggle.onChange(true);
  expect(h.saved.pop()).toEqual({ phoneMailPush: true });
  h.pushEligible = false;
  const alone = [...elements((section.type as (p: object) => ReactNode)(section.props))].find((e) => e.props.label === t("mobile.settings.mailPush"))!;
  expect(alone.props.accessory).toMatchObject({ disabled: true });
  // plan 540: with Pro and no other device it's there to turn on
  h.pushEligible = true;
  h.paired = false;
  const open = [...elements((section.type as (p: object) => ReactNode)(section.props))].find((e) => e.props.label === t("mobile.settings.mailPush"))!;
  expect(open.props.accessory).toMatchObject({ disabled: false });
  h.paired = true;
});

it("plan 540 stage 3: says a synced Mac may tell this iPhone, only where the person's devices are set up", () => {
  page(2, "above");
  const section = [...elements(General())].find((e) => typeof e.type === "function" && "permission" in e.props)!;
  const note = () => [...elements((section.type as (p: object) => ReactNode)(section.props))].find((e) => e.props.title === t("settings.general.notifications"))!.props.note as string;
  expect(note()).toContain(t("mobile.settings.notify.synced"));
  h.paired = false;
  expect(note()).not.toContain(t("mobile.settings.notify.synced"));
  h.paired = true;
});

const WORDS = [t("settings.appearance.preview.none"), t("settings.appearance.preview.one"), t("settings.appearance.preview.two")];

/** Preview's rows as the page draws them with the phone's setting at `lines` (and its sender line at `sender`) */
function previewRows(lines: 0 | 1 | 2, sender: "above" | "below" = "above") {
  page(lines, sender);
  const section = [...elements(Appearance())].find((e) => e.type === "Section" && e.props.title === t("settings.appearance.preview"))!;
  return [...elements(section.props.children as ReactNode)].filter((e) => e.type === "Row") as ReactElement<{ label: string; first: boolean; accessory: { kind: string; on: boolean }; onPress: () => void }>[];
}

function page(lines: 0 | 1 | 2, sender: "above" | "below", cards = false, html: "auto" | "paper" = "auto") {
  // the desktop's own is never the phone's here, so a page reading it would tick the wrong row (Codex's code review, 2)
  h.boot = { settings: { phoneSenderLine: sender, phonePreviewLines: lines, phoneListCards: cards, previewLines: lines === 1 ? 2 : 1, undoSend: true, undoSendSeconds: 5, remoteImages: "ask", htmlMailAppearance: html, firstScreen: null, notifications: true, notificationPreview: true, phoneMailPush: false, dockBadge: true, calendarEnabled: false, senderIcons: true }, accounts: [], devAi: null, host: { kind: "mobile", capabilities: { siteIcons: h.siteIcons } } };
}

/** Sender's two rows, and the live preview's rows as drawn, with the phone's settings at `sender` and `lines` */
function listSection(sender: "above" | "below", lines: 0 | 1 | 2 = 2, cards = false) {
  page(lines, sender, cards);
  const tree = [...elements(Appearance())];
  const rows = [...elements(tree.find((e) => e.type === "Section" && e.props.title === t("mobile.settings.sender"))!.props.children as ReactNode)].filter((e) => e.type === "Row") as ReactElement<{ label: string; first: boolean; accessory: { kind: string; on: boolean }; onPress: () => void }>[];
  const list = tree.find((e) => e.type === "Section" && e.props.title === t("mobile.settings.list"))!;
  const preview = [...elements(list.props.children as ReactNode)].find((e) => typeof e.type === "function")!;
  const picture = (preview.type as (p: object) => ReactNode)(preview.props);
  const drawn = [...elements(picture)].filter((e) => e.type === "ThreadRowStill") as ReactElement<{ thread: { unread: boolean }; preview: number; sender: string; card: boolean }>[];
  const cardsRow = [...elements(list.props.children as ReactNode)].find((e) => e.type === "Row") as ReactElement<{ label: string; first: boolean; accessory: { kind: string; on: boolean; onChange: (on: boolean) => void } }>;
  return { rows, drawn, picture: picture as ReactElement<{ style?: unknown }>, cardsRow };
}

beforeEach(() => {
  h.saved.length = 0;
  h.errors.length = 0;
  h.ok = true;
});

describe("Settings → Appearance → Preview (plan 423)", () => {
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

describe("Settings → Appearance → List (plan 427)", () => {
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

describe("Settings → Appearance → List's cards (plan 454)", () => {
  it("a switch under the picture, off by the phone's setting, saves the phone's own", () => {
    const { cardsRow } = listSection("above");
    expect(cardsRow.props).toMatchObject({ label: t("mobile.settings.cards"), first: false, accessory: { kind: "switch", on: false } });
    expect(listSection("above", 2, true).cardsRow.props.accessory.on).toBe(true);
    cardsRow.props.accessory.onChange(true);
    expect(h.saved).toEqual([{ phoneListCards: true }]);
  });

  it("the picture's rows are cards on the canvas when cards are on, rows on nothing of their own when off", () => {
    const on = listSection("below", 1, true);
    expect(on.drawn.map((r) => [r.props.card, r.props.sender, r.props.preview])).toEqual([[true, "below", 1], [true, "below", 1]]);
    expect(on.picture.props.style).toContainEqual({ backgroundColor: "canvas" });
    const off = listSection("above");
    expect(off.drawn.map((r) => r.props.card)).toEqual([false, false]);
    expect(off.picture.props.style).toBeUndefined();
  });
});

describe("Settings → Appearance → HTML mail in dark (moved from General, plan 454)", () => {
  const rows = () => [...elements([...elements(Appearance())].find((e) => e.type === "Section" && e.props.title === t("settings.appearance.htmlMail"))!.props.children as ReactNode)].filter((e) => e.type === "Row") as ReactElement<{ label: string; accessory: { on: boolean }; onPress: () => void }>[];
  it("Match theme or Always paper, the setting ticked, a press saving it", () => {
    page(2, "above");
    expect(rows().map((r) => [r.props.label, r.props.accessory.on])).toEqual([[t("settings.appearance.htmlMail.auto"), true], [t("settings.appearance.htmlMail.paper"), false]]);
    rows()[1]!.props.onPress();
    expect(h.saved).toEqual([{ htmlMailAppearance: "paper" }]);
    // Paper chosen: its row ticked, Auto's not, and a press on Auto saves it (Codex's code review, 7)
    page(2, "above", false, "paper");
    expect(rows().map((r) => r.props.accessory.on)).toEqual([false, true]);
    rows()[0]!.props.onPress();
    expect(h.saved).toEqual([{ htmlMailAppearance: "paper" }, { htmlMailAppearance: "auto" }]);
  });

  it("the cards' switch says so when its save fails", async () => {
    h.ok = false;
    listSection("above").cardsRow.props.accessory.onChange(true);
    await vi.waitFor(() => expect(h.errors).toEqual([t("mobile.settings.saveFailed")]));
  });
});

describe("Settings → General (plan 454)", () => {
  it("no longer holds what Appearance does", () => {
    page(2, "above");
    const titles = [...elements(General())].filter((e) => e.type === "Section").map((e) => e.props.title ?? e.props.note);
    for (const gone of [t("mobile.settings.list"), t("mobile.settings.sender"), t("settings.appearance.preview"), t("settings.appearance.htmlMail"), t("settings.appearance.siteIcons.hint")]) expect(titles).not.toContain(gone);
    expect(titles).toContain(t("mobile.settings.reading"));
  });
});

describe("Settings → Appearance → Website icons (plan 445)", () => {
  const section = () => [...elements(Appearance())].find((e) => e.type === "Section" && e.props.note === t("settings.appearance.siteIcons.hint"));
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

describe("Settings → Appearance → Fun mode (plan 530)", () => {
  const boot = (fun: boolean, hidden: object = {}) => {
    page(2, "above");
    const b = h.boot as { settings: object };
    h.boot = { ...b, settings: { ...b.settings, phoneFunMode: fun, ...hidden } };
  };
  const row = () => [...elements(Appearance())].find((e) => e.type === "Row" && e.props.label === t("mobile.settings.fun")) as ReactElement<{ accessory: { kind: string; on: boolean; onChange: (on: boolean) => void } }> | undefined;

  it("a switch showing the phone's setting, saving only it, either way", () => {
    for (const on of [false, true]) {
      boot(on);
      expect(row()!.props.accessory).toMatchObject({ kind: "switch", on });
      row()!.props.accessory.onChange(!on);
      expect(h.saved.pop()).toEqual({ phoneFunMode: !on });
    }
  });

  it("is there with AI hidden too, as Mail glows: it can always be turned off", () => {
    for (const hidden of [{ hideAi: true }, { ai: { hidden: true } }]) {
      boot(true, hidden);
      expect(row()!.props.accessory.on).toBe(true);
    }
  });
});
