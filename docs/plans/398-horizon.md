# Horizon homepage

> ok lets go with Horizton, but i think we are lacking some sections that were in the original design, we need to add those as well, also i think the subtitle needs better wording, we want to push the 'what matters' and the ability to see onlyh the 3 that need you from 43 unread, but lets go with horizon compeltely and make those adjustments

## Existing work and approach

Plan 397's local Horizon has a centered mixed-type headline, blue mountain panorama, one call to action and an abbreviated tour. Promote that visual design into the Letter home slot, keeping its route ID and shared tokens for secondary pages. Retire the local exploration server and unused proposals on this branch. Preserve the ordinary site, Worker and secondary routes. No deployment.

Use the 43-to-3 Thread example (377) on the ridges so the art matches the new bilingual subtitle. Link the secondary hero action to What matters. Place the existing platform chooser and phone copy, provider support and pricing note immediately after the picture. Keep the complete content sequence and interactive illustrations from 341, 367 and 378 including search, agents, What matters, privacy, all four Pro features, designs, archive, pricing, FAQ and final downloads. Use alternating two-column features and wide windows, stacked on phones. Keep the public page light and the design preview responsive to the system.

## Checks

Test the subtitle, navigation, picture density, complete sequence and controls in both languages. Typecheck, lint, site rendering and Worker-backed Playwright, inspect desktop and phone screenshots in light and dark. Reuse responsive shots, fonts and the 150 KB local landscape. No extra JS, tracking or app changes.

## Revisions after the Codex review

Scope all styling to Horizon. Use dedicated catalog entries and preserve Lumen's ordering. Check the hero actions, actual copy and illustration, platform notes after the hero, 1088 px image cap, local landscape delivery, dark preview, mobile copy and Spanish agent controls. Keep the wide People and What matters windows, paired themes and alternating detail panels in reading order.

## Code review and verification

The first browser run and code review caught missing navigation shortcuts. Restored FAQ at 320 px, GitHub from 380 px and Privacy from 640 px, with Download inside the navigation. The test now checks the actual destinations on both homepages, including the 640 px case that lacked Privacy. The rendering test also caught a pixel-based mobile image gutter. The picture and its responsive image hint now use the same rem spacing.

Site typecheck and lint passed. Both site rendering suites passed (191 tests). The Worker browser suite passed 88 tests with three waitlist skips for the released Windows build. The four navigation, responsive image and hero scenarios passed again after the final gutter change. Inspected the full page, both preview schemes, mobile and Spanish.
