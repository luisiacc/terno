# 489. Find Gmail Send As in Settings

## Request (verbatim)

> lets also make sure when soneone types similar things in the settings search bar like 'aliases' or 'send as' this is one of the things shown

## Current behavior and design

Plans 203 and 487 give each connected Gmail account a searchable Send mail as row, including before it has any custom addresses. The label already matches “send as”. The English aliases are stored as one space-separated string, so the related-word explanation for “aliases” shows the entire keyword list. Common phrases such as “email aliases” and “send from” miss the row.

Use the existing comma-separated related phrases in both catalogs. Cover common alias, From address and sender terms in English and Spanish. Keep English lookup in Spanish and keep each result scoped to the right Gmail account. Opening it should focus Refresh addresses. Leave matching and ranking, other providers, inbox routing, and Gmail permissions unchanged.

## Tests and performance

Exercise actual search results and their explanations, locale fallback, multiple Gmail accounts and exclusion of IMAP. Use the existing browser flow to open the matching setting by keyboard. Inspect the result in both modes. Run the focused tests, lint and typecheck. The index remains local and built on demand. No new control, mailbox work or network access.

## Revisions after the Codex review

Keep “alias” and “aliases” before longer related phrases so the first matching explanation stays concise. Check that other settings such as Sender name and Default email app retain priority for their own queries. Exercise the second Gmail account in the browser and check focus inside its disclosure.

## Ranking adjustment after testing

The initial tests showed that in Spanish, “send as” came third after two unrelated results. “Mostrar remitente y asunto” matched the beginning of the English “sender” and Spanish “asunto”. “Personas” matched two unrelated synonyms. This changes the original plan to leave scoring alone. When a multiword query matches a complete related phrase, give it the weight of title words and use the exact phrase for the explanation. A title starting with the same words still wins. Keep single-word, partial and mixed matches unchanged. Test the ranking and both locales.

The ranking critique flagged deduplication and ties. Compare folded tokens in their original order before removing duplicates, including punctuation variants such as “send-as”. A trial score above title words broke “iniciar sesión” in Spanish by promoting an account connection keyword over the visible Windows setting. The final score sits half a point below matching all the words in a title and never lowers a result's previous score. The existing stable order still resolves equal scores. Only candidates already matched through a related term on a multiword query need the phrase comparison.

## Code review

The independent review found two regressions. In Spanish, “add mail” matched the start of “address” and opened Send mail as before Add account. In both languages “add alias” could show “From address” as the reason, and “Gmail aliases” showed only “Gmail”. Both issues reproduced with the real index. Give Add account and Send mail as their own explicit phrases in the catalogs. Tests cover the destination and the explanation in both languages.

## Verification

All 65 focused unit checks and four Playwright flows passed, including Settings search, Gmail Send As, signature import and People rules. Inspected the alias result in light and dark mode. Enter on “acme aliases” focused Refresh addresses for the second demo Gmail account. Lint and typechecking passed. The separate repository translation scan still reports 208 findings in the two website copy files. Scanning those files from f840b5e52 reproduced the exact findings.
