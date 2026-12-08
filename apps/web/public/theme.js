// Runs before React (external file so the app's strict CSP allows it): paints
// the right mode, design, theme and motion before first paint from the appearance the
// app cached last time (lib/appearance.ts writes it; a test runs this file).
(function () {
  // Once: the keys from when the app was called Única ("unica:*") take their
  // Terno names, the default mailbox's pin included ("unica" is "terno" now).
  // A key already under its new name wins; the legacy one goes only once copied.
  function moveLegacyKeys(store) {
    try {
      var legacy = [];
      for (var i = 0; i < store.length; i++) {
        var k = store.key(i);
        if (k && k.indexOf("unica:") === 0) legacy.push(k);
      }
      for (var j = 0; j < legacy.length; j++) {
        var from = legacy[j];
        var to = from === "unica:storage:unica" ? "terno:storage:terno" : "terno:" + from.slice(6);
        if (store.getItem(to) !== null) continue;
        store.setItem(to, store.getItem(from));
        if (store.getItem(to) !== null) store.removeItem(from);
      }
    } catch {}
  }
  moveLegacyKeys(localStorage);
  try {
    moveLegacyKeys(sessionStorage);
  } catch {}

  try {
    var KEY = "terno:appearance";
    var html = document.documentElement;
    var MODES = ["system", "light", "dark"];
    var ID = /^[a-z0-9-]{1,60}$/;
    // the default themes' ids from when the app was called Única (@terno/core LEGACY_THEME_IDS)
    var LEGACY_IDS = { "unica-light": "terno-light", "unica-dark": "terno-dark" };
    // the same numbers-only grammar as @terno/core THEME_COLOR_RE
    var N = "(?:\\d+(?:\\.\\d+)?|\\.\\d+)";
    var COLOR = new RegExp("^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|oklch\\(\\s*" + N + "%?\\s+" + N + "\\s+" + N + "(?:deg)?\\s*(?:\\/\\s*" + N + "%?\\s*)?\\))$", "i");
    // plan 15: designs (@terno/core DESIGN_IDS) and the default's own palettes (plan 358: Atelier, @terno/core DEFAULT_DESIGN)
    var DESIGNS = ["macos", "atelier", "lumen", "luma", "graphite", "relief"];
    // plan 245: the fonts a style can be given (@terno/core FONT_IDS)
    var FONTS = ["system", "inter", "geist", "figtree", "instrument-sans"];
    // plan 248: or a family installed on the computer, "local:<name>", a plain name (@terno/core LOCAL_FAMILY_RE)
    // oxlint-disable-next-line no-control-regex -- a family's name refuses control characters
    var FAMILY = /^(?! )[^"'\\;{}<>\u0000-\u001f\u007f]{1,100}(?<! )$/;
    var DEFAULT = { v: 2, design: "atelier", light: "atelier-light", dark: "atelier-dark", vibrancy: { light: false, dark: false } };
    // plan 98: a new install's defaults (the backend's DEFAULT_SETTINGS); DEFAULT above is what older caches move to
    var FRESH = { design: "atelier", light: "github-light", dark: "github-dark" };
    var a = null;
    var cached = localStorage.getItem(KEY);
    try {
      a = JSON.parse(cached || "null");
    } catch {}
    if (!a || typeof a !== "object") {
      // v1 kept only the mode under unica:theme (terno:theme since the move above): convert it once
      var legacy = localStorage.getItem("terno:theme");
      // nothing cached at all (not a broken cache) and no v1 key: a new install, in the new defaults
      var base = cached === null && legacy === null ? FRESH : DEFAULT;
      a = { v: 2, mode: MODES.indexOf(legacy) >= 0 ? legacy : "system", design: base.design, light: base.light, dark: base.dark, motion: 75, vibrancy: DEFAULT.vibrancy };
      localStorage.setItem(KEY, JSON.stringify(a));
      localStorage.removeItem("terno:theme");
    } else if (a.v !== 2) {
      // a cache from before designs: everyone moves to the default style in its own colors (the backend does the same; its answer repaints anything else)
      a = { v: 2, mode: a.mode, design: DEFAULT.design, light: DEFAULT.light, dark: DEFAULT.dark, motion: a.motion, vibrancy: DEFAULT.vibrancy };
    }
    html.setAttribute("data-design", DESIGNS.indexOf(a.design) >= 0 ? a.design : DEFAULT.design);
    // in the font the style was given, so the first frame never draws in the style's own and swaps
    if (FONTS.indexOf(a.font) >= 0) html.setAttribute("data-font", a.font);
    else if (typeof a.font === "string" && a.font.indexOf("local:") === 0 && FAMILY.test(a.font.slice(6))) {
      html.setAttribute("data-font", "local");
      html.style.setProperty("--local-font", '"' + a.font.slice(6) + '"');
    }
    // plan 24: the layout (split, or the list full width), so the first frame has the right grid
    html.setAttribute("data-layout", a.layout === "list" ? "list" : "split");
    var mode = MODES.indexOf(a.mode) >= 0 ? a.mode : "system";
    var dark = mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    var m = dark ? "dark" : "light";
    var c = html.classList;
    if (dark) c.add("dark");
    else c.remove("dark");
    html.style.colorScheme = m;

    var custom = a.custom && a.custom[m];
    var id = custom ? custom.base : a[m];
    if (typeof id === "string" && Object.prototype.hasOwnProperty.call(LEGACY_IDS, id)) id = LEGACY_IDS[id];
    html.setAttribute("data-theme", typeof id === "string" && ID.test(id) ? id : dark ? DEFAULT.dark : DEFAULT.light);
    if (custom && custom.tokens) {
      for (var k in custom.tokens) {
        var v = custom.tokens[k];
        if (ID.test(k) && typeof v === "string" && COLOR.test(v)) html.style.setProperty("--" + k, v);
      }
    }

    var ms = [0, 50, 75, 100].indexOf(a.motion) >= 0 ? a.motion : 75;
    var reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    html.style.setProperty("--motion", ms + "ms");
    html.style.setProperty("--motion-fast", Math.round(ms * 0.66) + "ms");
    html.style.setProperty("--motion-base", ms + "ms");
    html.style.setProperty("--motion-slow", Math.round(Math.min(ms * 1.33, 100)) + "ms");
    html.setAttribute("data-motion", ms === 0 || reduced ? "off" : "on");

    if (window.ternoDesktop) {
      c.add("is-desktop");
      if (window.ternoDesktop.platform === "darwin") {
        c.add("is-mac");
        // reduced transparency (System Settings → Accessibility) turns the native vibrancy off too
        var opaque = matchMedia("(prefers-reduced-transparency: reduce)").matches;
        if (!opaque && (!a.vibrancy || a.vibrancy[m] !== false)) html.setAttribute("data-vibrancy", "");
      }
    }
  } catch {}
})();
