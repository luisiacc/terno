// Fills the repeated parts: the Quadrant mark (<i data-q>), the keyboard (<div data-kbd>), a voice wave (<div data-wave>).
const Q = '<path d="M4 12A8 8 0 0 1 12 4V12H4Z"/><path d="M12 12H20A8 8 0 0 1 12 20V12Z"/><circle cx="17.5" cy="6.5" r="1.85" fill="currentColor" stroke="none"/>';
const keys = (s) => [...s].map((c) => `<span class="k">${c}</span>`).join("");
const KBD = `<div class="krow">${keys("qwertyuiop")}</div><div class="krow">${keys("asdfghjkl")}</div><div class="krow"><span class="k w">⇧</span>${keys("zxcvbnm")}<span class="k w">⌫</span></div><div class="krow"><span class="k w">123</span><span class="k w">☺︎</span><span class="k space">space</span><span class="k w">return</span></div>`;
document.addEventListener("DOMContentLoaded", () => {
  for (const el of document.querySelectorAll("i[data-q]")) el.outerHTML = `<svg class="aim ${el.className}" viewBox="0 0 24 24" aria-hidden="true">${Q}</svg>`;
  for (const el of document.querySelectorAll("[data-kbd]")) { el.classList.add("kbd"); el.innerHTML = KBD; }
  for (const el of document.querySelectorAll("[data-wave]")) {
    el.classList.add("wave");
    el.innerHTML = Array.from({ length: 44 }, (_, i) => {
      const h = 6 + Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.37)) * 44 * (0.35 + 0.65 * Math.sin((i / 43) * Math.PI));
      return `<span style="height:${h.toFixed(0)}px"></span>`;
    }).join("");
  }
});
