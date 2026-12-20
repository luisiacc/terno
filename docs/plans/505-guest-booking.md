# Guest booking page

> i think this ui can be improve,d it looks very plain , needs to look more premium and clean

The screenshot shows the private booking link in the standalone guest service from plan 500. The current page stacks identical full-width actions, raw zone text and the private-link warning. A single click can release a reservation.

## Design

Keep the isolated, no-build HTML guest page and its paired English and Spanish strings. Put the reservation first with a calendar date tile, readable local time and zone, and a clear pending or confirmed state. Group alternate times by local date and make selection distinct from committing a move. Put cancellation last with a deliberate confirmation. Keep the private link guidance, expiry and release consequences where they matter. Carry the same typography and spacing through the first request, empty and error states. Support small screens, dark mode, keyboard, and reduced motion.

## Verification and scope

Use the local service with synthetic slots for browser coverage of requests, approval, moving and cancelling, empty states, locale and narrow layouts. Inspect both color schemes, run the existing booking tests, lint and typecheck. The isolated guest page is outside the main-screen rating set. Bound rendering to the existing 64 slots, with no polling or external resources. Keep the publication protocol, organizer workflow, storage and hosting unchanged. No real bookings, notifications or deployment.

## Revisions after the Codex review

Use the existing native controls and a native confirmation dialog. Show both intervals and explain that a move releases the old time and needs fresh approval. Return focus on dismissal. Protect in-flight actions, replace stale choices on conflict and preserve typed email. Distinguish a completed change followed by a failed refresh from a rejected change. Provide private link copying on explicit click and explain that no email is sent.

Group sorted times in the guest's local zone. Include end dates for overnight intervals and offsets for repeated hours. Suppress moves after the start. Keep cancellation available without alternatives and omit the email input without openings. Keep the 24-hour or start-time explanation separate from publication expiry. Serve the repository brand mark and stylesheet as explicit local assets.
