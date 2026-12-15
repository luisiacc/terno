// Builds the gallery of every designer's proposals: node docs/design/desktop/explore/christmas/gallery.mjs [round-dir] [out-dir]
// → <out>/index.html and <out>/shots/<who>-<file>-<mode>.jpg (the PNGs, made smaller with sips)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const round = join(here, process.argv[2] ?? ".");
const out = process.argv[3] ?? join(round, "gallery");
mkdirSync(join(out, "shots"), { recursive: true });
const ROUND2 = (process.argv[2] ?? ".") !== ".";
const TITLE = ROUND2 ? "Christmas tree themes for Terno" : "Christmas palettes for Terno";
const LEAD = ROUND2
  ? "Round two: the Christmas tree. Nine themes, three each from Opus, Neon and Astra, in evergreen, ornament red and gold, each with a small decorated tree drawn into the sidebar. Painted on the Atelier Inbox and an open conversation, and checked against the same contrast pairs as Terno's built-in palettes."
  : "Fifteen palettes, five each from Opus, Neon and Astra. Each is a light and dark pair you'd pick in Settings → Appearance, painted here on the Atelier Inbox and an open conversation with a reply, and checked against the same contrast pairs as Terno's built-in palettes.";
const WHO = [["opus", "Opus"], ["neon", "Neon"], ["astra", "Astra"]];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const css = (v) => (v.startsWith("#") ? v : `oklch(${v})`);
const SW = [["background", "Ground"], ["sidebar", "Sidebar"], ["primary", "Accent"], ["unread", "Unread"], ["star", "Star"], ["row-selected", "Selected"]];

const cards = [];
for (const [who, label] of WHO) {
  const dir = join(round, who);
  if (!existsSync(dir)) continue;
  const checks = existsSync(join(dir, "checks.md")) ? readFileSync(join(dir, "checks.md"), "utf8") : "";
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const p = JSON.parse(readFileSync(join(dir, f), "utf8"));
    const base = f.replace(".json", "");
    const section = checks.split(/^## /m).find((s) => s.startsWith(f)) ?? "";
    const pass = (section.match(/AA, every pair/g) ?? []).length === 2;
    for (const mode of ["light", "dark"]) {
      const png = join(dir, "shots", `${base}-${mode}.png`);
      if (existsSync(png)) execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "82", "-Z", "2000", png, "--out", join(out, "shots", `${who}-${base}-${mode}.jpg`)], { stdio: "ignore" });
    }
    const sw = (mode) => SW.map(([k, n]) => `<span class="sw" title="${n}: ${esc(p[mode].tokens[k])}"><i style="background:${css(p[mode].tokens[k])}"></i>${n}</span>`).join("");
    cards.push(`<article class="card" data-who="${who}">
  <header><span class="who">${label} · ${base.slice(0, 2)}</span><h2>${esc(p.name)}</h2>${pass ? '<span class="ok">AA in light and dark</span>' : '<span class="bad">Contrast fails</span>'}</header>
  <p class="idea">${esc(p.idea)}</p>
  <div class="swatches" data-mode="light">${sw("light")}</div><div class="swatches" data-mode="dark">${sw("dark")}</div>
  <a class="shot" data-mode="light" href="shots/${who}-${base}-light.jpg" target="_blank"><img loading="lazy" alt="${esc(p.name)}, light, on the Inbox and a conversation" src="shots/${who}-${base}-light.jpg"></a>
  <a class="shot" data-mode="dark" href="shots/${who}-${base}-dark.jpg" target="_blank"><img loading="lazy" alt="${esc(p.name)}, dark, on the Inbox and a conversation" src="shots/${who}-${base}-dark.jpg"></a>
</article>`);
  }
}

