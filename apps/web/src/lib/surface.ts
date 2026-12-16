// Plan 475: the window's two surfaces, Mail and Calendar. Switching keeps Mail laid out under Calendar (app.tsx), so the
// switch itself only moves focus: into the surface shown, and back to where it was in Mail.

import { t } from "@terno/i18n";
import { announce } from "~/lib/announce";
import { getApp, setApp, shownSurface, type AppState } from "~/state/app";

/** where focus was in Mail when Calendar came up, given back when Mail does */
let mailFocus: Element | null = null;

/** Mail or Calendar (Calendar only while it's on); focus goes into the surface shown, and back to where it was in Mail. */
export function setSurface(surface: AppState["surface"]): void {
  const s = getApp();
  if (surface === "calendar" && s.settings?.calendarEnabled !== true) return;
  if (shownSurface(s) === surface) return;
  if (surface === "calendar") mailFocus = document.activeElement;
  setApp({ surface });
  announce(t(surface === "calendar" ? "calendar.surface.shown" : "calendar.surface.mailShown"));
  requestAnimationFrame(() => {
    if (surface === "calendar") document.querySelector<HTMLElement>("[data-calendar-focus]")?.focus({ preventScroll: true });
    else if (mailFocus instanceof HTMLElement && mailFocus.isConnected) mailFocus.focus({ preventScroll: true });
    if (surface === "mail") mailFocus = null;
  });
}

