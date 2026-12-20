# 508. Collapsed calendar counts

> when collapsed, have the amount inside in parenthesis like "Gern (2)", maybe make hte parenthsis content with less protagonism

## Design

The sidebar groups calendars by account (484, 498). A closed disclosure hides its calendars and currently gives no indication how many there are. Follow the existing disclosure state to show a smaller, regular-weight, muted parenthesized total immediately after the account name. Leave room for it when names truncate. Include shared and unchecked calendars. Keep expanded headings, standalone rows, menu labels and visibility behavior unchanged.

## Cost and tests

Read the length of the already grouped rows. No new state, queries or subscriptions. Extend the grouped account scenario to verify the collapsed total with one calendar unchecked and its disappearance on expansion. Inspect light and dark screenshots and run the scenario across designs.

## Revisions after the Codex review

Use the shared disclosure trigger’s open attribute, as its chevron does. Keep the count from shrinking beside the truncating name and check the narrow sidebar with a demo label. A collapsible group with one calendar shows (1). A standalone calendar has no disclosure and gets no count.

## Review and verification

Code review found no issues. Both scenarios passed across all six designs. Inspected the normal and 200 px wide sidebars in light and dark mode, including the collapsed state absent from the standard rating set. The count, demo label and chevron stay visible. Lint, web typecheck and four grouping tests passed.
