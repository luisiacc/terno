// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tag, TagGroup } from "./tag-group";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let cleanup: (() => void) | null = null;
afterEach(() => cleanup?.());

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

describe("Tag Group (plan 339)", () => {
  it("is one named group of buttons with one Tab stop; a tag acts when pressed", async () => {
    const picked: string[] = [];
    const host = await render(
      <TagGroup aria-label="Ways to answer">
        <Tag onClick={() => picked.push("yes")}>Yes</Tag>
        <Tag onClick={() => picked.push("no")}>No</Tag>
        <Tag disabled>Later</Tag>
      </TagGroup>,
    );
    const group = host.querySelector("[data-slot=tag-group]")!;
    expect(group.getAttribute("role")).toBe("toolbar");
    expect(group.getAttribute("aria-label")).toBe("Ways to answer");
    const tags = [...host.querySelectorAll<HTMLButtonElement>("[data-slot=tag]")];
    expect(tags.map((t) => t.tagName)).toEqual(["BUTTON", "BUTTON", "BUTTON"]);
    expect(tags.filter((t) => t.tabIndex === 0)).toHaveLength(1);
    await act(async () => tags[1]!.click());
    expect(picked).toEqual(["no"]);
  });

  it("arrows move between tags", async () => {
    const host = await render(
      <TagGroup aria-label="Ways to answer">
        <Tag>Yes</Tag>
        <Tag>No</Tag>
      </TagGroup>,
    );
    const [yes, no] = [...host.querySelectorAll<HTMLButtonElement>("[data-slot=tag]")];
    await act(async () => yes!.focus());
    await act(async () => void yes!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(document.activeElement).toBe(no);
  });
});

it("a long label wraps and the tag grows, never cut (plan 339, Codex code review 9)", async () => {
  const host = await render(
    <TagGroup aria-label="Ways to answer">
      <Tag>Suggest another day</Tag>
    </TagGroup>,
  );
  const tag = host.querySelector<HTMLElement>("[data-slot=tag]")!;
  const classes = tag.className.split(/\s+/);
  expect(classes).toContain("whitespace-normal");
  expect(classes).toContain("h-auto");
  expect(classes).not.toContain("truncate");
  expect(classes).not.toContain("whitespace-nowrap");
});
