# Horizon theme carousel

> in this section we can show off a lot [Image: CleanShot 2026-12-11 at 15.53.27@2x.jpg; ref=image_4d12ef28-9531-4dec-8fba-3343d4869f47] , we can have like 22 pictures in a packed carrousel that's looks cool and you see right away there are a lot, and they can toggle between them, and show the actual themes.

Horizon (398) currently shares two looks with Lumen. Present all 24 registered color themes with the six real styles (15) as a large selected app screenshot, packed overlapping neighbors and a strip of selectable miniature screenshots. Show the actual theme name, mode and position, with previous/next, keyboard, swipe and enlargement. No autoplay. Keep non-script links to the real pictures. Use small derivatives for inactive previews and avoid loading 24 full windows. Localize the controls in English and Spanish. Keep Lumen and the mail app untouched.

Check coverage against the registry, screenshots, selection and wrapping, keyboard, mobile touch, both palettes, accessibility, and transfer behavior. Run the site build, lint, typecheck, render and targeted browser tests.

## Revisions after the Codex review

One slide per theme ID, distributed across all six designs. Share palette mappings with the checked app capture runner, including the Tokyo Night side of Solarized. Capture the missing GitHub pair and Monokai with the existing showcase tooling. Generate 384 px previews for the strip and neighboring windows, under 250 KB combined, and request only the selected large image. The links open full pictures without script. With script the center opens the selected theme in the existing lightbox.

## Code review and verification

The review found that a targeted capture regenerated unrelated thumbnails. The preview generator now filters by the same shot names as the capture runner. It also flagged initial transfer. Kept the gallery directly in HTML per the repository’s no-lazy-loading rule, gave its images low fetch priority and tested the 250 KB cap. The 24 previews total 188,096 bytes and the initial full-size request is Nord alone. Tests for priority and targeted regeneration failed before the fixes.

Inspected desktop and mobile light and dark screenshots, loaded every selection, and checked touch swipes, keyboard navigation, zoom, no-script links and English and Spanish accessibility. All 192 rendering tests and 18 targeted browser cases passed, along with lint, typecheck and the site build.
