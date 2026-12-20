import { films } from "./media";
import { addWebAnalytics } from "./web-analytics";
/**
 * terno.app's own script (plan 97): the page is complete HTML without it. It sends the waitlist in place
 * instead of navigating, and says how it went in the form's live region.
 */

// plan 503: the page views, on the live site only
addWebAnalytics(document, location.hostname);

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
// (an iPad and an Android tablet in desktop mode say they're a Mac or a Linux PC: a touch-first screen gives them away)
const handheld = /Android|iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1) || (/X11; Linux/.test(agent) && matchMedia("(pointer: coarse)").matches);
const computer = document.querySelector('a[data-get="windows"], [data-os="windows"]') && /Windows/.test(agent) ? "windows" : /Linux|X11/.test(agent) ? "linux" : "mac";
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

// each place's downloads (parts/download.tsx `PlatformDownloads`, the owner 2026-12-11): the main button is the
// visitor's computer's, and the "Other systems" menu holds the rest; a phone or tablet keeps the page's (the Mac's)
const desktop = handheld ? "mac" : computer;
for (const el of document.querySelectorAll<HTMLElement>("[data-platforms] [data-os]")) {
  el.hidden = el.hasAttribute("data-other") ? el.dataset.os === desktop : el.dataset.os !== desktop;
}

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
// a stage (plan 479): the front's switch turns the pane behind it too, so the picture is one mode
for (const stage of document.querySelectorAll<HTMLElement>("[data-stage]")) {
  const [back, front] = [".shot-stage-back", ".shot-stage-front"].map((s) => stage.querySelector<HTMLElement>(`${s} > [data-shot]`));
  front?.addEventListener("modechange", () => {
    if (!back) return;
    back.dataset.show = front.dataset.show;
    syncShot(back);
  });
}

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
  const movie = shot.closest('[data-recording="flow"]')?.querySelector("video");
  if (movie && !movie.hidden && lightbox && big) {
    // Move the player itself. A second stream cannot seek on hosts without byte ranges.
    const slot = document.createComment("hero");
    const classes = movie.className;
    movie.replaceWith(slot);
    movie.className = "";
    movie.controls = true;
    movie.removeAttribute("aria-hidden");
    movie.setAttribute("aria-label", shot.querySelector("img")!.alt);
    big.hidden = true;
    lightbox.append(movie);
    openedAt = performance.now();
    lightbox.showModal();
    if (!movie.ended) void movie.play().catch(() => movie.focus());
    lightbox.addEventListener("close", () => {
      movie.controls = false;
      movie.className = classes;
      movie.setAttribute("aria-hidden", "true");
      movie.removeAttribute("aria-label");
      slot.replaceWith(movie);
      big.hidden = false;
    }, { once: true, capture: true });
    return;
  }
  const img = shot.querySelector<HTMLImageElement>(`img[data-mode="${shownMode(shot)}"]`);
  if (img) showPicture(img.dataset.full ?? img.currentSrc, img.alt);
}
function showPicture(src: string, alt: string) {
  if (!lightbox || !big) return;
  big.src = src;
  big.alt = alt;
  openedAt = performance.now();
  lightbox.showModal();
}
// The spaces between the hero windows look like backdrop. Sample only the clicked pixel.
function onClearSpace(image: HTMLImageElement, event: MouseEvent) {
  if (!image.getAttribute("src")?.startsWith("/shots/hero-") || !image.naturalWidth) return false;
  const bounds = image.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * image.naturalWidth / bounds.width;
  const y = (event.clientY - bounds.top) * image.naturalHeight / bounds.height;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data[3]! <= 1;
}

