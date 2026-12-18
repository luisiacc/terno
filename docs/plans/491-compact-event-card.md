# 491. Compact event card and meeting links

## Request

> here, we need to add a meeting link which is very comming, can be empty, auto convert commonknoledge meeting links like zoom,gmeet,teams to their icons so it looks nice
>
> also i want a better flow here, more similar to what apple calendar and google calendar doo, they don't do a full on form , they show less stuff, and clicking a section expands it and you can change stuff there, lets make it work really good and with good ux.
>
> you,fable and neon, give 3 proposals each on ui and ux for this form of editing/creating an event

> do the recommendations, i like them

## Design

Plans 482, 483, 487 and 490 introduced editable scheduling, a floating summary with a separate full form, stable disclosure and reminder autosave. Combine Direct edits with Add as needed. Keep the existing nonmodal shell, title, calendar selector, time summary, optional meeting and room rows. Show guests and notes on demand. Expand sections inline and keep the top steady. Preserve scope, explicit invitations, permissions, Undo and keyboard access. Title and Enter create. Commit valid multi-field edits together on leaving a section, without Apply.

Use a dedicated optional draft field for a pasted meeting URL. Round-trip manual links as a separate labeled paragraph in the existing description so calendar sync, invitations and exports carry them. Separate these from native provider conferences, preserve original links and handle existing meeting URLs in Location. Recognize providers by hostname locally, bundle provider marks and use explicit Join and Copy actions. No automatic conference creation, live sends, added permissions or changes to provider restrictions.

## Checks and cost

Cover recognition, round trips, new and existing events, editing, navigation, scope, invalid input, guests, light and dark, narrow windows and focus. Run lint, relevant type checks, unit and browser tests, and Calendar ratings. No schema changes, idle work, external lookups or new dependencies. Mount complex controls on demand.

## Revisions after the Codex review

Keep manual URLs in event detail, independent of personal notes. Encode a final, locale-independent meeting paragraph at the provider, invitation and iCalendar boundary. Decode only that format, preserving unrelated notes and keeping replacement links from incoming updates. Preserve master links on edits from exceptions and enforce the full description budget. Native links take precedence, demo conferences stay inert, and a pure legacy meeting location can be moved explicitly. Use HTTPS, exact hosts and local marks. Keep one inline section open at a time, with invalid edits held for correction. Check section switching and scope decisions.
