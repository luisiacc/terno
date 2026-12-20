# 504. Availability and meeting popovers

> these views need improvment, the first needs a better design and better hierarchy and organization of that information so look way cleaner and not look like homework and a bunch of fields.
>
> the 2nd one needs better hierarchy and organization, looks kind of messed around
>
> have fable and opus and yourself work on that ui to improve it, and select the one our testers prefer

## Existing flow

Plans 500 and 503 share the finder between Calendar and Mail. Its scheduling controls push openings below the fold. Guests and rooms mixes availability reads and changes that notify guests. The ordinary demo has no connected organizer. Test the remote-only states with the existing synthetic fixtures.

## Decision

Compare anonymous, order-balanced interactive alternatives with the eight simulated Calendar testers. Pick the most first choices separately for each panel, using task completion then second choices for ties. Keep a visible date, duration, time zone, destination and scope. Disclose less frequent filters and keep exclusions, blockers and unknown availability visible. Give the event panel a time, clearly distinguish guests from rooms, keep check and notify separate and name the provider before any lookup. Preserve provider eligibility and the existing explicit send boundary.

## Checks and cost

Exercise discovery, filter changes, opening selection and insertion, invalidation on edits, restricted accounts and organizer actions in Playwright. Check screenshots in both modes, long text, keyboard names and both catalogs. Run targeted tests, lint, typecheck and applicable visual gates. Use the shared primitives. Keep the six-slot page, bounded queries and zero work when closed. No new network calls, scheduling logic changes, real sends or deployment.

## Revisions after the Codex review

Fable, Opus and Codex each get the same sample slots, two guests and a busy room. Rotate anonymous labels and count only completed trials. The comparison uses isolated HTML prototypes alongside the demo because the demo cannot access provider schedules. For production checks, override Calendar service methods in a test fixture only. Verify that checking includes existing attendees and never submits an organizer command. Clear stale results when the interval, addresses or open session change. Show the proposed interval including the date and zone, and retain all-day semantics.

Keep non-default constraints visible on reopening. Verify Calendar's destination, buffer and single-slot behavior separately from Mail's multi-page selection and insertion at the caret. The standard Calendar rating captures neither open popover. Capture both directly and check that default results fit on a compact screen.

## Prototype selection

Fable, Opus and Codex supplied anonymous HTML alternatives with identical sample intervals, one unknown guest and a busy room. All eight simulated users finished. Dev, Lin, Rhea and Sofia chose Fable's visible buffer and directly editable time controls. Jon and Maya chose Opus's compact summary. Elena and Omar chose Codex's persistent constraints. All eight chose Fable's separate meeting review. The preference applies to prototypes. No live provider or delivery was tested.

The implementation keeps the winning controls compact and keeps the account and gap visible while checking availability. Times are grouped by day. A click still starts a Calendar event, while Mail keeps multiple selections across pages. Guest lookup is optional. The second panel uses differentiated status icons from Opus, keeps unknowns visible during review and allows arbitrary rescheduling. Existing attendees are shown without unsupported removal actions. Only an explicit request searches known schedules for a later opening on that day, until 6 PM local time. The review precedes the existing organizer command. No automatic provider lookup or notification was added.

## Changes after code review

- The event projection can omit people and roles. Review says the provider updates all attendees and shows the known names and proposed changes. It makes no assertion about prior delivery. Tests check the review text and the absence of premature writes.
- The later-time calculation compares feed freshness to the real clock, intersects entire open intervals before selecting a time, and rounds partial minutes up. Unit cases cover future dates, stale feeds, a tight mid-slot opening, missing schedules and a boundary 45 seconds after the minute.
- Availability checks permit 20 addresses. Organizers can add 19 guests per update. Tests check that these limits remain independent and that both the old and new intervals include the year.
- A Relief run lost focus after checking again, letting Escape close the event underneath. Use the shared button's focus-preserving loading state and assert focus before dismissal.

## Verification

Both scheduling scenarios passed in all six designs. The Relief scenario also passed three consecutive runs after the focus fix. All 63 targeted unit and design checks passed, along with typecheck and lint. Inspected compact light and dark captures of both panels, including the Spanish Outlook flow. Provider checks used synthetic fixtures only. The main-screen rating set omits both open panels, so this comparison used the eight prototype sessions and direct screenshots.
