# Christmas for Terno, round 2: the Christmas tree

## The owner's words (verbatim)

Round 1 (the request): "i want to have a christmass theme for the client, i want to see 5 proposals from you, neon and astra for that theme palette of christmass"

Round 1 was 15 restrained palettes (`../opus`, `../neon`, `../astra`, gallery in `../gallery`): one accent on white or near-black, a red unread dot. The owner's verdict:

> i don't like any of them , i want the christmass tree experience green and red, maybe even some kind of graphics with a small adorned christmass on the sidebar popping out

So round 1 was too timid. Read that as:
- **Green and red, both plainly there.** Evergreen green and berry/ornament red, the colours of a decorated tree, with gold as the third. You should know it's Christmas from across the room. A white window with one green button is what was rejected.
- **A small decorated Christmas tree drawn in the sidebar, "popping out"**: ornaments, a star on top, maybe lights or a garland. It has presence (it pops out of the sidebar: overlapping an edge, peeking from the bottom, breaking the frame…), but it's small and it never covers a control or text.
- Still a mail app people read all day: the reading pane and the list stay readable and calm enough to work in. The festive weight goes to the chrome (sidebar, window ground, selection, Send, unread, star), not behind the text of an email.

## How the mock-up works

Read `../BRIEF.md` first: what a palette is (`packages/ui/src/themes/registry.ts`, `derive()`), the JSON format, the render command, the contrast checks. What's new this round:

- **The sidebar can have its own ground.** `sidebar` paints the sidebar and the window's ground (`shell` is derived from it), so a deep green sidebar in light mode is possible. Its words then need their own inks: set `overrides` for `sidebar-foreground`, `sidebar-glyph`, `sidebar-accent-foreground`, and put tokens the app doesn't have yet in `"extra"`: `sidebar-muted` (the Categories/Accounts headings, counts and the kbd hints in the sidebar) and `sidebar-count` (the Inbox's unread count on the selected row). With `sidebar-muted` set, the check holds the sidebar to those inks instead of the page's. `extra` is per mode, beside `tokens`.
- **`decor`** (top level, beside `name`): `{ "css": "…", "html": "…" }`. `html` goes into a flex box in the sidebar between "Add account" and "Ask your mail" (`.decor`, `position: relative`, fills the free height); `css` is added to the page, so you can place the tree anywhere around the sidebar (absolute, overlapping the list pane's edge, peeking from the bottom…) and style the rest of the chrome (a garland line, ornament-shaped unread dots, a ribbon on the selected row…). Draw the tree as inline SVG you write yourself: no images, no fonts, no external files. Colour it with `var(--…)` tokens where you can (both modes then follow) and say which few colours are its own.
- Read `../template.html` for the class names (`.side`, `.nav.on`, `.row.sel`, `.row .ud`, `.send`, `.star`, `.pane`…). Don't edit it or `../render.mts`.

## Rules that still hold

- Every text pair AA in light and dark (render's checks.md). A failure is not done.
- No motion at rest: Terno does no work while idle, so no twinkling or animation. Static art only.
- The AI mark stays Quadrant; no emoji in the chrome; icons stay as they are.
- Dark mode is the same tree at night, not a different idea.
- Unread stays findable at a glance.
- Proposals must be **different ideas, told apart from across the room**: a different tree (drawing style: flat paper-cut, geometric, hand-drawn line, tiny pixel, embroidered…), a different place it pops out, and a different balance of green and red (green sidebar with red accents, red with green, deep forest window…). Not one tree in three colours.

## The task

Make **3 proposals** in **your folder**, `docs/design/desktop/explore/christmas/round2/<you>/01-…json` to `03-…json`, render them:

```sh
pnpm --filter @terno/backend-dev exec tsx /Users/Luis/projects/emailclient/docs/design/desktop/explore/christmas/render.mts round2/<you>
```

Open every PNG (light and dark) and fix what's off: the tree cut off or covering something, alignment with the sidebar's rows, a ground that's tiring, unread lost, contrast. Iterate until checks.md is AA in both modes and the tree looks like something a premium app would ship for December. Work only in your folder; no app code, no git.

## Your report (your last message)

For each proposal: the name, the idea in one sentence, the green/red/gold roles, the tree (style, where it pops out), what the app would need to ship it (new tokens, a sidebar art slot…), the risk, checks.md's result, and the two PNG paths. Then which one you'd ship and why, in two sentences.
