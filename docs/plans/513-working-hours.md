# 513. Working hours and daily availability

> yeah lets do those recommendations

The accepted recommendations were working hours per weekday in Calendar settings, new all-day events defaulting to Free with Busy available, a visual explanation of scheduling conflicts, and no booking schedules.

## Existing flow and design

Plans 504, 511 and 512 share Find a time in Calendar and Mail. It reads one bounded range with calendar and Space filters. Today a single workday span and weekends flag apply to every date. The palette uses the same free-time calculation. Preserve these controls by default. Add a device-local weekly preference in Settings → Calendar, with a switch and one start/end per weekday on the device clock. Apply it to Calendar and Mail suggestions and the palette, with a temporary override inside the finder. Never publish working hours. Continue respecting all Busy events.

Show one week at a time in a compact disclosure. Reuse the same padded busy intervals, including travel and buffers, and the same daily windows that compute openings. Identify each day's blockers with event names, calendars and time alongside a visual strip. No event titles in copied times, external lookups or stored filters. No polling or extra range queries. Cap visible details and render only the open week.

Set the default in the shared new-event editor, including toggles during creation after autosave. Preserve explicit choices, duplicates, existing events, provider data and imports. No booking service, public availability, auto-decline, multiple shifts, provider writes for settings, or blanket override of busy all-day events.

## Verification

Cover settings validation, saved hours, disabled days, daylight saving, block explanations, explicit Free/Busy, creating from Month and toggling in the editor, Mail and Calendar. Review screenshots in light and dark, run targeted tests, typechecks and lint.

## Revisions after the Codex review

Use a creation-session flag independent of autosave and leave duplicates and explicitly protected time alone. Store the seven days by local weekday, with half-hour choices through midnight, under device-only settings. Keep a one-search override separate from cached filters. Pass working hours separately from slot requests so the palette still offers whole stretches. Include later suggestions for meetings, leaving actual conflict checks and explicit agent requests alone. Withhold the breakdown when coverage is incomplete. Use the same zone-aware windows and padded busy intervals for suggestions and the visual explanation. Cover weekends, DST, disabled days and the boundary between private event details and copied times.

## Revisions after code review

Addressed the seven findings. Individual control changes now merge into the latest week in the backend's serialized settings write. Every window receives schedule changes. Unrelated settings broadcasts preserve the current query. Device-only hours stay out of exports. Guest suggestions name the effective end of the shift and skip days off. A missing daylight-saving boundary clamps to the jump, and repeated openings carry their offsets in the picker and in Mail. The daily disclosure keeps its place across calendar refreshes, with stale details hidden.

Regression coverage includes concurrent writers, another window's settings events, restart, export, a changed schedule while open, provider query limits, both clock transitions, and a new conflict during an open breakdown. The working-hours and date-navigation flows passed in all six Playwright styles, including light and dark axe checks for the new settings and availability. Reviewed light and dark captures.

## Verification and layout follow-up

The build at f95b5bdae passed 157 targeted unit tests, 16 end-to-end cases across the supported designs, lint and affected type checks. Of 77 additional architecture, design and localization checks, 76 passed. The repository string scan flagged only existing website copy and demo seed data in three unchanged files.

The five-screen Calendar rating on f95b5bdae completed with ten reports. Overall ratings ranged from 6.5 to 7.5. The gate failed with 623 scores below 9 across Calendar, including issues beyond scheduling. Reviewers repeatedly found the expanded weekly schedule pushed other settings out of view. The follow-up keeps the schedule in a one-line disclosure and fits seven compact rows under it. A subsequent code review caught a narrow-window clipping risk, so the time pair moves below its weekday when space is tight. The updated flow checks keyboard expansion, the saved summary and unclipped times at 580 px. It passed in six styles, three after timeout retries under heavy load. Checked light and dark screenshots of all three states, Web typecheck and touched-file lint. The ratings above predate the layout follow-up. No live calendars, sends or deployments were used.
