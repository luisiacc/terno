// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Send } from "../icons";
import { Button } from "./button";
import { CloseButton } from "./close-button";
import { Input } from "./input";
import { Progress } from "./progress";
import { Shortcut } from "./shortcut";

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

describe("Button's loading (plan 125)", () => {
  it("is busy and unusable, but keeps focus", async () => {
    const onClick = vi.fn();
    const host = await render(<Button loading onClick={onClick}>Save</Button>);
    const button = host.querySelector("button")!;
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    // focusable (a busy button the user just pressed keeps focus), but it does nothing
    expect(button.disabled).toBe(false);
    button.focus();
    expect(document.activeElement).toBe(button);
    await act(async () => button.click());
    expect(onClick).not.toHaveBeenCalled();
  });

  it("puts the spinner in place of the leading icon, the label untouched", async () => {
    const host = await render(<Button loading><Send /> Send</Button>);
    const button = host.querySelector("button")!;
    expect(button.querySelector("svg.icon")).toBeNull();
    const spinner = button.querySelector("[data-slot=spinner]")!;
    expect(spinner.getAttribute("aria-hidden")).toBe("true");
    expect(spinner.getAttribute("role")).toBeNull();
    expect(button.firstElementChild).toBe(spinner);
    expect(button.textContent).toBe(" Send");
  });

  it("with no leading icon, keeps the label (transparent: holding the width and the name) and centres the spinner over it", async () => {
    const host = await render(<Button loading>Remove</Button>);
    const button = host.querySelector("button")!;
    const label = [...button.children].find((el) => el.textContent === "Remove")!;
    expect(label.className).toContain("opacity-0");
    expect(label.className).not.toContain("invisible");
    expect(button.querySelector("[data-slot=spinner]")!.parentElement!.className).toContain("absolute inset-0");
  });

  it("not loading, renders its children as given", async () => {
    const host = await render(<Button><Send /> Send</Button>);
    const button = host.querySelector("button")!;
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(button.querySelector("svg.icon")).not.toBeNull();
    expect(button.querySelector("[data-slot=spinner]")).toBeNull();
  });
});

describe("CloseButton (plan 125)", () => {
  it('is named "Close" by default, or by its label', async () => {
    const host = await render(
      <>
        <CloseButton />
        <CloseButton label="Dismiss the tip" size="2xs" />
      </>,
    );
    const [plain, named] = [...host.querySelectorAll("button")];
    expect(plain!.getAttribute("aria-label")).toBe("Close");
    expect(named!.getAttribute("aria-label")).toBe("Dismiss the tip");
    // the glyph is decorative: the label is the name
    expect(named!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("plan 186: its wash answers the pointer, in the component, so every close button does", async () => {
    const host = await render(<CloseButton className="ml-auto" />);
    const classes = host.querySelector("button")!.className.split(" ");
    expect(classes).toEqual(expect.arrayContaining(["bg-field", "hover:bg-foreground/12", "press:bg-foreground/16"]));
  });
});

describe("on the sidebar (plan 465)", () => {
  const classes = (el: Element) => el.className.split(/\s+/);
  it("a ghost button hovers, opens and focuses in the sidebar's fill and inks, none of the page's left to win", async () => {
    const host = await render(<Button variant="ghost" surface="sidebar">Ask</Button>);
    const c = classes(host.querySelector("button")!);
    expect(c).toEqual(expect.arrayContaining(["hover:bg-sidebar-ghost", "hover:text-sidebar-accent-foreground", "aria-expanded:bg-sidebar-ghost", "dark:hover:bg-sidebar-ghost/50", "focus-visible:ring-sidebar-ring"]));
    expect(c.filter((k) => /(?:^|:)(?:bg-muted|text-foreground|ring-ring)(?:\/|$)/.test(k))).toEqual([]);
  });

  it("a link is the sidebar's accent as text", async () => {
    const host = await render(<Button variant="link" surface="sidebar">Get Pro</Button>);
    const c = classes(host.querySelector("button")!);
    expect(c).toContain("text-sidebar-primary-ink");
    expect(c).not.toContain("text-primary");
  });

  it("a close button sits on the sidebar's field in its quiet ink", async () => {
    const host = await render(<CloseButton surface="sidebar" />);
    const c = classes(host.querySelector("button")!);
    expect(c).toEqual(expect.arrayContaining(["bg-sidebar-field", "text-sidebar-muted", "hover:text-sidebar-accent-foreground", "focus-visible:ring-sidebar-ring"]));
    expect(c.filter((k) => /(?:^|:)(?:bg-field|text-muted-foreground|text-foreground|ring-ring)$/.test(k))).toEqual([]);
  });

  it("a key, a field and a progress bar take the sidebar's field and quiet ink", async () => {
    const host = await render(
      <>
        <Shortcut keys="g i" tone="sidebar" />
        <Input surface="sidebar" />
        <Progress surface="sidebar" value={40} label="Work" valueLabel="40%" />
      </>,
    );
    for (const kbd of host.querySelectorAll("kbd")) expect(classes(kbd)).toEqual(expect.arrayContaining(["bg-sidebar-field", "text-sidebar-muted"]));
    expect(classes(host.querySelector("input")!)).toEqual(expect.arrayContaining(["bg-sidebar-field", "text-sidebar-accent-foreground", "placeholder:text-sidebar-placeholder", "focus-visible:ring-sidebar-ring"]));
    expect(classes(host.querySelector("[data-slot=progress-track]")!)).toContain("bg-sidebar-field");
    expect(classes(host.querySelector("[data-slot=progress-fill]")!)).toContain("bg-sidebar-primary");
  });

  it("the page's own are unchanged", async () => {
    const host = await render(<Button variant="ghost">Ask</Button>);
    expect(classes(host.querySelector("button")!)).toEqual(expect.arrayContaining(["hover:bg-muted", "focus-visible:ring-ring"]));
  });
});

describe("An unusable button that keeps focus (plan 522)", () => {
  it("leaves the window its shortcuts, takes Enter and Space, and stays the same element", async () => {
    const onClick = vi.fn();
    const App = ({ off }: { off: boolean }) => <Button disabled={off} focusableWhenDisabled onClick={onClick}>Update</Button>;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    cleanup = () => (act(() => root.unmount()), host.remove());
    await act(async () => root.render(<App off={false} />));
    const button = host.querySelector("button")!;
    button.focus();
    await act(async () => root.render(<App off />));
    expect(host.querySelector("button")).toBe(button);
    expect(document.activeElement).toBe(button);
    const press = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      button.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(press({ key: "2", metaKey: true })).toBe(false);
    expect(press({ key: "j" })).toBe(false);
    expect(press({ key: "Enter" })).toBe(true);
    expect(press({ key: " " })).toBe(true);
    await act(async () => button.click());
    expect(onClick).not.toHaveBeenCalled();
  });
});