writeFileSync(join(out, "index.html"), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${TITLE}</title>
<meta name="claude:search" content="${ROUND2 ? "A gallery of nine Christmas tree themes for the Terno email client, three each from three designers: evergreen, red and gold palettes with a small decorated tree drawn in the sidebar, shown on the Inbox and conversation screen in light and dark, with swatches and a contrast check." : "A gallery of fifteen Christmas colour palettes for the Terno email client, five each from three designers, each shown on the real Inbox and conversation screen in light and dark, with swatches and a contrast check."}">
<style>
:root{color-scheme:light dark;--bg:light-dark(#f4f3f0,#151515);--card:light-dark(#fff,#1e1e1e);--ink:light-dark(#1d1c1a,#ededed);--ink2:light-dark(#5e5b53,#aaa);--hair:light-dark(#1d1c1a1f,#ffffff1c);--pick:light-dark(#1d1c1a,#ededed);--onpick:light-dark(#fff,#151515);--ok:light-dark(#2f6b3a,#7fcf8e);--bad:light-dark(#a3271c,#ff8a7a)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,"SF Pro Text",Inter,system-ui,sans-serif}
main{max-width:1320px;margin:0 auto;padding:32px 20px 64px}
h1{font:700 clamp(28px,4.5vw,44px)/1.05 -apple-system,"SF Pro Display",Inter,system-ui,sans-serif;margin:0 0 10px;letter-spacing:-.02em}
.lead{max-width:72ch;color:var(--ink2);margin:0 0 18px}
.bar{position:sticky;top:0;z-index:2;background:var(--bg);display:flex;flex-wrap:wrap;gap:10px;padding:10px 0;border-bottom:.5px solid var(--hair);margin-bottom:24px}
.seg{display:flex;background:var(--card);border-radius:9px;padding:3px;box-shadow:0 0 0 .5px var(--hair)}
.seg button{font:inherit;font-size:14px;border:0;background:none;color:var(--ink2);padding:5px 12px;border-radius:7px;cursor:pointer}
.seg button[aria-pressed=true]{background:var(--pick);color:var(--onpick)}
.seg button:focus-visible{outline:2px solid var(--pick);outline-offset:2px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,600px),1fr));gap:22px}
.card{background:var(--card);border-radius:14px;box-shadow:0 0 0 .5px var(--hair);padding:16px 16px 14px;display:flex;flex-direction:column;gap:10px}
.card header{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.card h2{font-size:19px;margin:0;letter-spacing:-.01em}
.who{font-size:12px;color:var(--ink2);order:-1;width:100%}
.ok,.bad{margin-left:auto;font-size:12.5px;font-weight:500}.ok{color:var(--ok)}.bad{color:var(--bad)}
.idea{margin:0;color:var(--ink2);font-size:14px}
.swatches{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--ink2)}
.sw{display:flex;align-items:center;gap:6px}.sw i{width:14px;height:14px;border-radius:4px;box-shadow:0 0 0 .5px var(--hair)}
.shot img{display:block;width:100%;height:auto;border-radius:9px;box-shadow:0 0 0 .5px var(--hair)}
.shot:focus-visible{outline:2px solid var(--pick);outline-offset:3px;border-radius:9px}
body[data-mode=light] [data-mode=dark],body[data-mode=dark] [data-mode=light]{display:none}
.card[hidden]{display:none}
</style></head>
<body data-mode="light"><main>
<h1>${TITLE}</h1>
<p class="lead">${LEAD}</p>
<div class="bar">
  <div class="seg" role="group" aria-label="Designer"><button aria-pressed="true" data-who="all">All</button>${WHO.map(([w, l]) => `<button aria-pressed="false" data-who="${w}">${l}</button>`).join("")}</div>
  <div class="seg" role="group" aria-label="Palette mode"><button aria-pressed="true" data-mode="light">Light</button><button aria-pressed="false" data-mode="dark">Dark</button></div>
</div>
<div class="grid">${cards.join("\n")}</div>
</main>
<script>
const pick = (group, btn) => group.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
document.querySelectorAll(".seg button[data-who]").forEach((b) => b.addEventListener("click", () => {
  pick(b.parentElement, b);
  document.querySelectorAll(".card").forEach((c) => (c.hidden = b.dataset.who !== "all" && c.dataset.who !== b.dataset.who));
}));
document.querySelectorAll(".seg button[data-mode]").forEach((b) => b.addEventListener("click", () => {
  pick(b.parentElement, b);
  document.body.dataset.mode = b.dataset.mode;
  document.documentElement.dataset.theme = b.dataset.mode;
}));
</script>
</body></html>
`);
console.log(`${cards.length} proposals → ${out}`);
