# Retire guest booking

> yeah lets remove the booking stuff then, we don't need that

## Existing behavior and decision

Plans 500, 503, 504 and 505 cover two workflows. Find a time can save a file of bookable slots and a standalone local service handles reservations. The same service also serves read-only calendar feeds created from separate roster exports. Terno will keep scheduling in Calendar and Mail.

## Scope

Remove the booking download, its warnings and translations, guest UI and API, reservation storage code, management commands and guest-only tests. Keep the read-only feed publisher in apps/calendar-feeds with the existing feed paths, receipt format and SQLite feed rows. Reject slot files and ignore old reservation records. Do not open, migrate or delete user data. Update active instructions. Leave historical plans in place with a pointer to this decision.

Keep personal and team availability, copy times, Mail insertion, the new event flow, buffers, room checks, invitations and calendar exports. No deployment or live provider work.

## Tests and cost

Exercise Calendar and Mail scheduling, inspect Find a time in light and dark, and run lint and typecheck. Test feed HTTP and storage, including replacement, expiration, revocation, rejected booking inputs and preservation of existing data. Keep feed limits, no new dependencies or idle work. Find a time is outside the main-screen rating set.

## Revisions after the Codex review

Keep publish, serve, revoke and purge for feeds only. Scope every SQLite lookup, update, cleanup and capacity check to roster payloads so that old IDs, tombstones and related records are left alone. Preserve receipt rollback and reject outdated replacements. Test old databases, empty feed replacements, removed guest endpoints and availability copying with its time zone. Retain create-on calendar selection and reserve-after buffers. Document the difference between local feed testing and subscribing by HTTPS.

## Verification

- Three Calendar and Mail scenarios passed with synthetic data, including the read-only export options, Copy times, guest schedule checks, draft insertion and creating a buffered event. Inspected Find a time in light and dark.
- All 88 focused calendar service, feed subscription and availability tests passed. Three standalone feed tests passed. Used a temporary database for an additional command-line check of publication, empty replacement at the same URL, rejection of retired actions, revocation and cleanup.
- Lint and typecheck passed. No deployment, user profile, live calendar or email was involved.

## Changes after code review

The review found no functional issues. Added the missing retirement link beside the historical booking limit in plan 503 and verified the local links in plans 500, 503 and 505.
