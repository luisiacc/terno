import { Fragment, isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 431 (Astra's code review, 6): where Ask isn't offered, Previous AI questions starts nothing of Ask (no session,
 * no history read) and goes back; offered, it draws the list. The page called as a plain function: its gate has no
 * hooks of its own but the boot and the leave.
 */
const h = vi.hoisted(() => ({ boot: null as unknown, offered: false, leave: [] as boolean[], useAsk: vi.fn() }));
vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, View: () => null, Text: () => null, ActivityIndicator: () => null }));
vi.mock("expo-router", () => ({ Stack: { Screen: () => null }, useFocusEffect: () => {}, useNavigation: () => ({}), useRouter: () => ({}) }));
vi.mock("@shopify/flash-list", () => ({ FlashList: () => null }));
vi.mock("@terno/client/ai-offer", () => ({ askOffered: () => h.offered }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot }));
vi.mock("../lib/leave-when", () => ({ useLeaveWhen: (leave: boolean) => void h.leave.push(leave) }));
vi.mock("../lib/offer", () => ({ aiOffer: () => ({}) }));
vi.mock("../lib/use-ask", () => ({ useAsk: h.useAsk }));
vi.mock("../theme", () => ({ metrics: {}, usePalette: () => ({}) }));
vi.mock("../ui/empty", () => ({ Empty: () => null }));
vi.mock("../ui/kit", () => ({ Loading: () => null }));
vi.mock("../ui/row-surface", () => ({ RowSurface: () => null }));
vi.mock("../ui/snack-store", () => ({ snack: {} }));
vi.mock("../ui/list-motion", () => ({ animateNextListChange: () => {}, useFlashListMotion: () => ({}) }));
vi.mock("../ui/swipe-open", () => ({ swipeOpen: () => {} }));
vi.mock("../ui/swipe-row", () => ({ SwipeRow: () => null }));
vi.mock("../ui/type", () => ({ type: {} }));

const { default: AskHistory } = await import("../app/(tabs)/ask/history");

describe("plan 431 (Astra's code review, 6): Previous AI questions only where Ask is offered", () => {
  beforeEach(() => {
    h.leave = [];
    h.useAsk.mockClear();
  });

  it("not offered: a placeholder that goes back, and nothing of Ask starts", () => {
    h.boot = {};
    h.offered = false;
    const page = AskHistory() as ReactElement;
    expect(page.type).toBe(Fragment);
    expect(h.leave).toEqual([true]);
    expect(h.useAsk).not.toHaveBeenCalled();
  });

  it("before the boot: a placeholder that stays", () => {
    h.boot = null;
    h.offered = true;
    expect((AskHistory() as ReactElement).type).toBe(Fragment);
    expect(h.leave).toEqual([false]);
  });

  it("offered: the list, which is what reads Ask", () => {
    h.boot = {};
    h.offered = true;
    const page = AskHistory() as ReactElement;
    expect(isValidElement(page) && typeof page.type === "function" && page.type.name).toBe("History");
    expect(h.leave).toEqual([false]);
  });
});
