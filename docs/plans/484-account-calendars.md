# 484. Calendars grouped by account

## Request

> lets do that and make sure the demo and demoai commands have 1 account with 3 calendars inside, so we can see how it looks

## Existing behavior

Plans 475, 476, 482 and 483 cover provider sync, both demo editions, scheduling and the floating editor. Provider calendars already have independent IDs, access and visibility. The sidebar and event picker flatten them. The demo seed maps three simulated Google accounts to one local calendar each and leaves one local iCloud calendar.

## Design

Group scoped desktop and web calendars by account ID. Expand each account by default, keep primary first, and separate shared and subscribed calendars using stored access. Collapse only hides the list. Each calendar keeps its visibility control, color and a read-only indicator where needed. Keep standalone calendars usable. Distinguish duplicate account names and calendar names in the picker and detail card. Group eligible event destinations without changing permissions, default selection or sync behavior. Use Terno's existing palette with distinct fallback colors within an account.

Add two offline children to Acme Studio, a writable project calendar and a read-only shared calendar. Keep the three simulated accounts and the existing events. Give both additions their own events across the demo weeks. Version the Google seed independently, reuse the original clock, preserve edits, deletions, visibility and disabled profiles, and make retries idempotent. Use stable local identifiers without remote connections or notifications.

## Tests, cost and scope

Verify both editions, upgrades, offline behavior, partial imports, writable destinations, grouping, collapse, read-only state and independent visibility. Inspect light and dark screenshots and run focused tests, typecheck, lint and Calendar rating. Group once per calendar/account change with bounded work, no idle activity or schema changes. No phone redesign, booking pages, Tasks, new provider requests or calendar creation UI.

## Revisions after the Codex review

Restore simulated IDs even on a disabled launch and defer seed writes. Resolve each simulated calendar by its stable sync ID. Keep the original completion flag separate from the child upgrade. Mark the shared child as a reader and test server-side write refusals. Use one shared and subscribed section for non-owner provider access, since the store cannot distinguish those two cases. Expose that classification separately from writability. Resolve colors before filtering for display or eligible destinations. Preserve the default calendar order for creation. Exercise duplicate names, keyboard collapse, visibility and picker permissions in addition to the two editions and their existing counts.

## Revisions after the code review

- Resolve demo roles by the fixture addresses for both editions and both corpora. Removing Personal no longer redirects Acme Studio’s children to Freelance. A legacy profile with Calendar disabled keeps its original local access until an enabled launch.
- Give same-named siblings distinct labels, including collisions with the generated primary label. Keep the selected value clear of the picker chevron for long names. Keep a single owned calendar in one row when its name already identifies the account.
- Reuse the event destination list while typing unless eligibility changes. A test covers 100 calendars.
- The calendar suite also exposed a timing issue when Done commits an invalid guest on blur. Report validity in the layout phase so the event form keeps the address. The existing regression test failed eight consecutive runs before this fix and passed eight after it.

## Verification

161 focused unit tests, 32 Calendar browser tests and 9 mail recipient browser tests passed. Typechecks for core, backend, web and i18n and repository lint passed. Inspected the sidebar and picker in light and dark. Verified three calendars and independent event visibility in isolated Electron profiles with the demo and demoai clocks. These checks did not use real profiles or paid AI.

The existing localization scan still reports 228 strings in unchanged site copy and demo-calendar.ts. The Calendar rating run on the initial grouped UI used the standard single-calendar fixtures. Codex rated the five styles 7–7.5 overall, below 9, citing issues including truncation in narrow week views. Claude’s quota prevented all five reports. The UI gate remains open. The multi-calendar examples were checked separately in the desktop and browser runs.
