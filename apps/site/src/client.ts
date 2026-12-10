/**
 * The only script terno.app runs (plan 97): the page is complete HTML without it. It sends the waitlist in place
 * instead of navigating, and says how it went in the form's live region.
 */

for (const form of document.querySelectorAll<HTMLFormElement>("form[data-waitlist]")) {
  const status = form.querySelector<HTMLElement>("[data-status]")!;
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const label = button.textContent ?? "";
  const message = (s: string) => form.querySelector(`[data-message="${s}"]`)?.textContent ?? "";
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
    button.disabled = true;
    button.textContent = form.dataset.sending ?? label;
    let outcome = "error";
    try {
      const res = await fetch(form.action, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(data) });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      outcome = json.ok ? "thanks" : (json.error ?? "error");
    } catch {}
    button.disabled = false;
    button.textContent = label;
    status.textContent = message(outcome);
    status.dataset.outcome = outcome === "thanks" ? "ok" : "error";
    if (outcome === "thanks") form.querySelector<HTMLInputElement>("input[type=email]")!.value = "";
  });
}

// /download/linux/: a command's copy button copies it, shows a check for a moment and says so to screen readers
for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
  const status = button.parentElement?.querySelector<HTMLElement>("[data-copy-status]");
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
    } catch {
      return;
    }
    button.dataset.copied = "";
    if (status) status.textContent = button.dataset.copiedLabel ?? "";
    clearTimeout(timer);
    timer = setTimeout(() => {
      delete button.dataset.copied;
      if (status) status.textContent = "";
    }, 1600);
  });
}

// pricing's buttons (parts/pricing.tsx `GetButton`): the Mac's choice of downloads without this (plan 359); on Linux a
// link to the Linux packages in its place and the Mac's choice below; on a phone the closing's downloads, whose first
// action is a link to copy (plan 341, the twelfth round). Plan 367: once the page offers Windows (`a[data-get=windows]`,
// only when it ships), Windows' link on Windows, and the line below names the other two computers (`data-others`).
// A narrow window counts as a phone too (the places to download show it only the link to copy, styles.css), so the
// phone's test comes first, and it's applied again whenever the window crosses that width (Codex review, plan 367)
const agent = navigator.userAgent;
const narrow = matchMedia("(max-width: 639px)");
const handheld = /Android|iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
const computer = document.querySelector('a[data-get="windows"]') && /Windows/.test(agent) ? "windows" : /Linux|X11/.test(agent) ? "linux" : "mac";
const choosers = [...document.querySelectorAll<HTMLDetailsElement>('details[data-get="mac"]')];
const windowsLinks = [...document.querySelectorAll<HTMLAnchorElement>('a[data-get="windows"]')];
// each as the page has it, the Mac's case, to return to
const primaries = [...document.querySelectorAll<HTMLAnchorElement>('a[data-get="primary"]')].map((a) => ({ a, href: a.getAttribute("href")! }));
const others = [...document.querySelectorAll<HTMLAnchorElement>('a[data-get="other"]')].map((a) => ({ a, href: a.getAttribute("href")!, text: a.textContent ?? "" }));
function showGet() {
  const os = handheld || narrow.matches ? "phone" : computer;
  for (const chooser of choosers) chooser.hidden = os !== "mac";
  for (const a of windowsLinks) a.hidden = os !== "windows";
  for (const { a, href } of primaries) {
    a.hidden = os === "mac" || os === "windows";
    a.href = os === "phone" ? (document.getElementById("get") ? "#get" : "#download") : os === "linux" ? (a.dataset.linux ?? href) : href;
  }
  for (const { a, href, text } of others) {
    a.parentElement!.hidden = os === "phone";
    if (a.hasAttribute("data-others")) a.textContent = (os === "windows" ? a.dataset.windowsLabel : os === "linux" ? a.dataset.linuxLabel : text) ?? text;
    else {
      a.href = os === "linux" ? (a.dataset.mac ?? href) : href;
      a.textContent = os === "linux" ? (a.dataset.macLabel ?? text) : text;
    }
  }
}
showGet();
narrow.addEventListener("change", showGet);

// the header's Download (data-nearest): the page's downloads nearest to what's on screen, not always the top's
const blocks = [...document.querySelectorAll<HTMLElement>("[data-downloads]")];
for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-nearest]")) {
  a.addEventListener("click", (e) => {
    if (blocks.length < 2) return;
    const middle = innerHeight / 2;
    const near = blocks.reduce((best, b) => (Math.abs(b.getBoundingClientRect().top - middle) < Math.abs(best.getBoundingClientRect().top - middle) ? b : best));
    e.preventDefault();
    history.replaceState(null, "", `#${near.id}`);
    near.scrollIntoView({ block: "start" });
  });
}

