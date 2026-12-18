// @vitest-environment jsdom
import type { ScheduledInfo } from "@terno/core/rpc";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { uiSounds } from "../host/ui-sounds";
import { useScheduledMenu } from "../ui/scheduled-menu";
import { sendScheduledNow } from "./scheduled";
import { SendSoundProvider, useSendSound } from "./use-send-sound";

vi.mock("../host/ui-sounds", () => ({ uiSounds: { sent: vi.fn() } }));

vi.mock("react-native", () => ({ StyleSheet: { create: (s: unknown) => s } }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
vi.mock("./boot", () => ({ useBoot: () => ({ settings: { sendSound: true } }) }));
vi.mock("./composer", () => ({}));
vi.mock("./haptics", () => ({ haptic: { act: vi.fn() } }));
vi.mock("./scheduled", () => ({ sendScheduledNow: vi.fn(), scheduledReply: vi.fn() }));
vi.mock("./use-rpc", () => ({}));
vi.mock("../theme", () => ({ metrics: {} }));
vi.mock("../ui/action-sheet", () => ({}));
vi.mock("../ui/menu-store", () => ({ useOwnedMenu: () => vi.fn() }));
vi.mock("../ui/send-later", () => ({}));
vi.mock("../ui/sheet-rows", () => ({}));
vi.mock("../ui/snack-store", () => ({ snack: { error: vi.fn() } }));
vi.mock("../ui/type", () => ({ type: {} }));

it("sounds once for sent and held only, checking the latest preference even for a pending send", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(uiSounds.sent).mockClear();
  const root = createRoot(document.createElement("div"));
  let sound!: ReturnType<typeof useSendSound>;
  function Probe() {
    sound = useSendSound();
    return null;
  }
  try {
    await act(() => root.render(<SendSoundProvider enabled={undefined}><Probe /></SendSoundProvider>));
    sound("sent");
    await act(() => root.render(<SendSoundProvider enabled={true}><Probe /></SendSoundProvider>));
    for (const kind of ["problem", "unsaved", "failed", "scheduled"] as const) sound(kind);
    expect(uiSounds.sent).not.toHaveBeenCalled();
    sound("sent");
    expect(uiSounds.sent).toHaveBeenCalledTimes(1);
    sound("held");
    const pending = sound;
    await act(() => root.render(<SendSoundProvider enabled={false}><Probe /></SendSoundProvider>));
    pending("sent");
    sound("held");
    expect(uiSounds.sent).toHaveBeenCalledTimes(2);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("sounds only for a successful Send now and observes mute after leaving Drafts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(uiSounds.sent).mockClear();
  const root = createRoot(document.createElement("div"));
  let sendNow!: ReturnType<typeof useScheduledMenu>["sendNow"];
  function Row() {
    sendNow = useScheduledMenu(1, null).sendNow;
    return null;
  }
  const item = { draftId: 1 } as ScheduledInfo;
  try {
    await act(() => root.render(<SendSoundProvider enabled><Row /></SendSoundProvider>));
    vi.mocked(sendScheduledNow).mockResolvedValueOnce("gone").mockResolvedValueOnce(null);
    await act(async () => sendNow(item));
    expect(uiSounds.sent).not.toHaveBeenCalled();
    await act(async () => sendNow(item));
    expect(uiSounds.sent).toHaveBeenCalledTimes(1);
    let finish!: () => void;
    const pending = new Promise<null>((resolve) => {
      finish = () => resolve(null);
    });
    vi.mocked(sendScheduledNow).mockReturnValueOnce(pending);
    sendNow(item);
    await act(() => root.render(<SendSoundProvider enabled>{null}</SendSoundProvider>));
    await act(() => root.render(<SendSoundProvider enabled={false}>{null}</SendSoundProvider>));
    await act(async () => finish());
    expect(uiSounds.sent).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
