# Plan 345: a lighter blue for the icon

- **Status:** built.
- **Request (verbatim):** "i think our icon now needs to change maybe , if we clai mto be calmed, we can't have a super blue background in teh icon" … "i'd like to see the initial blues but with lighter blues" … "v2 cornflower looks likea disabled blue" … "ok i like Clear, lets go with that"

## What the owner chose

The mark stays: the white T over the envelope at 45 %, on plan 19's tile. Only the brand blue moves (the tile's, and the blue mark's in `terno-mark-blue.svg`), from `#2F5BFF` to **Clear, `#3A86FF`** (`oklch(0.64 0.2 260)`): lighter, at full chroma, so it reads as calm rather than disabled. Rejected on the way: paper, ink, yellow and gold tiles, new marks (letterpress t, sealed envelope, horizon), and greyed blues (Cornflower `#6688F5` looked disabled). Sky blues lighter than Clear (`#309CFC`) or a gradient were set aside because a light sky tile with a white envelope comes close to Apple Mail's icon.

## What changes

- `brand/`: the blue in `terno-icon.svg`, `terno-lockup.svg`, `terno-lockup-white.svg` and `terno-mark-blue.svg` (the mark drawn in blue on light grounds keeps the brand blue: `#3A86FF` is 3.48:1 on white, its 35 % envelope about 1.5:1, the same role as before; a logo is exempt from WCAG's non-text contrast).
- `pnpm brand` regenerates everything derived from them (plan 19): the `.icns`, the macOS 26 `Assets.car` and `icon.icon`, the dev Dock PNG, the web's favicons, touch and manifest icons, `mark.generated.ts`, and `brand/generated.json`'s hashes.
- Hand copies of the icon, which nothing generates: the site's `parts/logo.tsx` and `public/` favicons (byte copies of the web's), and the OAuth page's inline icon with its blue glow (`packages/mail/src/oauth-page.ts`).

## Out of scope

- **Blue as a UI colour.** The site's links, buttons and focus rings, and the films' "Terno blue" accent, stay `#2F5BFF`: they carry text and need its contrast (`#3A86FF` under white text is 3.48:1, below AA for body text). The icon's blue and the UI's blue are separate colours from now on.
- The Pro welcome page's inline icon (plan 343) is on `t3/pro-paid-page`, not on main; it takes the new blue when it lands.

## Tests

`packages/ui/src/brand/brand.test.ts` (text outputs byte for byte, source and binary hashes) and the OAuth page's unit tests. Visual check: the generated icons rendered in light and dark.

## Codex's code review

Four points, all in the docs, folded in: the contrast figure (3.48:1, not 3.6:1, and a logo needs none), the blue mark changing too (said above), and plan 19's note naming the old blue (it now points here). The fourth, `launch_videos_guidelines.md` still naming `#2F5BFF` for the end card's mark, is left to the films' owner: that file has uncommitted work in progress, and it mirrors the films' own STYLE.md.
