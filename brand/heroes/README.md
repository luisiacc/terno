# Heroes

Composed pictures of the app in several designs and color themes, laid out from the site's real shots
(`apps/site/public/shots/`). Each folder holds the page (`index.html`), the rendered picture (`hero@2x.webp`, 3200 px
wide, transparent outside its rounded corners) and a few lines on the idea (`NOTES.md`).

`08-swatch-fan` is the GitHub README's picture. The others are kept for later uses (press, the site, launch posts).
They came from one brief, made by Claude (01–04), Codex (05–07) and Gemini (08–10), on 2026-12-08.

| | Idea |
| --- | --- |
| 01-spectrum | One window cut on a slant into four color themes, light to dark |
| 02-seam | Light and dark halves; Atelier straddles the seam with four designs behind |
| 03-plane | Sixteen windows on a tilted plane: every design and theme |
| 04-cascade | Six designs stacked on a diagonal, dark and light alternating |
| 05-olive-cascade | Four windows stepping down an olive field, Atelier light in front |
| 06-gallery | A large Luma dark window with three themes beside it |
| 07-drift | Four tilted windows in two offset columns |
| 08-swatch-fan | Light themes fanned left, dark right, behind an Atelier light and dark pair (README) |
| 09-editorial-sheet | A flat day/night grid of six windows |
| 10-tilted-stage | A 3D tabletop of light and dark windows around an Atelier pair |

## Rendering

    pnpm --filter @terno/site heroes                       # all of them
    pnpm --filter @terno/site heroes --only=08-swatch-fan  # a few

Run it after `pnpm --filter @terno/site shots` so the pictures show the app as it is now. The pages use the system font
(SF on macOS), so render them on a Mac. A page loads only local files: shared styles from `common.css`, and the shots
by relative path.
