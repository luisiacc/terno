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
  const from = document.activeElement;
  if (surface === "calendar") mailFocus = from;
  // a sequence begun on one surface (g) isn't finished on the other
  setApp({ surface, pendingKeys: null });
  announce(t(surface === "calendar" ? "calendar.surface.shown" : "calendar.surface.mailShown"));
  requestAnimationFrame(() => {
    // a key pressed before this frame may have put focus somewhere already (c: the new event's title): it stays there
    const at = document.activeElement;
    if (at !== null && at !== from && at !== document.body && at.isConnected && at.closest("[inert]") === null) return;
    if (surface === "calendar") document.querySelector<HTMLElement>("[data-calendar-focus]")?.focus({ preventScroll: true });
    else if (mailFocus instanceof HTMLElement && mailFocus.isConnected) mailFocus.focus({ preventScroll: true });
    if (surface === "mail") mailFocus = null;
  });
}

