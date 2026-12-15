import type { InvitationLine as Line } from "@terno/client/invitations";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

/**
 * Plan 467: the phone's invitation line, rendered by hand (its rules are `@terno/client/invitations`' tests): the answers
 * a radio group of three soft pills, the shown one checked; none while one is on its way; what it has to say instead.
 */
vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Text: "Text", View: "View" }));
vi.mock("../theme", () => ({ usePalette: () => ({ hair: "hair", ink2: "ink2", ink3: "ink3", inkRead: "inkRead" }) }));
vi.mock("./icon", () => ({ Icon: "Icon" }));
vi.mock("./pill-tabs", () => ({ Pill: "Pill" }));
vi.mock("./type", () => ({ type: { subhead: {}, footnote: {} } }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
vi.mock("../lib/invitations", () => ({ answerInvitation: vi.fn(), useInvitations: () => ({ byThread: new Map(), pending: new Map() }), useInvitationsRead: vi.fn() }));
vi.mock("../lib/use-shown", () => ({ useShown: () => true }));

const { InvitationLine } = await import("./invitation-line");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const text = (node: ReactNode): string => (typeof node === "string" ? node : Array.isArray(node) ? node.map(text).join("") : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "");

const line = (over: Partial<Line> = {}): Line => ({ when: { main: "Mon, Mar 1, 9:00 – 10:00 AM", allDay: false, elsewhere: true }, canAnswer: true, answer: null, overtaken: null, notes: [], ...over });

function draw(l: Line, busy = false, onAnswer = vi.fn()) {
  const all = [...elements(InvitationLine({ line: l, busy, onAnswer }))];
  return {
    all,
    group: all.find((e) => e.props.accessibilityRole === "radiogroup"),
    pills: all.filter((e) => e.type === "Pill"),
    notes: all.filter((e) => e.props.testID === "invitation-note").map((e) => text(e.props.children as ReactNode)),
    when: text(all.find((e) => e.props.testID === "invitation-when")!.props.children as ReactNode),
    onAnswer,
  };
}

beforeEach(() => setLocale("en", en));

it("says when, in your time, then the answers as a radio group of three pills, the shown one checked", () => {
  const d = draw(line({ answer: "tentative" }));
  expect(d.when).toBe("Mon, Mar 1, 9:00 – 10:00 AM · your time");
  expect(d.group?.props.accessibilityLabel).toBe("Your answer");
  expect(d.pills.map((p) => [(p.props.tab as { label: string }).label, p.props.role, p.props.on, p.props.disabled, p.props.hint])).toEqual([
    ["Accept", "radio", false, false, "Your answer"],
    ["Maybe", "radio", true, false, "Your answer"],
    ["Decline", "radio", false, false, "Your answer"],
  ]);
  (d.pills[2]!.props.onChoose as () => void)();
  expect(d.onAnswer).toHaveBeenCalledWith("declined");
});

it("takes no answer while one is on its way (Codex's critique 7)", () => {
  expect(draw(line({ answer: "accepted" }), true).pills.map((p) => p.props.disabled)).toEqual([true, true, true]);
});

it("says an update since in place of the answers, and its notes under it", () => {
  const d = draw(line({ canAnswer: false, overtaken: "This invitation was updated. Answer the newest one.", notes: ["Your answer wasn’t sent."] }));
  expect(d.group).toBeUndefined();
  expect(d.notes).toEqual(["This invitation was updated. Answer the newest one.", "Your answer wasn’t sent."]);
  // an all-day event, in no other zone
  expect(draw(line({ when: { main: "Fri, Dec 18", allDay: true, elsewhere: false } })).when).toBe("Fri, Dec 18 · All day");
});
