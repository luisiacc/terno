# Horizon tour

> ok do all of those

Implement the eight approved review items on Horizon (398, 403, 407–409). Start the hero at partial visibility on laptops, keep its still opening, and generate one tighter phone rendition from the same real Inbox and What matters captures. Preserve replay, zoom and reduced motion. Change the phone action to Get Terno for desktop. Add a provider strip, then What matters, draft, follow-ups, Ask, People, a three-point privacy section, themes, a compact everyday feature grid and agent integrations. Use the approved positive headings and end with the evening landscape. Keep the pricing and FAQ, platform chooser and privacy links. Localized English and Spanish, no main checkout, product or deployment changes.

Reuse local brand assets and landscape, one video per view, no new dependencies. Verify both languages, desktop and phone hierarchy, laptop playback, privacy copy, no overflow, light and dark, gallery and downloads. Run site build, typecheck, lint, render and relevant browser tests.

## Revisions after the Codex review

Start when a quarter of the frame is visible at 1280×720, retaining the midpoint for Draft and Ask. Below 640 CSS px the hero action leads to the desktop link, and the film moves from the same full static poster to closer views. Wider orientations use the existing standard or UHD cut. Zoom reuses the playing stream. Keep Lumen independent. Use Gmail, Outlook, iCloud and IMAP, six everyday features (offline search, unlimited accounts, archive, categories and rules, snippets, shortcuts) and ridges.webp in evening blue. Emphasize voice, threads, asking the inbox, context and customization in the new headings.

The provider marks are local copies of the [Gmail product mark](https://www.gstatic.com/images/branding/productlogos/gmail_2026/v2/web/192px.svg), [Outlook touch icon](https://res.cdn.office.net/assets/mail/pwa/v1/pngs/apple-touch-icon.png) and [iCloud touch icon](https://www.icloud.com/system/icloud.com/2642Build35/favicons/default-favicon-light-180x180.png). IMAP uses the shared mail glyph. The adjacent text names each provider.

## Code review and verification

Review caught text overlapping as phone subjects became actions, stale framing after rotation, and a missing synced-mail qualifier in the offline search claim. Separated the exit and entrance, reselected framing across the phone breakpoint (after closing the lightbox if open), and clarified both languages. Added tests for the delivered frame, rotation and replay, and synced search. The former phone file failed the transition check. Inspected the corrected frame in both modes.

Built 116 pages. Site typecheck, lint and 192 unit tests passed. The full browser pass had 105 successes and three existing waitlist skips. After layout adjustments 20 targeted browser tests passed. After review fixes 17 targeted tests passed including the two new video cases. Verified at 320, 390, 1280, 1366 and 1440 CSS pixels across the layout and playback checks, with English, Spanish, light and dark screenshots. The desktop hero starts without scrolling at 1280×720 and 1366×768.
