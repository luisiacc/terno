# Account addresses in Add calendar

> we need to show the email associated if the account name isnot the email

## Design

The account picker in plan 499 uses the account name resolved by plan 484. A custom name alone makes it difficult to tell where a new calendar will live. In both the menu and the selected value, show the associated email in secondary text when it differs from the displayed name, ignoring surrounding whitespace and case. Keep the existing single label for local calendars without an account and when the label is already the address. Use the shared select and the existing scoped parents, joined to loaded accounts by account ID. Keep the selected calendar ID, eligibility, subscription and provider behavior unchanged.

## Verification and cost

Cover custom names, email-only labels, selection and calendar creation, inspect the dialog in both modes, and run the relevant Calendar tests, typecheck and lint. The modal is outside the main-screen rating set. No new strings, network work, storage, or changes to other pickers.

## Revisions after the Codex review

Keep the secondary address local to this select. Preserve label-based typeahead, the deletion prompt and ID-based selection. Let long names truncate before the email and expose full text on hover. Verify email-only labels, the disabled single-account trigger and both menu and trigger alignment.

## Review and verification

The code review found no issues. Both targeted scenarios passed in all six designs, including a case-only email match, a long custom name, switching accounts and a Space with one eligible account. Inspected the open picker in light and dark mode. Four calendar grouping tests, web typecheck and lint passed.
