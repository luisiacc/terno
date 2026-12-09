/** What the renderer last applied: the native theme, the window background and whether the sidebar shows vibrancy. */
export interface Appearance {
  themeSource: "system" | "light" | "dark";
  /** opaque #rrggbb */
  background: string;
  vibrancy: boolean;
  /** plan 366: the theme's text, opaque #rrggbb: Windows' window buttons are drawn in it (only Windows sends it) */
  foreground?: string;
}

/**
 * Whether the window shows the native sidebar vibrancy: macOS only, when the
 * renderer's theme allows it (none saved yet: yes), and never when the OS asks
 * for reduced transparency, whatever the renderer last sent.
 */
export function windowVibrancy(isMac: boolean, a: Pick<Appearance, "vibrancy"> | null, reduceTransparency: boolean): boolean {
  return isMac && !reduceTransparency && (a?.vibrancy ?? true);
}

/**
 * Validates an appearance message from the renderer (or appearance.json).
 * The window background must be opaque: `#rrggbbaa` (or `#rgb[a]`) is
 * accepted and its alpha dropped, so one translucent token can't make main
 * ignore the whole message. Anything else is refused.
 */
export function parseAppearance(value: unknown): Appearance | null {
  const v = value as Partial<Appearance> | null;
  if (!v || typeof v !== "object") return null;
  if (v.themeSource !== "system" && v.themeSource !== "light" && v.themeSource !== "dark") return null;
  if (typeof v.vibrancy !== "boolean") return null;
  if (typeof v.background !== "string") return null;
  const background = opaqueHex(v.background);
  if (!background) return null;
  // plan 366: optional (macOS and Linux never send it, an older appearance.json hasn't it); a bad one is dropped alone
  const foreground = typeof v.foreground === "string" ? opaqueHex(v.foreground) : null;
  return { themeSource: v.themeSource, background, vibrancy: v.vibrancy, ...(foreground && { foreground }) };
}

/** `#rgb[a]` or `#rrggbb[aa]` as opaque `#rrggbb` (the alpha dropped); anything else null */
function opaqueHex(value: string): string | null {
  let hex = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3,4}$/.test(hex)) hex = `#${Array.from(hex.slice(1, 4), (c) => c + c).join("")}`;
  if (/^#[0-9a-f]{8}$/.test(hex)) hex = hex.slice(0, 7);
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
}

/**
 * Plan 366: Windows draws its own minimise, maximise and close over Terno's top band (the Window Controls Overlay): no
 * bar of their own (transparent), their glyphs in the theme's text, as tall as the panes' title bands (`--pane-bar`,
 * the line the Mac's traffic lights sit on). macOS and Linux keep their title bars exactly as before.
 */
export const WINDOW_CONTROLS_HEIGHT = 52;

export function windowFrame(platform: NodeJS.Platform, a: Pick<Appearance, "foreground"> | null, dark: boolean) {
  if (platform === "darwin") return { titleBarStyle: "hiddenInset" as const };
  if (platform !== "win32") return { titleBarStyle: "default" as const };
  return { titleBarStyle: "hidden" as const, titleBarOverlay: titleBarOverlay(a, dark) };
}

/** The overlay's colours: none behind the buttons, their glyphs in the theme's text (the mode's default before one is known). */
export function titleBarOverlay(a: Pick<Appearance, "foreground"> | null, dark: boolean) {
  return { color: "#00000000", symbolColor: a?.foreground ?? (dark ? "#ececee" : "#1c1d22"), height: WINDOW_CONTROLS_HEIGHT };
}