// a menu (<details data-menu>: a header's, the Mac's downloads) works without this; with it, Esc and a click anywhere
// else close it, and so does Tab leaving it (plan 359: an open panel would hide what focus moved to under it)
const menus = [...document.querySelectorAll<HTMLDetailsElement>("details[data-menu]")];
for (const menu of menus)
  menu.addEventListener("focusout", (e) => {
    const next = (e as FocusEvent).relatedTarget as Node | null;
    if (menu.open && next && !menu.contains(next)) menu.open = false;
  });
document.addEventListener("click", (e) => {
  for (const menu of menus) if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
});
document.addEventListener("keydown", (e) => {
  const menu = menus.find((m) => m.open);
  if (e.key !== "Escape" || !menu) return;
  menu.open = false;
  menu.querySelector("summary")?.focus();
});

// screenshots (parts/shot.tsx): the light/dark switch and the enlarged view; their tools show once this runs
document.documentElement.classList.add("js");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
// a page pinned to light (plan 341: every live page) shows light pictures whatever the system says
const pinned = document.documentElement.dataset.scheme;
const shownMode = (shot: HTMLElement) => shot.dataset.show ?? (pinned === "light" ? "light" : document.documentElement.dataset.design === "midnight" || systemDark.matches ? "dark" : "light");
const syncShot = (shot: HTMLElement) => {
  const mode = shownMode(shot);
  for (const b of shot.querySelectorAll<HTMLButtonElement>("button[data-show]")) b.setAttribute("aria-pressed", String(b.dataset.show === mode));
};
const shots = [...document.querySelectorAll<HTMLElement>("[data-shot]")];
shots.forEach(syncShot);

// a frame bigger than what shows of it (a peek's stage hides its window's bottom): the
// tools move in to stay at the bottom right of the visible part (CSSOM, which the CSP allows)
function placeTools() {
  for (const shot of shots) {
    const tools = shot.querySelector<HTMLElement>(".site-shot-tools");
    const frame = tools?.offsetParent;
    if (!tools || !frame) continue;
    const box = frame.getBoundingClientRect();
    let right = Math.min(box.right, document.documentElement.clientWidth);
    let bottom = box.bottom;
    for (let el = frame.parentElement; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (style.overflowX !== "visible") right = Math.min(right, r.right);
      if (style.overflowY !== "visible") bottom = Math.min(bottom, r.bottom);
    }
    const inset = (hidden: number, name: string) => {
      if (hidden > 0) tools.style.setProperty(name, `${Math.round(hidden + 10)}px`);
      else tools.style.removeProperty(name);
    };
    inset(box.right - right, "--tools-right");
    inset(box.bottom - bottom, "--tools-bottom");
  }
}
placeTools();
let placing = 0;
addEventListener("resize", () => {
  cancelAnimationFrame(placing);
  placing = requestAnimationFrame(placeTools);
});
systemDark.addEventListener("change", () => shots.forEach(syncShot));

const lightbox = document.querySelector<HTMLDialogElement>("dialog[data-lightbox]");
const big = lightbox?.querySelector<HTMLImageElement>("[data-lightbox-img]");
// a double-click opens it with the first click; the second, landing on the backdrop, mustn't close it
let openedAt = 0;
function enlarge(shot: HTMLElement) {
  if (!lightbox || !big) return;
  const img = shot.querySelector<HTMLImageElement>(`img[data-mode="${shownMode(shot)}"]`);
  if (!img) return;
  big.src = img.dataset.full ?? img.currentSrc;
  big.alt = img.alt;
  openedAt = performance.now();
  lightbox.showModal();
}
lightbox?.addEventListener("click", (e) => {
  // the close button always; anywhere but the picture once the opening click (or double-click) is over
  const onClose = (e.target as Element).closest("[data-close]");
  if (onClose || (e.target !== big && performance.now() - openedAt > 400)) lightbox.close();
});
// Esc closes it whatever happened before (the browser's own handling can need a second press after a double-click)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && lightbox?.open) {
    e.preventDefault();
    lightbox.close();
  }
});
lightbox?.addEventListener("close", () => big?.removeAttribute("src"));

document.addEventListener("click", (e) => {
  const target = e.target as Element;
  const shot = target.closest<HTMLElement>("[data-shot]");
  if (!shot) return;
  const mode = target.closest<HTMLButtonElement>("button[data-show]");
  if (mode) {
    e.preventDefault();
    shot.dataset.show = mode.dataset.show;
    syncShot(shot);
  } else if (target.closest("button[data-zoom]") || (target instanceof HTMLImageElement && target.parentElement === shot)) {
    e.preventDefault();
    enlarge(shot);
  }
});
