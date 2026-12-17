# Plan 489 · Calendar sidebar footer

## Request

> show the bottom 'ask your calendar' and settings gear here as well

The arrow points below the Calendar sidebar's filters.

## What exists

Mail's footer (432) holds Ask and Settings. Calendar (475) has a scrolling picker with no footer. Ask's answers and sources are mail-specific. Calendar already has the current range of occurrences and the free-time calculation used by the composer.

## Design

Share the footer placement, gear, and Ask button styling with Mail. Keep the footer outside the scroller. The gear opens Settings → Calendar. “Ask your calendar” opens a dedicated page of the command palette by click or the Ask chord. It lists events in the displayed dates and filters by title, day or location. Selecting an occurrence opens its existing detail popover. A “When am I free?” choice shows available weekday slots in the next seven days. Use English and Spanish, the current space and visible calendars. Mail keeps its own Ask, eligibility and waiting states.

## Tests and performance

Check keyboard and pointer entry, scope, selection, settings, focus and short windows. Inspect both themes. Use the current range, bound the result count, and only read availability on demand. No background requests, AI calls, new permissions, mail access from the page, or event mutations. General conversational AI and phone changes are outside this request.

## Revisions after the Codex review

Use distinct selectors and a surface-specific command for the same chord. Reuse the palette's navigation and focus handling with dedicated local results and explicit search guidance. Esc goes from availability to events, then back to commands or directly out. Check the loaded dates and visible calendars before showing occurrences, including multi-day matches. Keep the keycap only where there's space. Exercise Spanish, both themes, hidden calendars, focus return and a short window.

## Revisions after the code review

- Same-space refreshes keep the highlighted free slot mounted. Enter waits for current results. The test holds a refresh while Mail's second slot is highlighted and verifies that the draft stays untouched.
- Let the palette register incoming event rows. A delayed Month read tests typing before results arrive and opening the selected occurrence with Enter.
- Match a month and day against one covered date, independently of the event's text or time. Walk occurrences once in the store's order and stop at 20 matches. A 1,000-event test counts reads for multi-day results. Tests also cover recurring siblings, accents and Spanish dates.
- Dismiss both pages on an incoming settings change that disables Calendar. The test sends the settings event after the write, as a sync update does.
- Name both pages and their inputs for screen readers and include full weekday names in slot search. Tests cover English and Spanish.

## Verification

The targeted unit run passed 256 tests. Type checks for web, core and translations, repository lint and whitespace checks passed. I inspected light and dark screenshots, the narrow Spanish sidebar, the event results and Week captures from five desktop designs. Calendar's sidebar and the search dialog passed the light and dark accessibility scans in all six browser projects.

The combined browser run passed 67 of 68 cases. The Mail Pro offer test measured its old position immediately after shrinking the viewport. All three targeted retries passed unchanged. A separate run had one intermittent Pro rotation animation failure that passed on retry and in the combined run.

The final combined run with two workers passed all 68 cases without further code changes.

The Calendar UI rating ran on the initial footer commit 9acfb0fd3, before the review fixes. The gate failed across the five Calendar screens. All five Codex reports arrived with 309 scores below 9. Claude's weekly limit prevented all five of its reports. This round did not rate the Ask results page separately.