lightbox?.addEventListener("click", (e) => {
  // the close button always; anywhere but the picture once the opening click (or double-click) is over
  const onClose = (e.target as Element).closest("[data-close]");
  if (!onClose && performance.now() - openedAt <= 400) return;
  if (e.target instanceof HTMLVideoElement) return;
  if (big && e.target === big && !onClearSpace(big, e)) return;
  lightbox.close();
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
    shot.dispatchEvent(new Event("modechange"));
  } else if (target.closest("button[data-zoom]") || (target instanceof HTMLImageElement && target.parentElement === shot)) {
    e.preventDefault();
    enlarge(shot);
  }
});

// the AI tools' part (parts/agents-ask.tsx, plan 378): the next app's conversation every few seconds, Claude, ChatGPT,
// Gemini and round again, only while most of it is on screen and the tab is shown, and not at all for a reader who asks
// for less motion. Its foot's marks show their app's and stop the cycle for good (a reader's way to pause it, WCAG
// 2.2.2). The one leaving is marked `data-ask-out` for a moment, so it lifts away while the next rises; `data-ask-live`
// lets it move only from the first change on (styles.css)
const ASK_EVERY = 6000;
const ASK_OUT = 400;
const still = matchMedia("(prefers-reduced-motion: reduce)");
for (const ask of document.querySelectorAll<HTMLElement>("[data-ask]")) {
  const picks = [...ask.querySelectorAll<HTMLButtonElement>("button[data-ask-pick]")];
  const count = ask.querySelectorAll(".ask-chat").length;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let out: ReturnType<typeof setTimeout> | undefined;
  let seen = false;
  let held = false;
  let focused = false;
  const moving = () => seen && !held && !focused && !document.hidden && !still.matches && count > 1;
  const show = (i: number) => {
    const from = ask.dataset.ask!;
    if (from === String(i)) return;
    ask.dataset.askLive = "";
    ask.dataset.askOut = from;
    ask.dataset.ask = String(i);
    for (const b of picks) b.setAttribute("aria-pressed", String(b.dataset.askPick === String(i)));
    clearTimeout(out);
    if (!still.matches) out = setTimeout(() => delete ask.dataset.askOut, ASK_OUT);
    else delete ask.dataset.askOut;
  };
  const run = () => {
    clearTimeout(timer);
    timer = undefined;
    if (moving())
      timer = setTimeout(() => {
        if (!moving()) return;
        show((Number(ask.dataset.ask) + 1) % count);
        run();
      }, ASK_EVERY);
  };
  for (const b of picks) {
    b.disabled = false;
    b.addEventListener("click", () => {
      held = true;
      run();
      show(Number(b.dataset.askPick));
    });
  }
  // keyboard focus on its marks holds it, so what a mark says (pressed or not) doesn't change under the reader
  const group = picks[0]?.parentElement;
  group?.addEventListener("focusin", () => {
    focused = true;
    run();
  });
  group?.addEventListener("focusout", (e) => {
    if (group.contains((e as FocusEvent).relatedTarget as Node | null)) return;
    focused = false;
    run();
  });
  // at least half of it on screen (the observer also calls at 0, so it hears it leave)
  new IntersectionObserver(
    ([entry]) => {
      seen = entry!.intersectionRatio >= 0.5;
      run();
    },
    { threshold: [0, 0.5] },
  ).observe(ask);
  document.addEventListener("visibilitychange", run);
  still.addEventListener("change", run);
}

