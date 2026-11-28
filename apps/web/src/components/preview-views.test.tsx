// @vitest-environment jsdom
/**
 * Plan 297: the props-only views the setup step draws its examples with. Each renders from its props alone, the stores
 * left empty, and asks the backend nothing.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
const call = vi.fn(async () => ({}));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));

const { Heading: FeedHeading, HeadingCount, Item, hasFaces, sectionTitle } = await import("./what-matters/feed");
const { Heading: PeopleHeading, PersonRow } = await import("./people/people-list");
const { designById } = await import("@terno/ui/designs/index");

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  call.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  expect(call).not.toHaveBeenCalled();
});

async function draw(node: ReactNode) {
  await act(async () => root.render(node));
}
const text = () => host.textContent ?? "";

describe("What matters' Item, Heading and HeadingCount", () => {
  it("draw a heading with its count and an item with its face, and no Done or Later without a task", async () => {
    const lumen = designById("lumen");
    await draw(
      <>
        <FeedHeading kind="today" count={2} title={sectionTitle(lumen)} />
        <HeadingCount count={3} part />
        <Item
          row={{ id: "-1" as never, threadId: -1, group: "today" }}
          sentence="Reply to Maya about Friday's dinner"
          meta="Maya Lind"
          when="Today"
          tone="today"
          task={undefined}
          open={false}
          later={false}
          face={{ name: "Maya Lind", email: "maya@example.com", icon: false, person: true }}
          faces={hasFaces(lumen)}
        />
      </>,
    );
    expect(host.querySelector("[data-testid=wm-heading]")!.textContent).toBe("Today");
    expect(host.querySelector("[data-testid=wm-heading]")!.className).toBe(sectionTitle(lumen));
    expect(text()).toContain("Reply to Maya about Friday's dinner");
    expect(host.querySelector("[data-testid=wm-meta]")!.textContent).toBe("Maya Lind");
    expect(host.querySelector("[data-testid=wm-when]")!.textContent).toBe("Today");
    expect(host.querySelector("[data-testid=wm-face]")).not.toBeNull();
    expect(host.querySelector("[data-testid=wm-mark]")).not.toBeNull();
    expect(host.querySelector("[data-testid=wm-controls]")).toBeNull();
    expect([...host.querySelectorAll("[data-testid=wm-heading-count]")].map((c) => c.textContent)).toEqual(["2", "3"]);
  });

  it("draw no face in a design whose rows are Mail's classic", async () => {
    await draw(<Item row={{ id: "-2" as never, threadId: -2 }} sentence="Pay Lumio" meta="Lumio Energy" when={null} tone="none" task={undefined} open={false} later={false} face={{ name: "Lumio", email: "bills@lumio.example", icon: false, person: false }} faces={hasFaces(designById("macos"))} />);
    expect(host.querySelector("[data-testid=wm-face]")).toBeNull();
    expect(text()).toContain("Pay Lumio");
  });
});

describe("People's PersonRow and Heading", () => {
  it("draw a section heading and a person with their address", async () => {
    await draw(
      <>
        <PeopleHeading row={{ kind: "heading", id: "open", count: 1 }} />
        <PersonRow row={{ kind: "person", id: "sara", key: "sara", email: "sara@example.com", name: "Sara Holm", last: 0, open: null, openCount: 0 }} selected={false} tabbable={false} query="" lastEmail={undefined} />
      </>,
    );
    expect(host.querySelector("[data-testid=people-heading]")!.textContent).toContain("1");
    expect(host.querySelector("[data-testid=person-row]")!.textContent).toContain("Sara Holm");
    expect(text()).toContain("sara@example.com");
  });
});
