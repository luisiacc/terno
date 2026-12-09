/**
 * Plan 365: Terno on Windows keeps running when its last window closes, so mail and notifications keep coming. The
 * tray icon brings a window back (a click, or Open Terno) and quits (Quit Terno). The first time a window closes to
 * the tray, one notification says where Terno went, once per profile. Unread mail shows as a dot on the taskbar
 * button (Windows has no badge API), described with the count, and in the tray's tooltip.
 *
 * Everything Electron is passed in, so the decisions are unit-tested in Node. macOS and Linux never construct this.
 */
import { t } from "@terno/i18n";

/** Windows' AppUserModelID for Terno: electron-builder's appId, which the installer stamps on its shortcuts. */
export const WINDOWS_APP_ID = "dev.terno.mail";

/**
 * A notification as Windows can show it: its toasts have no subtitle (Electron drops it), which holds a mail's subject
 * or a code's sender, so it leads the body instead (Neon's review).
 */
export function windowsNotice<T extends { body?: string; subtitle?: string }>(options: T): T {
  if (!options.subtitle) return options;
  const { subtitle, ...rest } = options;
  return { ...rest, body: options.body ? `${subtitle}\n${options.body}` : subtitle } as T;
}

/** What the installer passes (installer.nsh) to ask a running Terno to quit before it replaces or removes it. */
export const QUIT_FLAG = "--terno-quit";

/** Whether a launch is the installer's quit request (Windows only: nothing else sends it, and a Mac never reads it). */
export const quitRequest = (platform: NodeJS.Platform, argv: readonly string[]): boolean => platform === "win32" && argv.includes(QUIT_FLAG);

/** Whether closing the last window keeps Terno running in the tray (Windows), as the Dock does on macOS. */
export const closesToTray = (platform: NodeJS.Platform): boolean => platform === "win32";

/**
 * What a window's close does while Terno keeps running in the tray: `wait` while a quit or an update's restart is
 * saving drafts (the window goes with the quit; closing it now would lose what the flush is saving: Astra's review),
 * `flush` to save the page's drafts before it goes, `allow` when there's nothing to save (already saved, quitting, or a
 * page that hasn't loaded).
 */
export function closeAction(s: { quitState: "running" | "stopping" | "stopped"; saved: boolean; pageReady: boolean }): "allow" | "wait" | "flush" {
  if (s.quitState === "stopping") return "wait";
  if (s.quitState !== "running" || s.saved || !s.pageReady) return "allow";
  return "flush";
}

export interface TrayLike {
  setToolTip(text: string): void;
  /** plan 366: the icon with or without the unread dot */
  setImage(image: unknown): void;
  setContextMenu(menu: unknown): void;
  on(event: "click" | "double-click", listener: () => void): unknown;
  destroy(): void;
}

export interface MenuItem {
  label: string;
  click(): void;
}

export interface TrayHostDeps {
  /** a tray with the plain icon */
  createTray(): TrayLike;
  /** plan 366: the plain icon, and the icon with the unread dot */
  icons: { plain: unknown; unread: unknown };
  /** Menu.buildFromTemplate */
  buildMenu(items: (MenuItem | { type: "separator" })[]): unknown;
  /** a window back (made if none is open), in front */
  open(): void;
  quit(): void;
  /** the taskbar overlay on every window: a dot, or none */
  setOverlay(on: boolean, description: string): void;
  /** the one-time note: true once it was shown in this profile (a file there) */
  noteShown(): boolean;
  markNoteShown(): void;
  notify(title: string, body: string): void;
}

export class TrayHost {
  private tray: TrayLike | null = null;
  private unread = "";

  constructor(private readonly deps: TrayHostDeps) {}

  /** the tray icon and its menu (again after a language change) */
  start(): void {
    if (!this.tray) {
      this.tray = this.deps.createTray();
      this.tray.on("click", () => this.deps.open());
      if (this.unread) this.tray.setImage(this.deps.icons.unread);
    }
    this.tray.setContextMenu(
      this.deps.buildMenu([
        { label: t("desktop.tray.open"), click: () => this.deps.open() },
        { type: "separator" },
        { label: t("menu.quit", { app: "Terno" }), click: () => this.deps.quit() },
      ]),
    );
    this.tray.setToolTip(this.tooltip());
  }

  /** the Dock badge's text ("" for none, "3", "99+"): the overlay dot and the tooltip */
  badge(text: string): void {
    const was = this.unread !== "";
    this.unread = text;
    this.deps.setOverlay(text !== "", text ? t("desktop.tray.unread", { count: text }) : "");
    this.tray?.setToolTip(this.tooltip());
    // plan 366: the tray icon's own dot (redrawn only when there comes to be unread mail, or none)
    if (this.tray && was !== (text !== "")) this.tray.setImage(text ? this.deps.icons.unread : this.deps.icons.plain);
  }

  /** a window was just painted again: it carries the overlay too */
  windowShown(): void {
    if (this.unread) this.deps.setOverlay(true, t("desktop.tray.unread", { count: this.unread }));
  }

  /** the last window closed and Terno keeps running: said once per profile */
  closedToTray(): void {
    if (this.deps.noteShown()) return;
    this.deps.markNoteShown();
    this.deps.notify(t("desktop.tray.note.title"), t("desktop.tray.note.body"));
  }

  stop(): void {
    this.tray?.destroy();
    this.tray = null;
  }

  private tooltip(): string {
    return this.unread ? `Terno: ${t("desktop.tray.unread", { count: this.unread })}` : "Terno";
  }
}

/**
 * A filled circle as BGRA pixels (nativeImage.createFromBitmap's layout), edges smoothed: the taskbar's unread dot.
 * `rgb`: 0xRRGGBB.
 */
export function dotBitmap(size: number, rgb: number): Buffer {
  const out = Buffer.alloc(size * size * 4);
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r);
      // coverage of the pixel by the circle, linear across its edge
      const a = Math.max(0, Math.min(1, r - d + 0.5));
      const i = (y * size + x) * 4;
      // premultiplied, as Skia (and so Electron) reads a bitmap
      out[i] = Math.round((rgb & 0xff) * a);
      out[i + 1] = Math.round(((rgb >> 8) & 0xff) * a);
      out[i + 2] = Math.round(((rgb >> 16) & 0xff) * a);
      out[i + 3] = Math.round(255 * a);
    }
  }
  return out;
}

/**
 * Plan 366: the tray icon with the unread dot in its corner (a Terno started at sign-in has no taskbar button to carry
 * one). `icon` is a size×size BGRA premultiplied bitmap (nativeImage.toBitmap()); the dot, a quarter of the icon wide
 * at its bottom right, sits in a clear ring cut from the icon so it reads on any tray colour. A new buffer.
 */
export function withDot(icon: Buffer, size: number, rgb: number): Buffer {
  const out = Buffer.from(icon);
  const r = size / 4;
  const ring = r + Math.max(1, size / 16);
  const c = size - r;
  const color = [rgb & 0xff, (rgb >> 8) & 0xff, (rgb >> 16) & 0xff, 255];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      const cut = Math.max(0, Math.min(1, ring - d + 0.5));
      if (cut === 0) continue;
      const dot = Math.max(0, Math.min(1, r - d + 0.5));
      const i = (y * size + x) * 4;
      for (let k = 0; k < 4; k++) out[i + k] = Math.round(color[k]! * dot + out[i + k]! * (1 - cut) * (1 - dot));
    }
  }
  return out;
}