// The hero holds its last frame. The other demos return to their matching final screenshots.
for (const demo of document.querySelectorAll<HTMLElement>("[data-recording]")) {
  const shot = demo.querySelector<HTMLElement>("[data-shot]")!;
  const video = demo.querySelector("video")!;
  const replay = demo.querySelector<HTMLButtonElement>("figcaption button")!;
  let visible = false;
  const hero = demo.dataset.recording === "flow";
  const phone = hero ? matchMedia("(max-width: 639px)") : null;
  let phoneCut = false;
  let started = false;
  const stop = () => {
    video.pause();
    video.hidden = true;
  };
  const play = () => {
    if (still.matches) return;
    started = true;
    phoneCut = !!phone?.matches;
    const rendition = phoneCut ? "-phone" :
      hero && demo.getBoundingClientRect().width * devicePixelRatio > 1920 ? "-uhd" : "";
    const version = films[demo.dataset.recording as keyof typeof films];
    const src = `/shots/${demo.dataset.recording}-${shownMode(shot)}${rendition}.mp4?v=${version}`;
    if (video.getAttribute("src") !== src) video.src = src;
    else video.currentTime = 0;
    video.muted = true;
    void video.play().catch(() => { video.hidden = true; });
  };
  const update = () => {
    replay.hidden = still.matches;
    if (still.matches) {
      stop();
      if (hero) {
        started = false;
        if (lightbox?.contains(video)) lightbox.close();
      }
    } else if (lightbox?.contains(video)) {
      if (document.hidden) video.pause();
    } else if (!visible || document.hidden || lightbox?.open) {
      if (hero) video.pause();
      else stop();
    } else if (!started) play();
    else if (hero && video.paused && !video.ended) void video.play().catch(stop);
  };
  video.addEventListener("playing", () => { video.hidden = false; });
  if (!hero) video.addEventListener("ended", stop);
  video.addEventListener("error", stop);
  replay.addEventListener("click", () => {
    if (!visible) video.parentElement!.scrollIntoView({ block: "center", behavior: "instant" });
    play();
  });
  if (hero) {
    const changeMode = () => {
      stop();
      started = false;
      update();
    };
    shot.addEventListener("modechange", changeMode);
    if (!pinned) systemDark.addEventListener("change", changeMode);
    // Keep the native player intact during zoom. Reframe it once back in the page.
    const reframe = () => {
      if (started && !lightbox?.contains(video) && phone?.matches !== phoneCut) changeMode();
      else update();
    };
    phone?.addEventListener("change", reframe);
    lightbox?.addEventListener("close", reframe);
  } else {
    shot.addEventListener("click", stop);
    systemDark.addEventListener("change", stop);
  }
  still.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  // A laptop can show the top third of the hero before the first scroll.
  const threshold = hero ? .25 : 0;
  new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting && entry!.intersectionRatio >= threshold;
    update();
  }, { threshold }).observe(demo.querySelector(hero ? ".site-window" : "[data-midpoint]")!);
  update();
}

