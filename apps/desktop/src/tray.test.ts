import { describe, expect, it, vi } from "vitest";
// @ts-expect-error a build script (plain JS)
import { appId } from "../scripts/package-stage.mjs";
import { QUIT_FLAG, TrayHost, WINDOWS_APP_ID, closeAction, closesToTray, dotBitmap, quitRequest, windowsNotice, withDot, type MenuItem, type TrayHostDeps, type TrayLike } from "./tray";

type Item = MenuItem | { type: "separator" };

function setup(noteShown = false) {
  const trays: (TrayLike & { clicks: (() => void)[]; tip: string; menu: Item[] | null; destroyed: boolean; image: unknown })[] = [];
  let shown = noteShown;
  const deps = {
    createTray: vi.fn(() => {
      const tray = {
        clicks: [] as (() => void)[],
        tip: "",
        menu: null as Item[] | null,
        destroyed: false,
        image: "plain" as unknown,
        setToolTip(text: string) { this.tip = text; },
        setImage(image: unknown) { this.image = image; },
        setContextMenu(menu: unknown) { this.menu = menu as Item[]; },
        on(_event: "click" | "double-click", listener: () => void) { this.clicks.push(listener); },
        destroy() { this.destroyed = true; },
      };
      trays.push(tray);
      return tray;
    }),
    icons: { plain: "plain", unread: "unread" },
    buildMenu: vi.fn((items: Item[]) => items),
    open: vi.fn(),
    quit: vi.fn(),
    setOverlay: vi.fn(),
    noteShown: vi.fn(() => shown),
    markNoteShown: vi.fn(() => { shown = true; }),
    notify: vi.fn(),
  } satisfies TrayHostDeps;
  return { deps, trays, host: new TrayHost(deps) };
}

describe("plan 365: the Windows tray", () => {
  it("start() builds Open Terno, a separator and Quit Terno, and the items call open and quit", () => {
    const { deps, trays, host } = setup();
    host.start();
    const menu = trays[0]!.menu!;
    expect(menu.map((i) => ("type" in i ? "-" : i.label))).toEqual(["Open Terno", "-", "Quit Terno"]);
    (menu[0] as MenuItem).click();
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(deps.quit).not.toHaveBeenCalled();
    (menu[2] as MenuItem).click();
    expect(deps.quit).toHaveBeenCalledTimes(1);
    expect(trays[0]!.tip).toBe("Terno");
  });

  it("a click on the tray icon opens a window", () => {
    const { deps, trays, host } = setup();
    host.start();
    trays[0]!.clicks[0]!();
    expect(deps.open).toHaveBeenCalledTimes(1);
  });

  it("a second start() relabels the menu without a second tray", () => {
    const { deps, trays, host } = setup();
    host.start();
    host.start();
    expect(deps.createTray).toHaveBeenCalledTimes(1);
    expect(deps.buildMenu).toHaveBeenCalledTimes(2);
    expect(trays[0]!.clicks).toHaveLength(1);
  });

  it("badge: the overlay carries the count for screen readers, the tooltip says it, and \"\" clears both", () => {
    const { deps, trays, host } = setup();
    host.start();
    host.badge("3");
    expect(deps.setOverlay).toHaveBeenLastCalledWith(true, expect.stringContaining("3"));
    expect(trays[0]!.tip).toBe("Terno: 3 unread");
    host.badge("");
    expect(deps.setOverlay).toHaveBeenLastCalledWith(false, "");
    expect(trays[0]!.tip).toBe("Terno");
  });

  it("a badge before the tray starts is held for it: the tooltip is right once it exists", () => {
    const { deps, trays, host } = setup();
    host.badge("99+");
    expect(deps.setOverlay).toHaveBeenCalledWith(true, expect.stringContaining("99+"));
    host.start();
    expect(trays[0]!.tip).toBe("Terno: 99+ unread");
  });

  it("windowShown re-applies the overlay only when there is unread mail", () => {
    const { deps, host } = setup();
    host.start();
    host.windowShown();
    expect(deps.setOverlay).not.toHaveBeenCalled();
    host.badge("2");
    deps.setOverlay.mockClear();
    host.windowShown();
    expect(deps.setOverlay).toHaveBeenCalledWith(true, expect.stringContaining("2"));
    host.badge("");
    deps.setOverlay.mockClear();
    host.windowShown();
    expect(deps.setOverlay).not.toHaveBeenCalled();
  });

  it("closing to the tray says where Terno went once per profile, never again", () => {
    const { deps, host } = setup();
    host.closedToTray();
    expect(deps.notify).toHaveBeenCalledWith("Terno is still running", expect.stringContaining("tray icon"));
    expect(deps.markNoteShown).toHaveBeenCalledTimes(1);
    host.closedToTray();
    host.closedToTray();
    expect(deps.notify).toHaveBeenCalledTimes(1);
  });

  it("a profile that already showed the note stays quiet", () => {
    const { deps, host } = setup(true);
    host.closedToTray();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.markNoteShown).not.toHaveBeenCalled();
  });

  it("stop() destroys the icon, and a start() after it makes a new one", () => {
    const { deps, trays, host } = setup();
    host.start();
    host.stop();
    expect(trays[0]!.destroyed).toBe(true);
    host.start();
    expect(deps.createTray).toHaveBeenCalledTimes(2);
  });
});

