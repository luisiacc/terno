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
