# A Christmas palette for Terno: proposals

## The owner's request (verbatim)

> i want to have a christmass theme for the client, i want to see 5 proposals from you, neon and astra for that theme palette of christmass

Three designers (Opus, Neon, Astra) each make **5 Christmas palettes** for the desktop client. 15 in all.

## What a palette is in Terno (read the code, don't guess)

- Colours live only in palettes: `packages/ui/src/themes/registry.ts`. A design (style) is typography, shape and density and holds no colour (AGENTS.md → Designs). So a Christmas theme here is a **palette pair**, one light and one dark, that a person picks in Settings → Appearance like Nord or Dracula. No decorations, pictures, snow or motion: colour only.
- Each palette declares 22 base tokens (`BASE` in registry.ts) and 8 category colours (rose, amber, lime, emerald, cyan, brown, violet, slate). `derive()` fills in the rest: row inks, the tint, the ring, the link, `unread-ink`, every `cat-*-ink`, the menu highlight… Read `derive()` before you pick values, so you know what you're steering.
- Look at the existing palettes in registry.ts, especially `atelier-light` and `GRAPHITE_DARK` (the default style's light and dark today) for how restrained a Terno palette is: near-white or near-black grounds, one accent, hairlines rather than boxes.
- What each token paints, in the mock: `background`/`pane` the reader and list, `sidebar` (and the derived `shell`) the window's ground and sidebar, `sidebar-accent` the selected Inbox, `row-selected` the open conversation's row, `row-hover` a hovered row, `muted` count chips and person chips, `primary` the Send button, the switch, the caret (and, at chroma ≥ 0.1, links and the AI colour), `unread` the dots and "24 unread", `star` the star, `destructive` Discard, `success` "Saved", `popover` the menu, `accent` menu and badge fills.

## Rules from the owner (decided; don't propose against them)

- Minimal, premium, Apple-Mail-like. A palette that reads as a novelty skin (candy stripes everywhere, saturated red ground) won't ship. Christmas should be felt in the hue choices and their balance, while mail stays easy to read all day.
- Every text pair holds WCAG AA (4.5:1 text, 3:1 UI) in light and dark; the render script checks the same pairs the app's tests do. A proposal with any failing pair isn't done.
- Dark mode is the theme, not the clock: the dark palette is the same idea at night, not a different idea.
- Unread must stay findable at a glance; the unread colour shouldn't sit near any category colour's hue (account diamonds and category dots use the category colours).
- Proposals must be **different ideas, told apart from across the room**: different grounds, different accent roles, different moods (not five red-and-green variations of one layout of hues).

## How to make one

Each proposal is one JSON file in **your folder**, `docs/design/desktop/explore/christmas/<you>/NN-short-name.json`:

```json
{
  "name": "Short name",
  "idea": "One or two sentences: the mood, and where Christmas shows.",
  "light": { "tokens": { "background": "1 0 0", "…": "all 22 base tokens" }, "cats": ["rose", "amber", "lime", "emerald", "cyan", "brown", "violet", "slate"], "overrides": {} },
  "dark":  { "tokens": { … }, "cats": [ … ], "overrides": {} }
}
```

Values are as in registry.ts: oklch `"L C H"` or `"L C H / 15%"`, or `#hex`. `overrides` is optional (any derived token, as registry.ts does for a few). `_baseline/00-atelier.json` is today's Atelier written this way: copy it as a start.

Render and check (from the repo root):

```sh
pnpm --filter @terno/backend-dev exec tsx /Users/Luis/projects/emailclient/docs/design/desktop/explore/christmas/render.mts <you>
```

It writes `<you>/NN-name.html`, `<you>/shots/NN-name-{light,dark}.png` (the Atelier split view: sidebar, Inbox, a conversation, an open reply with Send, a menu) and `<you>/checks.md`, every failing contrast pair. Open the PNGs, look at them, and fix what's off (a selection you can't see, a ground that's tiring, an accent that shouts) until checks.md says AA for every pair in both modes.

Don't change `template.html`, `render.mts`, any other folder, app code or git (no commits). Work only in your folder.

## Your report (your last message)

For each proposal, in order: the name, the idea in one sentence, its key colours (ground, accent, unread, selection) in words, what makes it Christmas without being a costume, the risk, the checks.md result, and the two PNG paths. Then say which one you'd ship and why, in two sentences.
