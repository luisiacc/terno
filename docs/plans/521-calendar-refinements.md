# 521. Calendar visual review follow-up

> lets fix all of them and run the visual ratings again, also sow me a video with the changes

The follow-up to the ten Calendar reports in 518 covers all six screens. Plans 483, 487, 491 and 509 already provide an anchored editor with autosave, progressive rows, recurrence decisions and reminder shortcuts. Plans 503 and 513 cover invitations, defaults and availability.

- Keep the existing draft and save paths. Make unsaved creation discard explicit, keep invitation state/actions visible and resurface outstanding guest updates. Check successive undo against revision checks. Align populated content and hide empty extras behind one Add action. Clarify scheduling units, zones and lead times. Bound the card between toolbar/day headers and notices, preserving position through scope decisions.
- Give small screens a narrower sidebar. Separate mini-month browsing from selection. Clarify today and time labels, short targets and title priority in Week and Month. Collapse Day's repeated list initially. In List keep the location near the title, extend rules, mark now and soften past items. Use virtual row indices for arrow navigation and native Enter.
- Add device preferences for destination, duration, reminder, first weekday and new-event time zone. Respect scope, permissions and explicit draft choices. Improve switch and placeholder contrast, contain Escape in Rename, and preview imported events locally with bounded output.
- Verify with focused unit tests, Calendar Playwright scenarios including light/dark screenshots and axe, lint, type checks, code review and the Calendar rating and gate scripts. Record a narrated synthetic walkthrough. Preserve virtualization, idle behavior, platform controls and bilingual labels. No schema changes, deployment, real profiles, sends or changes to provider protocols.

## Revisions after the Codex review

Check Undo with an advancing clock and only rebase an exact predecessor after restoration. Keep explicit account and span choices ahead of device preferences, refresh week ranges together, and exclude preferences from exports and sync. Keep active or invalid inputs mounted. Use measured collision padding and reserve room for Undo. Surface outstanding updates without fetching every displayed event. Compose Rename's existing key handler. Keep Day's optional agenda useful as a progress view, preserving the toggle and event context menus. Test focus across virtual rows, typed drafts, short windows, and import cancellations. The five rated screens combine Day and Month.