describe("plan 365: Windows only", () => {
  it("only win32 keeps running with no window", () => {
    expect(closesToTray("win32")).toBe(true);
    for (const p of ["darwin", "linux", "freebsd"] as const) expect(closesToTray(p), p).toBe(false);
  });

  it("the AppUserModelID is the installer's appId (shortcut and toasts must agree)", () => {
    expect(WINDOWS_APP_ID).toBe("dev.terno.mail");
    expect(WINDOWS_APP_ID).toBe(appId);
  });
});

describe("plan 365: the taskbar's unread dot", () => {
  const size = 16;
  const px = (b: Buffer, x: number, y: number) => [...b.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];

  it("is size×size BGRA: the centre opaque in the colour (blue first), the corner fully transparent", () => {
    const bitmap = dotBitmap(size, 0xe5484d);
    expect(bitmap.length).toBe(size * size * 4);
    // 0xe5 red, 0x48 green, 0x4d blue → B G R A
    expect(px(bitmap, 8, 8)).toEqual([0x4d, 0x48, 0xe5, 255]);
    expect(px(bitmap, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(px(bitmap, size - 1, size - 1)).toEqual([0, 0, 0, 0]);
  });

  it("smooths its edge: pixels there are partly covered and premultiplied (colour never above alpha's share)", () => {
    const bitmap = dotBitmap(size, 0xffffff);
    const edge = px(bitmap, 8, 0);
    expect(edge[3]).toBeGreaterThan(0);
    expect(edge[3]).toBeLessThan(255);
    // white premultiplied: every channel equals alpha
    expect(edge.slice(0, 3)).toEqual([edge[3], edge[3], edge[3]]);
  });
});

describe("plan 365: what a window's close does while Terno stays in the tray", () => {
  it("waits while a quit or an update's restart is saving drafts (closing would lose what it saves: Astra's review)", () => {
    expect(closeAction({ quitState: "stopping", saved: false, pageReady: true })).toBe("wait");
    expect(closeAction({ quitState: "stopping", saved: true, pageReady: false })).toBe("wait");
  });

  it("saves the page's drafts first, and goes once they're saved, when quitting, or when the page has nothing yet", () => {
    expect(closeAction({ quitState: "running", saved: false, pageReady: true })).toBe("flush");
    expect(closeAction({ quitState: "running", saved: true, pageReady: true })).toBe("allow");
    expect(closeAction({ quitState: "running", saved: false, pageReady: false })).toBe("allow");
    expect(closeAction({ quitState: "stopped", saved: false, pageReady: true })).toBe("allow");
  });
});

describe("plan 366: the tray icon's own unread dot", () => {
  it("unread mail puts the dotted icon in the tray, none takes it back; a count that only changes doesn't redraw it", () => {
    const { trays, host } = setup();
    host.start();
    const tray = trays[0]!;
    const set = vi.spyOn(tray, "setImage");
    host.badge("3");
    expect(tray.image).toBe("unread");
    host.badge("4");
    expect(set).toHaveBeenCalledTimes(1);
    host.badge("");
    expect(tray.image).toBe("plain");
  });

  it("unread mail before the tray exists (a launch at sign-in) shows on the icon it starts with", () => {
    const { trays, host } = setup();
    host.badge("2");
    host.start();
    expect(trays[0]!.image).toBe("unread");
  });

  it("withDot: the dot at the bottom right in the colour, a clear ring around it, the rest of the icon untouched", () => {
    const size = 16;
    const icon = Buffer.alloc(size * size * 4, 0x80);
    const out = withDot(icon, size, 0xe5484d);
    const px = (x: number, y: number) => [...out.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
    // the dot's centre (12, 12): blue, green, red, opaque
    expect(px(12, 12)).toEqual([0x4d, 0x48, 0xe5, 255]);
    // just outside the dot, inside the ring: cleared
    expect(px(7, 12)[3]).toBeLessThan(0x80);
    // the top left: as it was
    expect(px(1, 1)).toEqual([0x80, 0x80, 0x80, 0x80]);
    // the icon's own buffer is left alone
    expect(icon[(12 * size + 12) * 4]).toBe(0x80);
  });
});

describe("plan 365 (Neon's review): notifications and the installer's quit request on Windows", () => {
  it("a subtitle (a mail's subject, a code's sender) leads the body, which Windows toasts would otherwise lose", () => {
    expect(windowsNotice({ title: "Ana", subtitle: "Lunch on Friday", body: "Are you free?" })).toEqual({ title: "Ana", body: "Lunch on Friday\nAre you free?" });
    expect(windowsNotice({ title: "Code", subtitle: "Bank" })).toEqual({ title: "Code", body: "Bank" });
    const plain = { title: "x", body: "y" };
    expect(windowsNotice(plain)).toBe(plain);
  });

  it("only Windows reads the installer's quit request", () => {
    expect(quitRequest("win32", ["Terno.exe", QUIT_FLAG])).toBe(true);
    expect(quitRequest("win32", ["Terno.exe"])).toBe(false);
    expect(quitRequest("darwin", ["Terno", QUIT_FLAG])).toBe(false);
    expect(quitRequest("linux", ["terno", QUIT_FLAG])).toBe(false);
  });
});
