// @vitest-environment jsdom
import type { ShownIcon } from "~/lib/sender-icons";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

// what the icon layer asks for, not the store's machinery (sender-icons.test.ts)
const asked = vi.hoisted(() => [] as { email: string; person: boolean }[]);
const fake = vi.hoisted(() => ({ photos: false, answer: null as ShownIcon | null }));
vi.mock("~/lib/sender-icons", () => ({
  useSenderIcon: (email: string, _el: unknown, _active: boolean, person = false) => {
    asked.push({ email, person });
    return fake.answer;
  },
  iconFailed: () => {},
  iconKey: (email: string, person: boolean) => (person ? `\u0000${email}` : email),
  photosEnabled: () => fake.photos,
}));
vi.mock("~/state/app", () => ({ useApp: (select: (s: unknown) => unknown) => select({}) }));
const { SenderAvatar } = await import("./sender-avatar");

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  asked.length = 0;
  fake.photos = false;
  fake.answer = null;
});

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

describe("SenderAvatar's icon (plans 22, 158, 258, 328)", () => {
  it("a company's avatar has the icon layer, which looks its address up", async () => {
    const host = await render(<SenderAvatar name="Netflix" email="info@netflix.com" icon />);
    expect(host.querySelector("[data-testid=sender-avatar] > span")).not.toBeNull();
    expect(asked).toEqual([{ email: "info@netflix.com", person: false }]);
    // plan 329: the avatar says whose it is, before an icon arrives (the site's pictures wait on it)
    expect(host.querySelector<HTMLElement>("[data-testid=sender-avatar]")?.dataset.domain).toBe("netflix.com");
  });

  it("a person's avatar is their initials and looks nothing up while Photos from Contacts is off", async () => {
    const host = await render(<SenderAvatar name="Ana Ruiz" email="ana@acme.studio" icon person />);
    expect(host.querySelector("[data-testid=sender-avatar]")?.textContent).toBe("AR");
    expect(host.querySelector("[data-testid=sender-avatar] > span")).toBeNull();
    expect(asked).toEqual([]);
    // …and still says whose, with no icon layer
    expect(host.querySelector<HTMLElement>("[data-testid=sender-avatar]")?.dataset.domain).toBe("acme.studio");
  });

  it("with Photos from Contacts on, a person's avatar asks for their photo as a person; never where pictures aren't allowed (spam)", async () => {
    fake.photos = true;
    const host = await render(<SenderAvatar name="Ana Ruiz" email="ana@acme.studio" icon person />);
    expect(host.querySelector("[data-testid=sender-avatar] > span")).not.toBeNull();
    expect(asked).toEqual([{ email: "ana@acme.studio", person: true }]);
    cleanup?.();
    asked.length = 0;
    const spam = await render(<SenderAvatar name="Ana Ruiz" email="ana@acme.studio" icon={false} person />);
    expect(spam.querySelector("[data-testid=sender-avatar] > span")).toBeNull();
    expect(asked).toEqual([]);
  });

  it("a photo sits on the logos' plate, in the filled logo's disc with its hairline ring (the owner), never measured as a logo", async () => {
    fake.photos = true;
    fake.answer = { ref: { id: "c:abc", v: 0, px: 96, full: true, photo: true }, url: "data:image/jpeg;base64,AAAA", fit: { fill: false, ring: false, box: [0.3, 0.3, 0.4, 0.4] } };
    const host = await render(<SenderAvatar name="Ana Ruiz" email="ana@acme.studio" icon person />);
    const layer = host.querySelector<HTMLElement>("[data-testid=sender-icon]")!;
    expect(layer.dataset.iconFit).toBe("photo");
    expect(layer.className).toContain("bg-muted");
    const disc = host.querySelector<HTMLElement>("[data-testid=sender-icon-disc]")!;
    expect(disc.style.width).toBe("74%");
    expect(disc.className).toContain("after:shadow-");
    const img = disc.querySelector<HTMLImageElement>("[data-testid=sender-photo]")!;
    expect(img.src).toBe("data:image/jpeg;base64,AAAA");
    expect(img.className).toContain("inset-0");
    expect(img.className).toContain("size-full");
    expect(img.className).toContain("object-cover");
    expect(img.getAttribute("style")).toBeNull();
  });
});