// Keep links and focus in place while the windows travel between them.
for (const gallery of document.querySelectorAll<HTMLElement>(".theme-gallery")) {
  const stage = gallery.querySelector<HTMLElement>(".theme-stage")!;
  const center = stage.querySelector<HTMLAnchorElement>("[data-selected]")!;
  const picks = [...gallery.querySelectorAll<HTMLAnchorElement>("[data-theme-id]")];
  const slots = [...stage.querySelectorAll<HTMLAnchorElement>("a")];
  const layout = slots.map(slot => ({
    slot, offset: Number(slot.dataset.offset ?? 0), sizes: slot.querySelector("img")!.sizes,
  }));
  const stopMoves = () => stage.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
  still.addEventListener("change", stopMoves);
  const midpoint = (rect: DOMRect) => rect.left + rect.width / 2;
  const wrap = (i: number) => (i + picks.length) % picks.length;
  let index = 0;
  let requested = 0;
  let revision = 0;
  picks.forEach((pick, i) => { pick.tabIndex = i === 0 ? 0 : -1; });
  const select = async (i: number) => {
    const turn = ++revision;
    const next = wrap(i);
    requested = next;
    if (next === index) return;
    const forward = wrap(next - index) <= picks.length / 2;
    const moves = layout.map(({ slot, offset, sizes }) => {
      const item = picks[wrap(next + offset)]!;
      const old = slots.find((entry) => entry.href === item.href);
      const previous = old?.querySelector<HTMLElement>(".site-window");
      const visible = slot.clientWidth > 0;
      const reuse = previous && visible === Boolean(old?.clientWidth);
      const frame = reuse ? previous : (slot.querySelector(".site-window")!.cloneNode(true) as HTMLElement);
      const image = frame.querySelector("img")!;
      // A detached clone cannot intersect the viewport before decode finishes.
      if (!reuse && visible) image.loading = "eager";
      if (!reuse || image.sizes !== sizes) {
        image.sizes = sizes;
        image.alt = item.title;
        const thumb = item.querySelector("img")!.src;
        image.srcset = Math.abs(offset) === 2 ? `${thumb} 384w, ${item.dataset.sources}` : item.dataset.sources!;
        if (!reuse) image.src = item.href.replace("@2x.webp", ".webp");
      }
      return { slot, item, frame, image, reuse, visible };
    });
    // A distant jump may need a new image. Keep the current caption and zoom target until it is ready.
    const target = moves.find(({ slot }) => slot === center)!;
    if (!target.reuse || !target.image.complete || !target.image.naturalWidth) {
      try {
        await target.image.decode();
      } catch {
        if (turn === revision) requested = index;
        return;
      }
      if (turn !== revision) return;
    }
    const positions = moves.map(({ frame, reuse, slot }) => ({
      from: reuse ? frame.getBoundingClientRect() : undefined,
      to: slot.getBoundingClientRect(),
    }));
    stopMoves();
    picks[index]!.tabIndex = -1;
    picks[index]!.removeAttribute("aria-current");
    index = next;
    const pick = picks[index]!;
    pick.tabIndex = 0;
    pick.setAttribute("aria-current", "true");
    gallery.querySelector(".theme-nav strong")!.textContent = pick.dataset.name!;
    gallery.querySelector(".theme-nav span")!.textContent = `${pick.dataset.meta} · ${index + 1} / ${picks.length}`;
    moves.forEach(({ slot, item, frame, visible }, position) => {
      const { from, to } = positions[position]!;
      slot.href = item.href;
      slot.replaceChildren(frame);
      if (still.matches || !visible || !to.width) return;
      const start = from?.width
        ? { transform: `translateX(${100 * (midpoint(from) - midpoint(to)) / to.width}%) scale(${from.width / to.width})`, opacity: slot === center ? .45 : 1 }
        : { transform: `translateX(${forward ? 5 : -5}%) scale(.96)`, opacity: 0 };
      frame.animate([start, { transform: "none", opacity: 1 }], { duration: 100, easing: "cubic-bezier(.25,.35,.25,1)" });
    });
  };
  for (const step of gallery.querySelectorAll<HTMLButtonElement>("[data-step]")) {
    step.hidden = false;
    step.addEventListener("click", () => select(requested + Number(step.dataset.step)));
  }
  gallery.addEventListener("click", (event) => {
    const link = (event.target as Element).closest("a");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link === center) showPicture(center.href, picks[index]!.title);
    else if (link.dataset.offset) select(index + Number(link.dataset.offset));
    else select(picks.indexOf(link));
  });
  gallery.addEventListener("keydown", (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const pick = picks.indexOf(event.target as HTMLAnchorElement);
    const from = pick < 0 ? requested : pick;
    const keys: Record<string, number> = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: picks.length - 1 };
    if (pick >= 0 && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      const columns = getComputedStyle(picks[0]!.parentElement!).gridTemplateColumns.split(" ").length;
      keys[event.key] = from + (event.key === "ArrowUp" ? -columns : columns);
    }
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    select(keys[event.key]!);
    if (pick >= 0) picks[requested]!.focus();
  });
  let startX: number | undefined;
  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") startX = event.isPrimary ? event.clientX : undefined;
  });
  stage.addEventListener("pointercancel", () => { startX = undefined; });
  stage.addEventListener("pointerup", (event) => {
    if (startX === undefined) return;
    const delta = event.clientX - startX;
    startX = undefined;
    if (Math.abs(delta) > 36) select(requested + (delta > 0 ? -1 : 1));
  });
}
