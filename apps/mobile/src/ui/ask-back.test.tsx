import { beforeEach, describe, expect, it, vi } from "vitest";

type Release = { translationX: number; translationY: number; velocityX: number; canceled: boolean };
type Pan = {
  enabled: boolean;
  hitSlop?: unknown;
  activeOffsetX: number;
  failOffsetY: [number, number];
  onTouchesDown(e: { numberOfTouches: number; handlerTag: number; changedTouches: { absoluteX: number }[] }): void;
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
  it("leaves a diagonal start (9 across, 8 down) to the scroll view", () => {
    const pan = gesture();
    expect(pan.enabled).toBe(true);
    expect(pan.activeOffsetX).toBeGreaterThan(9);
    expect(pan.failOffsetY[1]).toBeLessThan(pan.activeOffsetX);
  });

  it("checks the starting edge without filtering out a second touch elsewhere on the page", () => {
    const pan = gesture();
    // iOS hitSlop filters each incoming touch, including a second finger after activation.
    expect(pan.hitSlop).toBeUndefined();
    const down = (x: number, n: number) => pan.onTouchesDown({ numberOfTouches: n, handlerTag: 7, changedTouches: [{ absoluteX: x }] });
    down(10, 1);
    expect(h.fail).not.toHaveBeenCalled();
    down(150, 2);
    expect(h.fail).toHaveBeenCalledWith(7);
    down(25, 1);
    expect(h.fail).toHaveBeenCalledTimes(2);
    down(10, 2);
    expect(h.fail).toHaveBeenCalledTimes(3);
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
