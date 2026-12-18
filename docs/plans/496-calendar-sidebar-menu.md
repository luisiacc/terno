# 496. Calendar sidebar menu

## Request

> we need a right click menu here for these [Image: CleanShot 2026-12-17 at 22.18.05@2x.jpg; ref=image_a135d44c-8d4a-4942-9ce0-74c5dc826693] , one of the options must be 'only see this calendar', then we need the ability to choose another color, 24 colors.
>
> if possible a way to configure the sahred use like google calendar does if we have acces to that [Image: CleanShot 2026-12-17 at 22.19.36@2x.jpg; ref=image_de2d248f-e8cd-41a7-bf55-44c261dd76f0] , otherwise not

## Design

Plans 475, 479 and 484 give us per-calendar visibility and color, a shared context menu pattern and a scoped list. Use one BoardUI context menu on individual calendar rows including nested and shared rows. Right-click or Shift+F10 on the checkbox opens it without toggling visibility. Keep account headings and ordinary clicks unchanged. Return focus and suppress calendar shortcuts while open.

Only see this calendar shows the target even if hidden and hides other calendars within this Space. Show all calendars restores visibility. Serialize bulk changes in the calendar service, check the target first and refresh once. Preserve provider refreshes when showing hidden calendars. Surface failures. Color is a display preference even on read-only calendars. Offer a 6 by 4 radio menu of named colors with the current selection checked. Preserve existing eight theme colors, add sixteen more for calendars, and propagate the choice to grids, lists, pickers and settings. Keep mail colors unchanged. Use existing storage, no schema changes.

Offer sharing through provider settings on explicit click only. For connected Google calendars with owner access, open the selected calendar’s settings. Existing Google grants exclude ACL changes. For connected Outlook owners require an explicit canShare from Graph and open Outlook’s shared calendar settings. Keep the action absent on local, simulated, disconnected and unconfirmed calendars. No added grants, changes to permissions inside Terno, invitation sending, or custom color input.

## Tests and cost

Check the menu in English and Spanish, light and dark, keyboard dismissal, hidden and nested targets, scoped visibility, read-only recoloring, persistence and provider eligibility. Run focused browser and unit tests, type checks, lint and visual rating. Mount the palette only while open. No polling or network requests to learn access when the menu opens.

## Revisions after the Codex review

Limit writes to calendars listed in the active Space. Use the same saved visibility, reminder and refresh behavior as manually toggling the checkboxes, including in other windows displaying those calendars. Show the target before hiding others. Write directly inside the service queue and notify once even after partial failure. Match the scoped range and visibility bounds. Track explicit sharing evidence in provider metadata, clear it on missing or revoked access, and require a connected owner. Preserve all 24 choices in the shared formatter and on mobile when local calendars sync. Test ordinary clicks and the existing draft handoff.

## Code review and verification

- Require a successful provider sync after granting access and discard that confirmation on disconnect, refusal or authentication failure. Hide sharing while the account requires sign-in. Use the tenant from Microsoft sign-in, including personal accounts on custom domains. Provider tests used local fixtures. No live sharing settings were changed.
- Close the menu when its row disappears or the Space or membership changes. Test a membership change that keeps the target. Arrow keys navigate six columns and Escape returns to the checkbox. A selection closes the menu.
- Skip the cross-device tracker's full list read for each visibility-only write. Yield during large batches. The range and visibility calls accept the full list, with a test covering 5,000 IDs and bounded list reads.
- Allocate automatic calendar colors in sidebar order before applying overrides. Changing a primary or secondary color leaves other rows alone. Check all 24 choices on web and mobile.
- Lint and the seven affected package type checks passed. 291 tests in 27 unit files and all 53 Calendar browser cases across six designs passed. Inspected English and Spanish screenshots and the checked palette in light and dark. The menu passed the light and dark accessibility checks.
- The Calendar-wide UI gate failed. All five Codex reports completed, with 300 score cells below 9. All five Claude reports were missing due to the weekly usage limit. The broader feedback includes crowded overlapping events in narrow Week layouts and the height of the expanded editor. This round covered the menu before the follow-up keyboard and review fixes.
