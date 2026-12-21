# 526. Calendar at laptop sizes

> lets fix the remaining issues and run the visual ratings again

Plan 525 and its ten rating reports flag loss of names and times in small Week and Month, a long expanded inspector, invitation actions appearing late and weak state contrast in dark mode. The existing event layout owns time geometry and the invitation state machine owns saving, prompting and delivery.

## Design

- Keep meaningful start times beside Month titles, put longer titles into spare space, and protect overlapping Week labels with compact time cues and a full on-focus or hover description. Increase event definition, including short events. Keep actual time positions, keyboard access, full accessible names and the Calendar sidebar.
- Keep editor context and the active section in the viewport. Show invitation status and an explicit action when a valid guest is entered, including before leaving the field. Reuse existing save, scope and explicit send behavior. Avoid automatic notification and provider changes.
- Clarify dark switches, day group separation and discoverability of defaults. Follow the project's keyboard focus policy and token scale.

## Tests and scope

Exercise the relevant interaction and geometry checks across designs and both modes. Inspect synthetic captures, run unit tests, lint, type checks, read-only code review and a full Calendar rating and gate. Use bounded DOM work with no polling or per-event observers. No new scheduling features, changes to delivery rules, global redesign, live data or sends.

## Revisions after the Codex review

Keep the 19 px Month slot and Week duration bounds, the mounted Tooltip trigger, List item sizes and the existing motion and focus policies. Use a compact localized clock with an explicit period outside the hour grid. Keep existing switch tokens and improve state identification with text and a track edge. An unsaved guest action must be local-only, validate the complete field and title, remain mounted through blur, delegate to save-before-send and never continue through a scope decision. Preserve partial, queued and retry states. Bound expansion without scrolling the trigger away as the user opens it. Exercise those cases with the synthetic test backend.

## Implementation and code review

Week retains the title and an accessible description when the clock will not fit. Compact Month rows use a localized short start and List separates each day. The event editor exposes existing reminders directly and retains space below the disclosure for low events. The shared popover passes through the positioning library's optional sticky behavior. Only Calendar's side placement opts in. Calendar settings show switch state in words and the week start in the defaults summary.

The read-only review found seven issues. An initial save now checks the returned recipients against the list approved at Send, just like later saves. The action stays in place on mouse-down while a long guest field is expanded. Empty and organizer-only unsent drafts no longer offer Send, and cancellation updates remain available. Each editing session owns its pending send. Unsent and changed invitations use a polite status, with alerts reserved for delivery problems. Removing the last reminder returns keyboard focus to scheduling. Day gives short, overlapping titles priority over a full time range crossing noon. Client and web tests cover those paths with synthetic accounts.

## Verification

All 69 Calendar browser tests passed across the configured designs. The 19 focused unit suites passed (233 tests), along with lint and the web, client, UI and i18n type checks. Inspected light and dark screenshots of the editor at the bottom of the window, invitations, compact views and settings. The initial low placement still clipped the first control because the arrow kept the card tethered. The opt-in sticky positioning passed the new viewport assertions. The long-list test now types real delimiters and looks up the organizer of the event's calendar in the synthetic fixture.

The full Calendar round on 75b85546e produced ten valid reports from Claude and Codex. Mean overall was 7.38/10. The gate failed with 623 of 630 scores under 9. The local report is at `/tmp/terno-scratch/cal526/rating/summary.md`.

The raters still found cramped labels and split words in compact Week, inconsistent time placement in Month, hidden options in short windows and weak dark control contrast in Relief. One concrete issue is a tradeoff in the existing 24 px target. At 48 px per hour it reserves half an hour for a 15-minute appointment. A 9:31–9:46 appointment can therefore share columns with a 10:00 event despite the free gap. This concerns the grid and collision layout only. Separate painted duration and click bounds would need coverage for adjacent events, resize and dragging empty time. The round also reported a drag with another editor open sometimes producing no draft. That interaction was not independently reproduced.
