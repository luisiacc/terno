# Terno link previews

> this is how our og image for twitter looks lets imporve it and make sure its used as og image normally and also for twitter, give me 5 proposals for the og image

Plan 97 crops a dark inbox into og.jpg. X relies on Open Graph fallback and its lower-left title covers the mail. Compare five 1200×630 compositions using local brand assets at feed scale. Use the recommended design as a reversible default, with a new static URL shared by OG, X and structured data, localized alt text and explicit Twitter image metadata. Replace the old crop generator. Verify prerendered pages, asset size and dimensions, site checks and overlay clearance. No runtime requests on page load, deployment or changes to app screens.

## Revisions after the Codex review

All routes inherit one image, including articles and previews. Use the shots directory's existing one-day cache and retain og.jpg for old links. Give the card dedicated localized metadata outside the screenshot catalog. Regenerate independently with `pnpm --filter @terno/site shots:social`. Check the tags and schema across rendered pages and fetch the built asset through the local Worker.

The five directions are a centered brand over the inbox, a dark 43-to-3 example, the editorial tagline, the wordmark alone and stacked account windows. Choose the first for clear branding and a visible product in both languages. The X overlay covers only secondary UI.

## Code review and verification

Codex found no actionable bugs. Checked all five previews with a simulated title on light and dark feeds. Fixed the generator's background height after comparing the export. The local Worker served the final 90,499-byte 1200×630 JPEG. Site typecheck, lint, build, 192 unit tests and the targeted Playwright check passed. Live crawler caches were outside this local check.
