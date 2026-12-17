# 488. Gmail signature import menu

## Request (verbatim)

> this ui needs improvement, lets do a pass of ui rating here and do its fixes

The screenshot shows Settings → Signatures with Import from Gmail open. Plans 351 and 487 describe the import and its sources. Plan 158 describes the rating.

## Current behavior

Every Gmail primary and verified alias gets a menu action. The popup is sized to the trigger with a 14 rem minimum. Every row repeats the action before the address in a fixed 28 px row. Labels that need two lines collide with adjacent choices. A shared alias has an even longer label that includes its owner.

## Design and scope

Add a focused signature import set to the existing independent rating harness. Freeze the same fictional Gmail identities for each launch. Capture the unchanged menu first, then address findings in the menu and its trigger using Terno's BoardUI dropdown. Give each choice a distinct target, keep the address easy to identify and retain the owning Gmail account for ambiguous addresses. Bound the surface to the available space and make every long or duplicate address readable. Keep direct import with one source, keyboard access, localized copy, and the existing import semantics. No live Gmail, provider, account setup or unrelated Settings changes.

## Verification and cost

Use the same light, dark and compact window evidence on each revision. Check the rating and gate. Run the affected unit and Playwright tests, including accessibility, keyboard, overflow, multiple accounts, same-address aliases and choosing the right source. Check the web build across designs, typecheck and lint. No new idle work or provider requests. Keep display work linear in the number of available senders.

## Revisions after the Codex review

- Override both width and row height in this picker. Preserve the shared dropdown defaults. Keep the existing import name and pass the chosen mailbox and optional alias through unchanged.
- Include shared and long addresses in a single frozen two-account seed. Check the identities before shooting the real menu. Include the trigger, open menu and narrow keyboard state. Register the set in capture, freeze and the independent hands-on brief. A focused run can guide changes. The full gate still requires both raters, all five designs and a second passing round.
- Exercise the portaled popup with axe, check the actual text bounds, select by keyboard and verify the requested identity with a test provider. Keep the single-source shortcut.

## Rating and implementation

- The Lumen baseline on 0370f2d12 scored 4 overall, 3.5 for UI and 4.5 for UX from Codex. Claude reached its weekly limit. The baseline captured six real menu choices in a demo profile. Wrapped labels collided, the final address clipped, and identical aliases lost their owners in the overlap. The keyboard search matched the action prefix.
- The trigger now states the action once. The menu sizes to the address list within the available width. A target grows to contain all of its text, even a 60-character unbroken domain label. Account names and Terno's account marks group choices when multiple mailboxes and aliases coexist. Each shared alias also names its mailbox inside the target. Keyboard matching uses the address. Single-address import, saved signature names and account-specific defaults retain their previous behavior.
- In both light and dark modes, the first browser regression failed on the actual text bounds before the fix. A later axe check found that a spoken separator differed from the visible owner line. The address and owner now read as one phrase. The related From field's saved unavailable address keeps foreground ink on the value itself, leaving field placeholders alone.

## Code review and tests

The independent review found three coverage gaps. Standalone capture timed out waiting for a signature. It now uses the same default seed as the full run and produced all six shots in a clean demo launch. A count could miss a missing Studio entry or a shared alias on the wrong mailbox. The evidence now checks each address and owner in order, with negative tests. The geometry test was skipped in design projects unless explicitly requested. Its design tag now includes the actual open menu in light and dark accessibility checks on every style, with provider behavior checked once.

## Second pass

Codex rated the first redesign on 4f27b3276 at 8.5 in Lumen, Atelier and macOS, and 8 in Graphite and Relief. Claude's weekly quota prevented its reports. The gate failed. The hands-on pass caught a selection dropping keyboard focus out of Settings, and several raters lost sight of the trigger after keyboard cancellation.

- Adopt the shared button's loading state. Its leading spinner keeps the button's width and leaves it focusable through a slow request. The missing-signature message names the selected address in English and Spanish. A successful import opens the editor with its name focused. Playwright reproduced both focus failures before the fix and now covers the slow, empty and successful results.
- Show the open state through the chevron and menu highlight. A soft fill identifies the trigger when a keyboard user returns with Escape after typeahead. The focus ring still follows plan 54. A small vertical mark in the gutter identifies the current menu row without relying on a subtle change of fill. Owner lines use the same type size as the addresses in a quieter weight and color.
- Comparing light and dark shots exposed a flex gap that moved inactive addresses 8 px. The new alignment assertion failed at 8 px before the mark was taken out of flow. The group label and each choice now share one text edge. Keep the common settings action row and shared popover palette consistent with the rest of Terno.

## Review of the keyboard changes

The follow-up code review found three more problems, reproduced in the browser before fixing them.

1. A slow import could take focus from Settings search. The confirmation was still present when returning to Signatures and focused the name again. Consume the focus request once, only when the trigger's removal has left focus on the page. If the person started editing another signature in the meantime, keep that editor and save the import in the background. Tests exercise search typing, tab navigation and continued editing during a delayed request.
2. When two mailboxes shared an address, an empty result omitted the chosen mailbox. Show both addresses in the localized response, with equal space above and below it. The test checks both languages with a signature on only one of the two mailboxes.
3. Composing a menu trigger over a button replaces the button's slot name. The spinner then missed the leading icon's sizing rule and the button moved 1.28 px. Give a spinner replacing an icon the same size and ink directly. The test compares the widths before and during the request. Light and dark captures cover the busy and empty states.

## Review of the revised menu

Codex scored the menu at c04537d94 at 9 overall in Lumen, macOS and Graphite and 8.5 in Atelier and Relief. UX reached at least 9 across these five styles. The gate still had 18 scores below 9 and all five Claude reports missing.

All five reviewers associated import with the individual signature instead of the collection. This repeated finding changed the earlier decision to retain the action row in the card. Put New signature and Import from Gmail together in the settings group's footer, clear of the existing signatures and their Edit/Delete buttons. Keep the group searchable and the explanatory text below the actions. The regression caught the old position with one existing signature. The dark menu now uses the deeper popover shadow and a more distinct edge. Account headings lead each group in semibold and the secondary lines step down one size. Plan 54 keeps the Tab-only focus ring.

## Preserving import feedback

A final review caught feedback disappearing when an editor replaced the action row during an import. The pending request and its outcome now belong to Signatures. Going into an editor and back while Gmail is still responding leaves the trigger busy. Failures, skipped pictures and empty results are reported on the list without replacing the active editor. All three regressions failed against the earlier version before passing with the change.

## Focused Lumen check

At 1fcc11897, Codex rated Lumen 9 overall, 8.5 for UI and 9 for UX, with placement at 9.5 and feedback at 9.5. This is the last rated revision. The focused run had four scores below 9, including app UI, hierarchy, density and clarity. The two-rater gate remains open. Claude had reached its weekly limit, so the later checks used Codex alone.

In response, the two creation targets are both 32 px tall and the heading and divider take less vertical space. The owner on a highlighted row is brighter in dark mode. The connected address now carries a localized Primary label in each group. This identifies the account while keeping the address selectable, without repeating the same address in the heading, first row and shared alias. Tests reproduced the previous 28 px trigger and missing primary designation. The final mock mailbox was captured again in the real Electron app in light and dark modes at both sizes.

## Verification

At 35cae8561, all 153 focused unit tests and 30 Playwright cases passed. The browser run covered the signature picker, Send As, signature editing, Settings search and follow-ups in all six designs, including light and dark axe checks of the menu. Workspace typechecking and lint passed. Provider responses were simulated. No live inbox was used. The last refinements were checked with the standalone capture and regression tests and have no independent score of their own.
