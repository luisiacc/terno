# 494. Separate calendar list highlights

## Request

> there must be a 1px divider between the items, so they don't clash when together , so if i have one selected an hover the other, they dont mesh together
>
> same thing here [Image: CleanShot 2026-12-17 at 22.16.16@2x.jpg; ref=image_167254e8-ba29-40c2-b14c-370f6c81227e]  and in every list we have for hte calendar

## Design

The Day agenda and List share the virtualized Agenda in plan 488. The row fills occupy the entire height, so adjacent highlights touch. Reserve a one-pixel strip of the underlying surface between fills. Keep the full pointer target and the existing 34 and 52 px virtual row pitches, sticky headers and scroll restoration. Apply the same separation to calendar-specific lists with touching row backgrounds. Preserve existing gutters in Month, its overflow list, sidebar calendars and menus. Leave shared UI primitives and timed positioning alone.

## Checks and cost

Check adjacent selected and hovered events in Day and List in both themes and cover other calendar lists. Run the calendar browser flows, lint, relevant unit tests and web type checking. CSS only, no new measurements or work while scrolling.

## Revisions after the Codex review

Clip the fill to the padding box above a transparent bottom border on every row, including at rest, so highlighting never shifts the content. Test the actual adjacent fills and their clipping. Calendar search, calendar selectors, Month cells and the overflow list already space their rows. Check the other stacked controls in the event card and the virtual time zone list for the same issue.

## Code review and verification

The regression test failed on the original touching rows. After review, it checks both themes, the actual fill and clip, and the distance between adjacent rows in Day and List. Screenshots showed one background pixel between the selected and hovered rows in all four cases. The editor’s new border initially added a pixel to multiline controls and shifted the card during expansion. Taking that pixel from the bottom padding kept the controls stationary. The follow-up review found no further issues.

All 53 Calendar browser tests passed across six designs after the cancellation fix recorded in plan 493. Lint, web type checking and 55 targeted unit tests passed. The broader Calendar rating on 7ae08b7a5 recorded 312 scores below 9 and five missing Claude reports due to the weekly limit. None of the five completed reports identified merged list highlights.
