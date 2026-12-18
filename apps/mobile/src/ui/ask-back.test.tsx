import { beforeEach, describe, expect, it, vi } from "vitest";

type Release = { translationX: number; translationY: number; velocityX: number; canceled: boolean };
type Pan = {
  enabled: boolean;
  onTouchesDown(e: { numberOfTouches: number; handlerTag: number }): void;
  onDeactivate(e: Release): void;
};

const h = vi.hoisted(() => ({ focused: true, dismiss: vi.fn(), feel: vi.fn(), open: vi.fn(), dismissTo: vi.fn(), fail: vi.fn(), queue: vi.fn<(back: () => void) => void>() }));
vi.mock("expo-router", () => ({
  useIsFocused: () => h.focused,
  useNavigation: () => ({ isFocused: () => h.focused }),
  useRouter: () => ({ dismissTo: h.dismissTo }),
}));
vi.mock("react-native", () => ({ Keyboard: { dismiss: h.dismiss }, View: () => null }));
vi.mock("react-native-gesture-handler", () => ({ GestureDetector: () => null, usePanGesture: (pan: Pan) => pan, GestureStateManager: { fail: h.fail } }));
vi.mock("react-native-worklets", () => ({ scheduleOnRN: h.queue }));
vi.mock("../lib/haptics", () => ({ haptic: { back: h.feel } }));
vi.mock("../lib/mail-scope", () => ({ mailAccount: { open: h.open } }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: "demo" }) }));

const { AskBack } = await import("./ask-back");
const gesture = (): Pan => AskBack({ children: null }).props.gesture;
const pull: Release = { translationX: 110, translationY: 16, velocityX: 0, canceled: false };

beforeEach(() => {
  vi.clearAllMocks();
  h.focused = true;
});

describe("Back from the iPhone Ask root", () => {
  it("starts at the left edge, yields to scrolling and fails if a second finger joins", () => {
    const pan = gesture();
    expect(pan).toMatchObject({ enabled: true, hitSlop: { left: 0, width: 24 }, maxPointers: 1, activeOffsetX: 8, failOffsetX: -8, failOffsetY: [-10, 10] });
    pan.onTouchesDown({ numberOfTouches: 1, handlerTag: 7 });
    expect(h.fail).not.toHaveBeenCalled();
    pan.onTouchesDown({ numberOfTouches: 2, handlerTag: 7 });
    expect(h.fail).toHaveBeenCalledWith(7);
  });

  it.each([pull, { ...pull, translationX: 38, velocityX: 600 }])("returns to the Inbox on a pull or flick ($translationX pt)", (event) => {
    gesture().onDeactivate(event);
    expect(h.queue).toHaveBeenCalledOnce();
    h.queue.mock.calls[0]![0]();
    expect(h.dismiss).toHaveBeenCalledOnce();
    expect(h.feel).toHaveBeenCalledOnce();
    expect(h.open).toHaveBeenCalledWith("demo");
    expect(h.dismissTo).toHaveBeenCalledWith("/mail");
  });

  it("ignores short, vertical, reversed and cancelled swipes", () => {
    const pan = gesture();
    for (const end of [{ translationX: 40 }, { translationX: 12, velocityX: 700 }, { translationY: 140 }, { translationX: -120 }, { velocityX: -350 }, { canceled: true }]) {
      pan.onDeactivate({ ...pull, ...end });
    }
    expect(h.queue).not.toHaveBeenCalled();
  });

  it("leaves nested screens to native Back even if focus changed after release", () => {
    gesture().onDeactivate(pull);
    h.focused = false;
    expect(gesture().enabled).toBe(false);
    h.queue.mock.calls[0]![0]();
    for (const effect of [h.dismiss, h.feel, h.open, h.dismissTo]) expect(effect).not.toHaveBeenCalled();
  });
});
